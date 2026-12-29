/// <reference lib="dom" />
/**
 * Listens to the musician while the music plays (F22): joins the input, what the score asks for and where the music is.
 * The page gives the score and draws the results.
 */
import type { model } from "@coderline/alphatab";
import { clickClock } from "../count-in.ts";
import type { CueGuide, Scene } from "./cue-guide.ts";
import { Capture, type Input, ListenError, listInputs, outputName } from "./listen-capture.ts";
import { BEATS, CLICKS, COUNT, type Equipment, findDelay, findPlayedDelay, MAX_DELAY_MS, PLAYED, readEquipment, saveEquipment } from "./listen-delay.ts";
import { type Comparison, DEFAULT_MARGINS, type Margins, Matcher, REACH_MS, type Target } from "./listen-match.ts";
import { type Judged, type LapSummary, summarize } from "./listen-summary.ts";
import { placeTargets, readSounds, type TargetPlace } from "./listen-targets.ts";
import type { MusicPosition } from "./music-clock.ts";

/** Around the music, in real time: far enough for an early note, and for a slow equipment */
const AHEAD_MS = 700;
const BEHIND_MS = 500;
/** The detector can date an attack this much before the last sample */
const DETECTOR_MS = 40;
/** A stop this close to the end is the end */
const END_MS = 300;
/** A note of the app is still heard this long after it, and can be heard a bit before */
const TAIL_MS = 300;
const EARLY_MS = 60;
const SILENT = 0.003;
const CLIPPING = 0.985;
const SIGNAL_MS = 3000;
const SUMMARY_MS = 250;
const MOST_LAPS = 50;
/** Clicks of the app that are heard through the headphones are not a coincidence from here on */
const LEAST_LEAKED = 3;

/** The app hears its own clicks, the musician plays with them, or are they heard with headphones */
export type Measure = "delay" | "play" | "leak";

const UNHEARD = {
    "hears the clicks": "The input hears the clicks, so they cannot be told from your notes. Use “Measure the delay”, or put headphones on.",
    "too few": "Too few notes were heard. Check the level, and play one note with each click.",
    "uneven": "Your notes were too uneven to know the delay. Try again with one open string, right on each click.",
};

export interface ListenState {
    status: "off" | "opening" | "on";
    /** Why it does not listen or judge, empty when it does */
    problem: string;
    inputs: Input[];
    /** The chosen one, empty for the one of the browser */
    inputId: string;
    channel: number;
    channels: number;
    /** In use */
    input: string;
    output: string;
    /** 0 to 1 */
    level: number;
    signal: "silent" | "good" | "clipping";
    /** Null until this input and output are measured together */
    equipment: Equipment | null;
    measuring: "" | Measure;
    /** What to do now while playing with the clicks */
    prompt: string;
    /** What came of the last measure */
    notice: string;
    margins: Margins;
    laps: LapSummary[];
}

const KEY = "listen-settings";

function readSettings(): { inputId: string; channel: number; margins: Margins } {
    let saved: { inputId?: unknown; channel?: unknown; margins?: Partial<Margins> } = {};
    try {
        saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
    } catch {
        // The usual ones
    }
    const { ms, cents } = saved.margins ?? {};
    return {
        inputId: typeof saved.inputId === "string" ? saved.inputId : "",
        channel: saved.channel === 1 ? 1 : 0,
        margins: { ms: clamp(ms, 10, 120, DEFAULT_MARGINS.ms), cents: clamp(cents, 5, 50, DEFAULT_MARGINS.cents) },
    };
}

function clamp(value: unknown, min: number, max: number, usual: number): number {
    const number = Math.round(Number(value));
    return value !== undefined && Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : usual;
}

export function newListenState(): ListenState {
    return {
        ...readSettings(),
        status: "off",
        problem: "",
        inputs: [],
        channels: 1,
        input: "",
        output: "",
        level: 0,
        signal: "silent",
        equipment: null,
        measuring: "",
        prompt: "",
        notice: "",
        laps: [],
    };
}

export interface ListenDriver {
    /** The one that the musician plays */
    track(): model.Track | undefined;
    /** Semitones added to what is heard */
    transpose(): number;
    /** Tracks of the synthesizer that sound. Null when a recording sounds, which can be anything. */
    audible(): model.Track[] | null;
    pause(): void;
    onResult(place: TargetPlace, comparison: Comparison): void;
    /** The results on the score are of another try */
    onClear(): void;
}

