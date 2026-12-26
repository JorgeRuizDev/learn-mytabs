/// <reference lib="dom" />
/**
 * Count-in (R14).
 *
 * alphaTab only counts one bar, and only with the synthesizer, so every source
 * uses this one. The clicks are scheduled on the audio clock, not with timers.
 */
export const MAX_COUNT_IN_BARS = 8;

export type LapCountIn = "none" | "same" | "custom";

export interface CountInSettings {
    enabled: boolean;
    /** Last positive value, 1 to 8 */
    bars: number;
    lapMode: LapCountIn;
    /** For the custom mode, 1 to 8 */
    lapBars: number;
    /** Count every eighth in 6/8, 9/8 and 12/8 instead of the dotted pulses */
    subdivide: boolean;
    /** Evenly spaced clicks in each bar, 1 to 16. Zero follows the meter. */
    clicks: number;
}

/** Choices of clicks per bar that split the usual meters */
export const COUNT_IN_CLICKS = [1, 2, 3, 4, 6, 8, 12, 16];

export function readCountInClicks(value: unknown): number {
    return COUNT_IN_CLICKS.includes(Number(value)) ? Number(value) : 0;
}

export function clampCountInBars(value: unknown): number {
    const bars = Math.round(Number(value));
    return Number.isFinite(bars) ? Math.min(MAX_COUNT_IN_BARS, Math.max(1, bars)) : 1;
}

/** Resolve the settings to bars. Without an initial count-in there is none between laps. */
export function resolveCountInBars(settings: CountInSettings): { initial: number; lap: number } {
    if (!settings.enabled) {
        return { initial: 0, lap: 0 };
    }
    const lap = { none: 0, same: settings.bars, custom: settings.lapBars }[settings.lapMode];
    return { initial: settings.bars, lap };
}

export interface CountInBeat {
    /** Milliseconds from the first click */
    at: number;
    /** One-based */
    bar: number;
    /** One-based */
    beat: number;
    accent: boolean;
}

export interface CountInPlan {
    bars: number;
    beatsPerBar: number;
    beats: CountInBeat[];
    durationMs: number;
}

export interface CountInMeter {
    numerator: number;
    denominator: number;
    /** Written tempo at the destination, in quarter notes per minute */
    bpm: number;
    /** Playback speed, 1 is normal */
    speed: number;
    /** Part of the bar, from 0 to 1, that is already over where the music starts */
    into?: number;
}

/** A start this close to a click is on it, in clicks */
const ON_CLICK = 0.05;

/** It always lasts whole bars. Before a note in the middle of a bar, the accents stay on the first beat. */
export function planCountIn(bars: number, meter: CountInMeter, subdivide = false, clicks = 0): CountInPlan {
    const { numerator, denominator, into = 0 } = meter;
    const isCompound = denominator >= 8 && numerator > 3 && numerator % 3 === 0;
    const unitsPerBeat = isCompound && !subdivide ? 3 : 1;
    const beatsPerBar = clicks || numerator / unitsPerBeat;
    const barMs = (60000 / (meter.bpm * meter.speed)) * (4 / denominator) * numerator;
    const beatMs = barMs / beatsPerBar;
    const total = bars * beatsPerBar;

    const exact = into * beatsPerBar;
    const nearest = Math.round(exact);
    const target = Math.abs(exact - nearest) < ON_CLICK ? nearest : exact;
    const first = Math.ceil(target);

    const beats: CountInBeat[] = [];
    for (let i = 0; i < total; i++) {
        const beat = (first + i) % beatsPerBar;
        beats.push({ at: (first - target + i) * beatMs, bar: Math.floor(i / beatsPerBar) + 1, beat: beat + 1, accent: beat === 0 });
    }
    return { bars, beatsPerBar, beats, durationMs: bars * barMs };
}

/** Where the clicks sound and what time it is there, in milliseconds. */
export interface ClickClock {
    ready(): Promise<void>;
    now(): number;
    /** Schedule a click. Returns a function that cancels it. */
    click(at: number, accent: boolean): () => void;
    /** Time from the clock to the ears, in milliseconds */
    latency(): number;
}

export interface CountInCallbacks {
    /** The count is scheduled and the music starts at that time of the clock */
    onScheduled?: (musicAt: number) => void;
    onBeat?: (beat: CountInBeat) => void;
    /** The last beat is over: the music starts now */
    onFinished: () => void;
}

/** Room for the first click to be scheduled in time */
const LEAD_MS = 40;

export class CountIn {
    private run = 0;
    private timers = new Set<ReturnType<typeof setTimeout>>();
    private clicks: (() => void)[] = [];
    private active = false;

    constructor(private clock: ClickClock) {}

    get isCountingIn(): boolean {
        return this.active;
    }

    /** Does nothing while another count-in is running: cancel that one first. */
    async start(plan: CountInPlan, callbacks: CountInCallbacks): Promise<void> {
        if (this.active) {
            return;
        }
        this.active = true;
        const run = ++this.run;

        await this.clock.ready();
        if (run !== this.run) {
            return;
        }

        const start = this.clock.now() + LEAD_MS;
        callbacks.onScheduled?.(start + plan.durationMs);
        for (const beat of plan.beats) {
            this.clicks.push(this.clock.click(start + beat.at, beat.accent));
            this.at(start + beat.at, () => callbacks.onBeat?.(beat));
        }
        this.at(start + plan.durationMs, () => {
            this.reset();
            callbacks.onFinished();
        });
    }

