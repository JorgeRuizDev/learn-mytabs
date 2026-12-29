/**
 * Level and pan of each track inside alphaTab's synthesizer (R57, R58, R64), and
 * the sound of the instruments with strings.
 *
 * alphaTab only changes volume and mute live, at once, which clicks, and by MIDI
 * channel, which all the drum tracks share. Pan is read from the file only.
 * This runs in the synthesizer worker and takes over the last step of each
 * voice: alphaTab renders it in mono, and it is placed here with short ramps.
 *
 * Guitars and basses do not use the samples of the sound font: a model of the
 * string plays each note (`string-model.ts`), with the pitch, length and strength
 * that alphaTab gives it, and the notes of the track go together through its body
 * or amplifier (`string-rig.ts`). Each track has a room, which follows its
 * level and pan, and a limiter keeps their sum inside the output (`room.ts`).
 * The metronome stays out of both, dry and in the center.
 *
 * It relies on internals of alphaTab 1.8.4. `test/track-bus_test.ts` runs it
 * against the real synthesizer, so an update that breaks them does not go unseen.
 */
import { ArticulationTable } from "./articulations.ts";
import type { TrackMix } from "./mixer.ts";
import { Limiter, Reverb } from "./room.ts";
import { PluckedString, profileOf, type StringProfile } from "./string-model.ts";
import { makeKit, makeRig, type RigKind } from "./string-rig.ts";

export const RAMP_SECONDS = 0.01;
/** `OutputMode.Mono` of alphaTab, which does not export it */
const MONO = 2;
/** `VoiceEnvelopeSegment.Release` */
const RELEASE = 6;
/** Bank of the drum kits */
const DRUMS = 128;
/** Level of a string model against the samples of the other instruments */
const STRING_LEVEL = 0.9;

/** How much of each track goes to the room */
const SENDS: Record<RigKind | "drums" | "other", number> = {
    nylon: 0.28,
    steel: 0.26,
    jazz: 0.26,
    clean: 0.3,
    overdrive: 0.2,
    distortion: 0.17,
    bass: 0.04,
    acousticBass: 0.08,
    drums: 0.14,
    other: 0.24,
};
const ROOM_LEVEL = 0.4;

export interface MixMessage {
    cmd: "mytabs.setMix";
    tracks: TrackMix[];
}

interface StringNote {
    model: PluckedString;
    profile: StringProfile;
    velocity: number;
}

interface Voice {
    playingPreset: number;
    playingKey: number;
    playIndex: number;
    noteGainDb: number;
    /** -0.5 to 0.5: where the sound font places this sample */
    region: { pan: number; attenuation: number };
    mixVolume: number;
    ampEnv: { segment: number };
    render(synth: { outputMode: number; outSampleRate: number }, buffer: Float32Array, offset: number, frames: number, isMuted: boolean): void;
    calcPitchRatio(pitchShift: number, outSampleRate: number): void;
    updatePitchRatio(channel: unknown, outSampleRate: number): void;
    playingChannel: number;
    end(outSampleRate: number): void;
    endQuick(outSampleRate: number): void;
    kill(): void;
    bus?: Bus | null;
    /** Set when a model plays the note instead of the sample */
    string?: StringNote | null;
    /** Semitones of the bends, slides and tuning, as alphaTab works them out */
    pitchShift?: number;
}

/** The parts of alphaTab's TinySoundFont that are used */
export interface Synthesizer {
    outSampleRate: number;
    activeVoiceCount: number;
    masterVolume: number;
    presets: { bank: number; presetNumber: number }[] | null;
    _voices: Voice[];
    _voicePlayIndex: number;
    _channels: { channelList: unknown[] } | null;
    synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
    noteOn(preset: number, key: number, velocity: number): void;
    processMidiMessage(event: { track?: number; tick?: number; noteKey?: number }): void;
}