interface Timed<T> {
    ms: number;
    item: T;
}

interface Anchor {
    at: number;
    ms: number;
    speed: number;
    lap: number;
}

interface Lap {
    judged: Map<string, Judged>;
    extras: number[];
}

export class Listener {
    private capture: Capture;
    private matcher: Matcher;
    private unwatch: () => void;
    private scene: Scene | null = null;
    private targets: Timed<TargetPlace>[] = [];
    private sounds: { from: number; to: number; midi: number }[] | null = [];
    private isStale = true;
    private bounds = { startMs: 0, endMs: Infinity };
    /** By the key of its target */
    private places = new Map<string, { place: TargetPlace; lap: number }>();
    /** Keys expected since the music last started */
    private expected = new Set<string>();
    private laps = new Map<number, Lap>();
    /** Where the music was in the last seconds */
    private anchors: Anchor[] = [];
    /** The last one before a stop */
    private lastAnchor: Anchor | null = null;
    /** Stretches in which the musician was heard with music, on the clock */
    private spans: { from: number; to: number }[] = [];
    private speed = 1;
    /** The next start is another try */
    private isNew = true;
    private peaks: { at: number; peak: number }[] = [];
    /** Attacks heard while measuring the equipment */
    private measured: number[] | null = null;
    /** Silences the clicks of a measure, and its prompts */
    private endMeasure = () => {};
    private changedLaps = new Set<number>();
    private summaryTimer: ReturnType<typeof setTimeout> | undefined;
    private devicesChanged = () => this.checkDevices().catch(console.warn);

    /** @param state Shown by the page. This one writes it. */
    constructor(private state: ListenState, private guide: CueGuide, private driver: ListenDriver) {
        this.matcher = new Matcher(state.margins, (comparison) => this.keep(comparison), (at) => this.keepExtra(at));
        this.capture = new Capture({
            onHeard: (heard, at) => {
                if (this.measured) {
                    if (heard.type === "attack") {
                        this.measured.push(at);
                    }
                } else if (this.isJudging) {
                    if (heard.type === "attack") {
                        this.matcher.attack(heard.id, at - this.delay);
                    } else {
                        this.matcher.pitch(heard.id, heard.hz, heard.isFinal);
                    }
                }
            },
            onUntil: (at, peak) => {
                this.showLevel(at, peak);
                if (this.isJudging) {
                    this.matcher.settle(at - this.delay - DETECTOR_MS);
                }
            },
            onGap: (from, to) => this.matcher.gap(from - this.delay, to - this.delay),
            onLost: () => {
                this.stop();
                this.state.problem = "The input was disconnected, so listening stopped. Nothing after that counts as missed.";
                this.devicesChanged();
            },
        });
        this.unwatch = guide.player.music.watch({
            onPlace: (position, now) => this.follow(position, now),
            onStop: () => this.cut(clickClock.now()),
            onMove: (isNew) => this.isNew ||= isNew,
        });
    }

    dispose(): void {
        this.unwatch();
        this.stop();
        clearTimeout(this.summaryTimer);
    }

    /** The track, its transposition, the mix or the bars changed. */
    refresh(): void {
        this.isStale = true;
    }

    /** Another track: what was judged is not of this one. */
    restart(): void {
        this.cut(-Infinity);
        this.isNew = true;
        this.laps.clear();
        this.places.clear();
        this.state.laps = [];
        this.refresh();
    }

    async toggle(): Promise<void> {
        if (this.state.status === "off") {
            await this.start();
        } else {
            this.stop();
        }
    }

    async start(): Promise<void> {
        const { state } = this;
        this.stop();
        state.problem = state.notice = "";
        state.status = "opening";
        try {
            if (!await this.capture.start(state.inputId, state.channel)) {
                return;
            }
            clickClock.keepAwake("listening", true);
            await this.guide.wake();
            navigator.mediaDevices.addEventListener("devicechange", this.devicesChanged);
            const { input, channels } = this.capture;
            if (!input) {
                return;
            }
            state.status = "on";
            state.input = input.name;
            state.channels = channels;
            await this.checkDevices();
        } catch (error) {
            this.stop();
            if (!(error instanceof ListenError)) {
                console.error(error);
            }
            state.problem = error instanceof Error ? error.message : String(error);
        }
    }