    /** Stop counting. Clicks that have not sounded yet never will. */
    cancel(): void {
        this.run++;
        this.clicks.forEach((cancelClick) => cancelClick());
        this.reset();
    }

    private reset(): void {
        this.timers.forEach(clearTimeout);
        this.timers.clear();
        this.clicks = [];
        this.active = false;
    }

    /** Run at a time of the clock. Timers can fire early, so check and wait for the rest. */
    private at(time: number, action: () => void): void {
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            if (time - this.clock.now() > 1) {
                this.at(time, action);
            } else {
                action();
            }
        }, Math.max(0, time - this.clock.now()));
        this.timers.add(timer);
    }
}

class WebAudioClock implements ClickClock {
    private context: AudioContext | null = null;
    private output: GainNode | null = null;
    private guide: GainNode | null = null;
    private level = 1;
    private guideLevel = 1;
    private isRunning = false;

    async ready(): Promise<void> {
        try {
            if (!this.context) {
                this.context = new AudioContext();
                this.output = this.context.createGain();
                this.output.gain.value = this.level;
                this.output.connect(this.context.destination);
                this.guide = this.context.createGain();
                this.guide.gain.value = this.guideLevel;
                this.guide.connect(this.context.destination);
            }
            // Without a user gesture yet, resume() may never settle
            await Promise.race([this.context.resume(), new Promise((resolve) => setTimeout(resolve, 300))]);
        } catch (e) {
            console.error("The count-in has no sound", e);
        }
        this.isRunning = this.context?.state === "running";
    }

    /** Amplitude of the clicks, 0 to 1. Also of the ones already scheduled. */
    setLevel(level: number): void {
        this.level = level;
        this.output?.gain.setTargetAtTime(level, this.context!.currentTime, 0.003);
    }

    /** Amplitude of the cues, 0 to 1. Also of the ones that are sounding. */
    setGuideLevel(level: number): void {
        this.guideLevel = level;
        this.guide?.gain.setTargetAtTime(level, this.context!.currentTime, 0.003);
    }

    /** Short sound of a cue, unlike the clicks. */
    tone(at: number, level: number): () => void {
        if (!this.isRunning) {
            return () => {};
        }
        const oscillator = this.context!.createOscillator();
        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(660, at / 1000);
        oscillator.frequency.setValueAtTime(990, at / 1000 + 0.06);
        return this.playGuide(oscillator, at, 0.12, 0.5 * level);
    }

    /** A beat before a cue: drier than the tone, lower than the metronome. The last one is an octave higher and longer. */
    beat(at: number, level: number, accent: boolean): () => void {
        if (!this.isRunning) {
            return () => {};
        }
        const oscillator = this.context!.createOscillator();
        oscillator.type = "square";
        oscillator.frequency.value = accent ? 1500 : 750;
        return this.playGuide(oscillator, at, accent ? 0.09 : 0.04, 0.4 * level);
    }

    voice(buffer: unknown, at: number, level: number): () => void {
        if (!this.isRunning) {
            return () => {};
        }
        const source = this.context!.createBufferSource();
        source.buffer = buffer as AudioBuffer;
        return this.playGuide(source, at, source.buffer.duration, level);
    }

    private playGuide(source: AudioScheduledSourceNode, at: number, duration: number, level: number): () => void {
        const context = this.context!;
        const gain = context.createGain();
        const start = Math.max(at / 1000, context.currentTime);
        // Short ramps: a sound that starts or ends at once clicks
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(level, start + 0.004);
        gain.gain.setValueAtTime(level, Math.max(start + 0.004, start + duration - 0.01));
        gain.gain.linearRampToValueAtTime(0, start + duration);
        source.connect(gain).connect(this.guide!);
        source.start(start);
        source.stop(start + duration + 0.01);
        source.onended = () => gain.disconnect();
        return () => {
            const now = context.currentTime;
            if (now >= start + duration) {
                return;
            }
            gain.gain.cancelScheduledValues(now);
            gain.gain.setTargetAtTime(0, now, 0.004);
            source.stop(now + 0.03);
        };
    }

    now(): number {
        return this.isRunning ? this.context!.currentTime * 1000 : performance.now();
    }

    latency(): number {
        return this.isRunning ? (this.context!.outputLatency || this.context!.baseLatency || 0) * 1000 : 0;
    }

    click(at: number, accent: boolean): () => void {
        if (!this.isRunning) {
            return () => {};
        }
        const context = this.context!;
        const time = at / 1000;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = accent ? 1760 : 1175;
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(accent ? 0.6 : 0.35, time + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
        oscillator.connect(gain).connect(this.output!);
        oscillator.start(time);
        oscillator.stop(time + 0.07);
        return () => {
            oscillator.stop();
            oscillator.disconnect();
        };
    }
}

/** Shared by the count-in and the click over recordings: one level for both. */
export const clickClock = new WebAudioClock();

export const countIn = new CountIn(clickClock);

export function setGuideLevel(level: number): void {
    clickClock.setGuideLevel(level);
}

export function setCountInLevel(level: number): void {
    clickClock.setLevel(level);
}