/** A value that moves in a straight line to its target. */
class Ramp {
    /** At the start and at the end of the current block */
    from: number;
    to: number;
    private step = 0;

    constructor(private target: number) {
        this.from = this.to = target;
    }

    aim(target: number, frames: number): void {
        this.target = target;
        this.step = Math.abs(target - this.to) / frames;
    }

    advance(frames: number): void {
        this.from = this.to;
        const left = this.target - this.to;
        const most = this.step * frames;
        this.to = Math.abs(left) <= most * 1.0001 ? this.target : this.to + Math.sign(left) * most;
    }
}

/** Raised tracks can go over what the output takes. Their peaks bend here instead of breaking. */
const KNEE = 0.85;
export function soften(sample: number): number {
    const size = Math.abs(sample);
    return size <= KNEE ? sample : Math.sign(sample) * (KNEE + (1 - KNEE) * Math.tanh((size - KNEE) / (1 - KNEE)));
}

interface Bus {
    level: Ramp;
    pan: Ramp;
    /** The notes of the string models, before the rig, the level and the pan */
    mono: Float32Array;
    /** What the track gives, placed and at its level */
    stereo: Float32Array;
    rig: ((x: number) => number) | null;
    rigKind: RigKind | null;
    /** The equalizer of a drum kit, on both sides */
    kit: ((stereo: Float32Array, frames: number) => void) | null;
    send: number;
    /**
     * Its own room, fed before the level and placed with it, so that a muted track is silent at once
     * and one at a side stays there, as the mix asks. Null with `room: false`.
     */
    room: Reverb | null;
    /** What goes into the room, before the level */
    roomIn: Float32Array;
}

/**
 * Constant power: 1/0 on the left, 0.707/0.707 in the center, 0/1 on the right.
 * A sample that the sound font places aside closes in as the track moves away
 * from the center, so nothing is lost at the ends.
 */
export function panGains(pan: number, samplePan = 0): [left: number, right: number] {
    const position = Math.min(1, Math.max(-1, pan + 2 * samplePan * (1 - Math.abs(pan))));
    return [Math.sqrt((1 - position) / 2), Math.sqrt((1 + position) / 2)];
}

export interface BusOptions {
    /** The room around the tracks. The tests of the mix turn it off to measure each track alone. */
    room?: boolean;
    /** Guitars and basses with the samples of the sound font, as before the string models */
    samples?: boolean;
}

export class TrackBuses {
    private buses: Bus[] = [];
    private mix: TrackMix[] = [];
    private master = new Ramp(1);
    private synth: Synthesizer | null = null;
    private scratch = new Float32Array(64);
    private frames = 64;
    private music = new Float32Array(128);
    private roomOut = new Float32Array(128);
    private clicks = new Float32Array(128);
    private limiter: Limiter | null = null;
    private rate = 44100;
    /** Palm mutes, harmonics and the like of the notes, by the page */
    readonly articulations = new ArticulationTable();

    constructor(private options: BusOptions = {}) {}

    setMix(tracks: TrackMix[]): void {
        this.mix = tracks;
        this.buses.forEach((_, track) => this.aim(track));
    }

    /** After a stop: the room and the bodies do not ring on when the music starts again. */
    silence(): void {
        this.limiter?.clear();
        for (const bus of this.buses) {
            if (bus) {
                bus.room?.clear();
                bus.rig = bus.rigKind ? makeRig(bus.rigKind, this.rate) : null;
                bus.kit = bus.kit ? makeKit(this.rate) : null;
            }
        }
    }