    stop(): void {
        this.capture.stop();
        clickClock.keepAwake("listening", false);
        navigator.mediaDevices?.removeEventListener("devicechange", this.devicesChanged);
        this.cut(-Infinity);
        this.matcher.clear();
        this.cancelMeasure();
        this.peaks = [];
        Object.assign(this.state, { status: "off", level: 0, signal: "silent", measuring: "", input: "", equipment: null });
    }

    async choose(inputId: string): Promise<void> {
        this.state.inputId = inputId;
        this.save();
        if (this.state.status !== "off") {
            await this.start();
        }
    }

    setChannel(channel: number): void {
        this.state.channel = channel;
        this.capture.setChannel(channel);
        this.matcher.cancel();
        this.save();
    }

    setMargins(margins: Partial<Margins>): void {
        const { ms, cents } = { ...this.state.margins, ...margins };
        this.state.margins = { ms: clamp(ms, 10, 120, DEFAULT_MARGINS.ms), cents: clamp(cents, 5, 50, DEFAULT_MARGINS.cents) };
        this.matcher.margins = this.state.margins;
        this.save();
    }

    setDelay(ms: number): void {
        if (Number.isFinite(ms)) {
            this.setEquipment({ delayMs: Math.max(0, Math.min(MAX_DELAY_MS, Math.round(ms * 10) / 10)), leaks: this.state.equipment?.leaks ?? true });
        }
    }

    setLeaks(leaks: boolean): void {
        if (this.state.equipment) {
            this.setEquipment({ ...this.state.equipment, leaks });
        }
    }

    cancelMeasure(): void {
        this.endMeasure();
        this.measured = null;
        this.state.measuring = this.state.prompt = "";
    }

    /** The app clicks and listens. By itself it needs them loud, and the headphones on the microphone. */
    async measure(what: Measure): Promise<void> {
        const { state } = this;
        if (state.status !== "on" || state.measuring) {
            return;
        }
        this.driver.pause();
        this.cut(-Infinity);
        this.matcher.clear();
        state.measuring = what;
        state.notice = "";
        const attacks: number[] = this.measured = [];
        const start = clickClock.now() + 200;
        const times = what === "play" ? BEATS : CLICKS;
        const clicks = times.map((at) => start + at);
        const stops = clicks.map((at) => clickClock.knock(at));
        const timers: ReturnType<typeof setTimeout>[] = [];
        if (what === "play") {
            state.prompt = `Wait for ${COUNT} clicks…`;
            timers.push(...times.map((at, i) =>
                setTimeout(() => {
                    state.prompt = i < COUNT ? `Wait… ${i + 1} of ${COUNT}` : `Play! ${i - COUNT + 1} of ${PLAYED}`;
                }, 200 + at)
            ));
        }
        const isDone = await new Promise<boolean>((resolve) => {
            timers.push(setTimeout(() => resolve(true), 200 + times.at(-1)! + MAX_DELAY_MS + 100));
            this.endMeasure = () => {
                stops.forEach((stop) => stop());
                timers.forEach(clearTimeout);
                resolve(false);
            };
        });
        if (!isDone) {
            return;
        }
        this.cancelMeasure();
        if (what === "play") {
            const played = findPlayedDelay(clicks, attacks);
            if (typeof played === "string") {
                state.notice = UNHEARD[played];
            } else {
                // The count was not heard, so the app is not either
                this.setEquipment({ delayMs: Math.round(played.ms * 10) / 10, leaks: false });
                state.notice = `Measured with ${played.heard} of ${PLAYED} notes. If you always look early or late, correct it below.`;
            }
            return;
        }
        const delay = findDelay(clicks, attacks, what === "leak" ? LEAST_LEAKED : undefined);
        if (what === "leak") {
            this.setLeaks(delay !== null);
            state.notice = delay ? "The input hears the app. Only notes that the app does not play can be judged." : "The input does not hear the app.";
        } else if (delay) {
            this.setEquipment({ delayMs: Math.round(delay.ms * 10) / 10, leaks: true });
            state.notice = `Heard ${delay.heard} of ${CLICKS.length} clicks.`;
        } else {
            state.notice = "The clicks were not heard well enough. Turn the volume up, or put the headphones on the microphone, and try again.";
        }
    }

    private get isJudging(): boolean {
        return this.state.status === "on" && this.state.equipment !== null && !this.measured;
    }

