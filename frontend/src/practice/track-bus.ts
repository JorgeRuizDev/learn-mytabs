/**
 * Level and pan of each track inside alphaTab's synthesizer (R57, R58, R64).
 *
 * alphaTab only changes volume and mute live, at once, which clicks, and by MIDI
 * channel, which all the drum tracks share. Pan is read from the file only.
 * This runs in the synthesizer worker and takes over the last step of each
 * voice: alphaTab renders it in mono, and it is placed here with short ramps.
 *
 * It relies on internals of alphaTab 1.8.4. `test/track-bus_test.ts` runs it
 * against the real synthesizer, so an update that breaks them does not go unseen.
 */
import type { TrackMix } from "./mixer.ts";

export const RAMP_SECONDS = 0.01;
/** `OutputMode.Mono` of alphaTab, which does not export it */
const MONO = 2;

export interface MixMessage {
    cmd: "mytabs.setMix";
    tracks: TrackMix[];
}

interface Voice {
    playingPreset: number;
    playIndex: number;
    /** -0.5 to 0.5: where the sound font places this sample */
    region: { pan: number };
    mixVolume: number;
    render(synth: { outputMode: number; outSampleRate: number }, buffer: Float32Array, offset: number, frames: number, isMuted: boolean): void;
    bus?: Bus | null;
}

/** The parts of alphaTab's TinySoundFont that are used */
export interface Synthesizer {
    outSampleRate: number;
    activeVoiceCount: number;
    masterVolume: number;
    _voices: Voice[];
    _voicePlayIndex: number;
    synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
    noteOn(preset: number, key: number, velocity: number): void;
    processMidiMessage(event: { track?: number }): void;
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

export class TrackBuses {
    private buses: Bus[] = [];
    private mix: TrackMix[] = [];
    private master = new Ramp(1);
    private synth: Synthesizer | null = null;
    private scratch = new Float32Array(64);

    setMix(tracks: TrackMix[]): void {
        this.mix = tracks;
        this.buses.forEach((_, track) => this.aim(track));
    }

    /** Take over a synthesizer. Again with the same one it does nothing. */
    attach(synth: Synthesizer): void {
        if (this.synth === synth) {
            return;
        }
        this.synth = synth;
        this.attachMaster(synth);
        // Track of the note that is starting, null for the metronome
        let track: number | null = null;

        const { processMidiMessage, noteOn, synthesize } = synth;
        synth.processMidiMessage = (event) => {
            track = event.track ?? null;
            processMidiMessage.call(synth, event);
            track = null;
        };
        synth.noteOn = (preset, key, velocity) => {
            const note = synth._voicePlayIndex;
            noteOn.call(synth, preset, key, velocity);
            // Voices are reused, so the metronome has to clear it
            const bus = track === null ? null : this.bus(track);
            for (const voice of synth._voices) {
                if (voice.playIndex === note && voice.playingPreset !== -1) {
                    voice.bus = bus;
                    if (!Object.hasOwn(voice, "render")) {
                        this.attachVoice(voice);
                    }
                }
            }
        };
        synth.synthesize = (buffer, offset, frames) => {
            for (const bus of this.buses) {
                bus?.level.advance(frames);
                bus?.pan.advance(frames);
            }
            const events = synthesize.call(synth, buffer, offset, frames);
            this.applyMaster(buffer, offset, frames);
            // Without raised tracks the sound is the one of always
            if (this.mix.some(({ level }) => level > 1)) {
                for (let i = offset; i < offset + frames * 2; i++) buffer[i] = soften(buffer[i]);
            }
            return events;
        };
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

    private attachVoice(voice: Voice): void {
        const render = voice.render;
        voice.render = (synth, buffer, offset, frames, isMuted) => {
            const { bus, region } = voice;
            if (!bus) {
                render.call(voice, synth, buffer, offset, frames, isMuted);
                return;
            }
            if (this.scratch.length < frames) {
                this.scratch = new Float32Array(frames);
            }
            const mono = this.scratch.fill(0);
            // Muted tracks are rendered too: their notes are still there on return
            voice.mixVolume = 1;
            render.call(voice, { outputMode: MONO, outSampleRate: synth.outSampleRate }, mono, 0, frames, false);

            const { level, pan } = bus;
            if (level.from === 0 && level.to === 0) {
                return;
            }
            const start = panGains(pan.from, region.pan);
            const end = pan.from === pan.to ? start : panGains(pan.to, region.pan);
            let left = start[0] * level.from;
            let right = start[1] * level.from;
            const leftStep = (end[0] * level.to - left) / frames;
            const rightStep = (end[1] * level.to - right) / frames;
            for (let i = 0; i < frames; i++) {
                buffer[offset + 2 * i] += mono[i] * left;
                buffer[offset + 2 * i + 1] += mono[i] * right;
                left += leftStep;
                right += rightStep;
            }
        };
    }

    private bus(track: number): Bus {
        const { level, pan } = this.targetOf(track);
        return this.buses[track] ??= { level: new Ramp(level), pan: new Ramp(pan) };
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