    /** Take over a synthesizer. Again with the same one it does nothing. */
    attach(synth: Synthesizer): void {
        if (this.synth === synth) {
            return;
        }
        this.synth = synth;
        this.rate = synth.outSampleRate;
        this.limiter = new Limiter(this.rate);
        this.attachMaster(synth);
        // Track of the note that is starting, null for the metronome
        let track: number | null = null;
        let technique = 0;
        let tick = -1;
        // Notes of the same track that start together are a chord, and the pick goes across them
        let chord = { bus: null as Bus | null, tick: -1, count: 0 };

        const { processMidiMessage, noteOn, synthesize } = synth;
        synth.processMidiMessage = (event) => {
            track = event.track ?? null;
            tick = event.tick ?? -1;
            technique = track !== null && event.noteKey !== undefined ? this.articulations.find(track, tick, event.noteKey) : 0;
            processMidiMessage.call(synth, event);
            track = null;
            technique = 0;
        };
        synth.noteOn = (preset, key, velocity) => {
            const note = synth._voicePlayIndex;
            noteOn.call(synth, preset, key, velocity);
            // Voices are reused, so the metronome has to clear it
            const bus = track === null ? null : this.bus(track);
            const font = synth.presets?.[preset];
            const isDrums = !!font && font.bank >= DRUMS;
            const profile = bus && font && !isDrums && !this.options.samples ? profileOf(font.presetNumber) : null;
            if (bus) {
                bus.send = SENDS[profile?.rig ?? (isDrums ? "drums" : "other")];
                if (isDrums && !bus.kit) {
                    bus.kit = makeKit(this.rate);
                }
                if (profile && bus.rigKind !== profile.rig) {
                    bus.rigKind = profile.rig;
                    bus.rig = makeRig(profile.rig, this.rate);
                }
            }
            let isPlayed = false;
            for (const voice of synth._voices) {
                if (voice.playIndex === note && voice.playingPreset !== -1) {
                    if (!Object.hasOwn(voice, "render")) {
                        this.attachVoice(voice);
                        // Its first pitch was worked out before
                        const channel = synth._channels?.channelList[voice.playingChannel];
                        if (channel) {
                            voice.updatePitchRatio(channel, synth.outSampleRate);
                        }
                    }
                    voice.bus = bus;
                    voice.string = null;
                    if (profile) {
                        // One string for each note, although the sound font layers several samples
                        if (isPlayed) {
                            voice.kill();
                            continue;
                        }
                        isPlayed = true;
                        chord = chord.bus === bus && chord.tick === tick && tick >= 0 ? { ...chord, count: chord.count + 1 } : { bus, tick, count: 0 };
                        // The same note of the score sounds the same each time it is played, also lap after lap of a loop
                        const seed = ((Math.max(0, tick) * 131 + key) * 31 + (track ?? 0)) | 0;
                        this.startString(voice, profile, velocity, technique, chord.count * profile.strum * this.rate, seed);
                    }
                }
            }
        };
        synth.synthesize = (buffer, offset, frames) => {
            for (const bus of this.buses) {
                bus?.level.advance(frames);
                bus?.pan.advance(frames);
            }
            this.begin(frames);
            const events = synthesize.call(synth, buffer, offset, frames);
            this.mixDown(buffer, offset, frames);
            this.applyMaster(buffer, offset, frames);
            for (let i = offset; i < offset + frames * 2; i++) buffer[i] = soften(buffer[i]);
            return events;
        };
    }

    private startString(voice: Voice, profile: StringProfile, velocity: number, technique: number, wait: number, seed: number): void {
        const note = voice.string ??= { model: new PluckedString(this.rate), profile, velocity };
        note.profile = profile;
        note.velocity = velocity;
        note.model.start(profile, this.hzOf(voice), velocity, seed, technique, wait);
    }

    private hzOf(voice: Voice): number {
        return 440 * 2 ** ((voice.playingKey + (voice.pitchShift ?? 0) - 69) / 12);
    }