    private get delay(): number {
        return this.state.equipment?.delayMs ?? 0;
    }

    private save(): void {
        const { inputId, channel, margins } = this.state;
        localStorage.setItem(KEY, JSON.stringify({ inputId, channel, margins }));
    }

    private setEquipment(equipment: Equipment | null): void {
        this.matcher.cancel();
        this.state.equipment = equipment;
        if (equipment && this.capture.input) {
            saveEquipment(this.capture.input.id, this.state.output, equipment);
        }
        this.matcher.leak = equipment?.leaks ? { pitches: (at) => this.pitchesAt(at) } : null;
    }

    /** Another input or output has another delay. */
    private async checkDevices(): Promise<void> {
        const [inputs, output] = [await listInputs(), await outputName()];
        const { state, capture } = this;
        state.inputs = inputs;
        if (state.status !== "on" || !capture.input) {
            return;
        }
        if (output !== state.output || !state.equipment) {
            state.output = output;
            const known = readEquipment(capture.input.id, output);
            this.matcher.cancel();
            this.state.equipment = known;
            this.matcher.leak = known?.leaks ? { pitches: (at) => this.pitchesAt(at) } : null;
        }
    }

    private showLevel(at: number, peak: number): void {
        this.peaks = [...this.peaks.filter((one) => one.at > at - SIGNAL_MS), { at, peak }];
        const top = Math.max(...this.peaks.map((one) => one.peak));
        this.state.level = peak;
        this.state.signal = top >= CLIPPING ? "clipping" : top < SILENT ? "silent" : "good";
    }

    /** Read again what the score asks for. */
    private prepare(scene: Scene): void {
        const track = this.driver.track();
        const { map, range } = scene;
        const timeline = scene.judged;
        this.scene = scene;
        this.isStale = false;
        this.targets = [];
        this.sounds = null;
        if (!track || !timeline) {
            return;
        }
        const transpose = this.driver.transpose();
        this.targets = placeTargets(track, map, transpose)
            .filter(({ tick }) => !range || (tick >= range.startTick && tick <= range.endTick))
            .flatMap((item) => {
                const ms = timeline.msAt(item.tick);
                return ms === null ? [] : [{ ms, item }];
            });
        this.bounds = {
            startMs: timeline.msAt(range?.startTick ?? 0) ?? 0,
            endMs: timeline.msAt(range ? range.endTick + 1 : map.bars.at(-1)?.end ?? 0) ?? Infinity,
        };
        const audible = this.driver.audible();
        this.sounds = audible && readSounds(audible, map, transpose).map(({ from, to, midi }) => ({ from: timeline.msAt(from) ?? 0, to: timeline.msAt(to) ?? 0, midi }));
    }

    /** The music is here now: the notes that come next are expected. */
    private follow(position: MusicPosition | null, now: number): void {
        const { scene, player: { music } } = this.guide;
        if (!this.isJudging || !scene) {
            return;
        }
        if (!position) {
            // It loads, or nobody knows where it is
            if (this.anchors.length) {
                this.cut(-Infinity);
            }
            return;
        }
        if (scene !== this.scene || this.isStale) {
            this.prepare(scene);
        }
        if (!scene.judged) {
            this.state.problem = "This recording has no confirmed sync marks, so there is nothing to compare with. Set them in Audio, or use the synthesizer.";
            return;
        }
        this.state.problem = "";
        if (this.isNew) {
            this.isNew = false;
            this.laps.clear();
            this.places.clear();
            this.state.laps = [];
            this.driver.onClear();
        }
        const { ms, speed } = position;
        if (speed !== this.speed) {
            this.cut(-Infinity);
            this.speed = speed;
        }
        const latency = scene.latency();
        const { lap, startedAt } = music;
        if (!this.anchors.length) {
            // From the first note, also when the count is still going on
            const from = startedAt !== null && now - startedAt < END_MS ? startedAt : now;
            this.spans = [...this.spans.slice(-9), { from: from - latency, to: Infinity }];
        }
        this.anchors = [...this.anchors.slice(-200), { at: now - latency, ms, speed, lap }];
        const since = this.spans.at(-1)!.from;
        // Marks that stop before the last bar do not say when it ends
        const length = Number.isFinite(this.bounds.endMs) ? this.bounds.endMs - this.bounds.startMs : 0;
        const next = music.isLooping && length ? [0, 1] : [0];
        this.matcher.expect(next.flatMap((more) =>
            this.between(ms - more * length - BEHIND_MS * speed, ms - more * length + AHEAD_MS * speed).flatMap(({ ms: target, item }): Target[] => {
                const at = now - latency + (target + more * length - ms) / speed;
                const key = `${lap + more}|${item.key}`;
                if (at < since - 5 && !this.expected.has(key)) {
                    return [];
                }
                this.expected.add(key);
                this.places.set(key, { place: item, lap: lap + more });
                const { midi, noPitch, noRhythm, isLoose } = item;
                return [{ key, at, midi, noPitch, noRhythm, isLoose }];
            })
        ));
    }