    private begin(frames: number): void {
        if (this.frames < frames || this.music.length < frames * 2) {
            this.frames = frames;
            this.music = new Float32Array(frames * 2);
            this.roomOut = new Float32Array(frames * 2);
            this.clicks = new Float32Array(frames * 2);
            for (const bus of this.buses) {
                if (bus) {
                    bus.mono = new Float32Array(frames);
                    bus.stereo = new Float32Array(frames * 2);
                    bus.roomIn = new Float32Array(frames);
                }
            }
        }
        this.music.fill(0);
        this.clicks.fill(0);
        for (const bus of this.buses) {
            bus?.mono.fill(0);
            bus?.stereo.fill(0);
            bus?.roomIn.fill(0);
        }
    }

    /** The tracks, their room and the clicks, into the output */
    private mixDown(buffer: Float32Array, offset: number, frames: number): void {
        const { music, roomOut } = this;
        for (const bus of this.buses) {
            if (!bus) {
                continue;
            }
            const { rig, mono, stereo, level, pan, roomIn } = bus;
            const isHeard = level.from !== 0 || level.to !== 0;
            if (rig) {
                // The rig keeps sounding while the track is muted, so that it comes back as it was
                for (let i = 0; i < frames; i++) {
                    mono[i] = rig(mono[i]);
                    roomIn[i] += mono[i];
                }
                if (isHeard) {
                    this.place(mono, stereo, 0, frames, level, pan, 0);
                }
            }
            if (this.options.room !== false) {
                const send = bus.send * ROOM_LEVEL;
                for (let i = 0; i < frames; i++) roomIn[i] *= send;
                bus.room ??= new Reverb(this.rate);
                if (bus.room.process(roomIn, roomOut, frames) && isHeard) {
                    this.placeSides(roomOut, stereo, frames, level, pan);
                }
            }
            bus.kit?.(stereo, frames);
            for (let i = 0; i < frames * 2; i++) {
                music[i] += stereo[i];
            }
        }
        this.limiter?.process(music, 0, frames);
        for (let i = 0; i < frames * 2; i++) {
            buffer[offset + i] += music[i] + this.clicks[i];
        }
    }

    /** alphaTab changes the gain of the sounding notes at once. Ramp the whole output instead. */
    private attachMaster(synth: Synthesizer): void {
        let volume = synth.masterVolume;
        synth.masterVolume = 1;
        this.master = new Ramp(volume);
        Object.defineProperty(synth, "masterVolume", {
            get: () => volume,
            set: (value: number) => {
                volume = value;
                this.master = this.aimed(this.master, value);
            },
        });
    }

    private applyMaster(buffer: Float32Array, offset: number, frames: number): void {
        this.master.advance(frames);
        const { from, to } = this.master;
        if (from === 1 && to === 1) {
            return;
        }
        for (let i = 0; i < frames; i++) {
            const gain = from + (to - from) * (i / frames);
            buffer[offset + 2 * i] *= gain;
            buffer[offset + 2 * i + 1] *= gain;
        }
    }

    /** Adds a mono signal to a stereo one with the level and pan of the track, moving them along the block */
    private place(mono: Float32Array, stereo: Float32Array, offset: number, frames: number, level: Ramp, pan: Ramp, samplePan: number): void {
        const start = panGains(pan.from, samplePan);
        const end = pan.from === pan.to ? start : panGains(pan.to, samplePan);
        let left = start[0] * level.from;
        let right = start[1] * level.from;
        const leftStep = (end[0] * level.to - left) / frames;
        const rightStep = (end[1] * level.to - right) / frames;
        for (let i = 0; i < frames; i++) {
            stereo[offset + 2 * i] += mono[i] * left;
            stereo[offset + 2 * i + 1] += mono[i] * right;
            left += leftStep;
            right += rightStep;
        }
    }

    /** Adds a stereo signal with the level of the track, each side by its pan */
    private placeSides(input: Float32Array, stereo: Float32Array, frames: number, level: Ramp, pan: Ramp): void {
        const start = panGains(pan.from);
        const end = pan.from === pan.to ? start : panGains(pan.to);
        // Both at 1 in the center, so that the room keeps its width there
        let left = start[0] * Math.SQRT2 * level.from;
        let right = start[1] * Math.SQRT2 * level.from;
        const leftStep = (end[0] * Math.SQRT2 * level.to - left) / frames;
        const rightStep = (end[1] * Math.SQRT2 * level.to - right) / frames;
        for (let i = 0; i < frames; i++) {
            stereo[2 * i] += input[2 * i] * Math.min(1, left);
            stereo[2 * i + 1] += input[2 * i + 1] * Math.min(1, right);
            left += leftStep;
            right += rightStep;
        }
    }

    private attachVoice(voice: Voice): void {
        const { render, calcPitchRatio, end, endQuick } = voice;
        voice.calcPitchRatio = (pitchShift, rate) => {
            voice.pitchShift = pitchShift;
            calcPitchRatio.call(voice, pitchShift, rate);
        };
        voice.end = (rate) => {
            voice.string?.model.release();
            end.call(voice, rate);
        };
        voice.endQuick = (rate) => {
            voice.string?.model.release(true);
            endQuick.call(voice, rate);
        };
        voice.render = (synth, buffer, offset, frames, isMuted) => {
            const { bus, region, string } = voice;
            if (string && bus) {
                this.renderString(voice, string, bus, frames);
                return;
            }
            if (!bus) {
                // The metronome, apart from the music
                render.call(voice, synth, this.clicks, 0, frames, isMuted);
                return;
            }
            if (this.scratch.length < frames) {
                this.scratch = new Float32Array(frames);
            }
            const mono = this.scratch.fill(0);
            // Muted tracks are rendered too: their notes are still there on return
            voice.mixVolume = 1;
            render.call(voice, { outputMode: MONO, outSampleRate: synth.outSampleRate }, mono, 0, frames, false);
            for (let i = 0; i < frames; i++) bus.roomIn[i] += mono[i];

            const { level, pan } = bus;
            if (level.from === 0 && level.to === 0) {
                return;
            }
            this.place(mono, bus.stereo, 0, frames, level, pan, region.pan);
        };
    }

    private renderString(voice: Voice, string: StringNote, bus: Bus, frames: number): void {
        const { model, profile, velocity } = string;
        if (voice.ampEnv.segment >= RELEASE) {
            model.release();
        }
        const hz = this.hzOf(voice);
        model.tune(hz);
        // What alphaTab would give the sample: the velocity, the channel volume and expression, without what the font takes off this sample
        const gain = 10 ** ((voice.noteGainDb + voice.region.attenuation) / 20) / Math.max(velocity, 1e-3);
        model.render(bus.mono, frames, gain * profile.gain * STRING_LEVEL);
        if (model.isDone) {
            voice.kill();
        }
    }

    private bus(track: number): Bus {
        const { level, pan } = this.targetOf(track);
        return this.buses[track] ??= {
            level: new Ramp(level),
            pan: new Ramp(pan),
            mono: new Float32Array(this.frames),
            stereo: new Float32Array(this.frames * 2),
            rig: null,
            rigKind: null,
            kit: null,
            send: SENDS.other,
            room: null,
            roomIn: new Float32Array(this.frames),
        };
    }

    private targetOf(track: number): TrackMix {
        return this.mix[track] ?? { level: 1, pan: 0 };
    }

    private aim(track: number): void {
        const bus = this.buses[track];
        const { level, pan } = this.targetOf(track);
        if (bus) {
            bus.level = this.aimed(bus.level, level);
            bus.pan = this.aimed(bus.pan, pan);
        }
    }

    /** Without sound there is nothing to smooth, and the next note must not start with the old value. */
    private aimed(ramp: Ramp, target: number): Ramp {
        if (!this.synth?.activeVoiceCount) {
            return new Ramp(target);
        }
        ramp.aim(target, RAMP_SECONDS * this.synth.outSampleRate);
        return ramp;
    }
}