    private between(from: number, to: number): Timed<TargetPlace>[] {
        return this.targets.filter(({ ms }) => ms >= from && ms <= to);
    }

    /** The music stopped, jumped or is not known. At the end by itself, the last notes were still played. */
    private cut(now: number): void {
        const last = this.anchors.at(-1);
        this.anchors = [];
        this.expected.clear();
        if (!last) {
            return;
        }
        const at = now === -Infinity ? last.at : now;
        const isEnd = now !== -Infinity && last.ms + (at - last.at) * last.speed >= this.bounds.endMs - END_MS * last.speed;
        this.matcher.cancel(isEnd ? at + REACH_MS : undefined);
        this.spans.at(-1)!.to = at;
        this.lastAnchor = last;
    }

    /** Where the music was at a time of the clock. */
    private placeAt(at: number): { ms: number; lap: number } | null {
        const anchor = this.anchors.findLast((one) => one.at <= at) ?? this.anchors[0] ?? this.lastAnchor;
        if (!anchor) {
            return null;
        }
        const ms = anchor.ms + (at - anchor.at) * anchor.speed;
        const { startMs, endMs } = this.bounds;
        return ms >= endMs && this.guide.player.music.isLooping ? { ms: startMs + ms - endMs, lap: anchor.lap + 1 } : { ms, lap: anchor.lap };
    }

    private pitchesAt(at: number): Set<number> | null {
        const place = this.placeAt(at);
        if (!this.sounds || !place) {
            return null;
        }
        const early = EARLY_MS * this.speed;
        const tail = TAIL_MS * this.speed;
        return new Set(this.sounds.filter(({ from, to }) => from - early <= place.ms && to + tail >= place.ms).map(({ midi }) => midi));
    }

    private lapOf(number: number): Lap {
        let lap = this.laps.get(number);
        if (!lap) {
            this.laps.set(number, lap = { judged: new Map(), extras: [] });
            this.laps.delete(number - MOST_LAPS);
        }
        return lap;
    }

    private keep(comparison: Comparison): void {
        const known = this.places.get(comparison.target.key);
        if (!known) {
            return;
        }
        const { place, lap } = known;
        this.lapOf(lap).judged.set(place.key, { bar: place.bar, comparison });
        this.driver.onResult(place, comparison);
        this.tellLap(lap);
    }

    private keepExtra(at: number): void {
        const place = this.placeAt(at);
        // Before the music, as in the count, and after it, anybody can play
        if (!place || !this.scene?.judged || !this.spans.some(({ from, to }) => at >= from && at <= to)) {
            return;
        }
        const { judged, map } = this.scene;
        const bar = map.bars.findLast(({ start }) => (judged.msAt(start) ?? Infinity) <= place.ms) ?? map.bars[0];
        this.lapOf(place.lap).extras.push(bar.index);
        this.tellLap(place.lap);
    }

    /** Not for each note: the whole lap is counted again. */
    private tellLap(lap: number): void {
        this.changedLaps.add(lap);
        this.summaryTimer ??= setTimeout(() => {
            this.summaryTimer = undefined;
            const others = this.state.laps.filter(({ lap }) => this.laps.has(lap) && !this.changedLaps.has(lap));
            const changed = [...this.changedLaps].flatMap((number) => {
                const lap = this.laps.get(number);
                return lap ? [summarize(number, [...lap.judged.values()], lap.extras)] : [];
            });
            this.changedLaps.clear();
            this.state.laps = [...others, ...changed].filter(({ targets, extras }) => targets || extras).sort((a, b) => a.lap - b.lap);
        }, SUMMARY_MS);
    }
}
