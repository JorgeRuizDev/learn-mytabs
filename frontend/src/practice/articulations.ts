/**
 * How each note of the score is played, for the string models of the synthesizer.
 *
 * alphaTab writes palm mutes and dead notes into the MIDI only as shorter notes,
 * and hammer-ons only as softer ones. The models can sound them as they are, so
 * the page writes down, while alphaTab makes the MIDI, the technique of each note
 * that starts, by its track, tick and key, and the worker looks it up when the
 * note arrives. It relies on internals of alphaTab 1.8.4, as `track-bus.ts`.
 */

export const PALM_MUTE = 1;
export const DEAD = 2;
export const HARMONIC = 4;
/** Hammer-on, pull-off or tapped: the string sounds without being picked again */
export const LEGATO = 8;
export const GHOST = 16;
/** Slapped or popped, on a bass */
export const SLAP = 32;

export interface ArticulationsMessage {
    cmd: "mytabs.setArticulations";
    /** Track, tick, key and flags of each note with any, one after the other */
    notes: number[];
}

/** `HarmonicType.None` */
const NO_HARMONIC = 0;

// deno-lint-ignore no-explicit-any
type AlphaTab = any;

interface Note {
    isPalmMute: boolean;
    isDead: boolean;
    isGhost: boolean;
    harmonicType: number;
    hammerPullOrigin: unknown;
    isLeftHandTapped?: boolean;
    beat: { tap?: boolean; slap?: boolean; pop?: boolean; voice: { bar: { staff: { isPercussion: boolean } } } };
}

export function flagsOf(note: Note): number {
    if (note.beat.voice.bar.staff.isPercussion) {
        return 0;
    }
    return (note.isPalmMute ? PALM_MUTE : 0) |
        (note.isDead ? DEAD : 0) |
        (note.harmonicType !== NO_HARMONIC ? HARMONIC : 0) |
        (note.hammerPullOrigin || note.isLeftHandTapped || note.beat.tap ? LEGATO : 0) |
        (note.isGhost ? GHOST : 0) |
        (note.beat.slap || note.beat.pop ? SLAP : 0);
}

let latest: number[] = [];

/** Keeps what alphaTab generates from now on. Call it before the score is loaded. */
export function collectArticulations(alphaTab: AlphaTab): void {
    const { MidiFileGenerator, AlphaSynthMidiFileHandler } = alphaTab.midi;
    const generator = MidiFileGenerator.prototype;
    if (generator.mytabsArticulations) {
        return;
    }
    generator.mytabsArticulations = true;
    let notes: number[] | null = null;
    let current: Note | null = null;

    const { generate, _generateNote } = generator;
    generator.generate = function (...args: unknown[]) {
        notes = [];
        try {
            return generate.apply(this, args);
        } finally {
            latest = notes;
            notes = null;
        }
    };
    generator._generateNote = function (note: Note, ...args: unknown[]) {
        current = note;
        try {
            return _generateNote.call(this, note, ...args);
        } finally {
            current = null;
        }
    };
    const handler = AlphaSynthMidiFileHandler.prototype;
    const { addNote } = handler;
    handler.addNote = function (this: { tickShift?: number }, track: number, start: number, length: number, key: number, velocity: number, channel: number) {
        const flags = notes && current ? flagsOf(current) : 0;
        if (flags) {
            notes!.push(track, start + (this.tickShift ?? 0), key, flags);
        }
        return addNote.call(this, track, start, length, key, velocity, channel);
    };
}

/** What the last MIDI generated in this page needs. */
export function articulationsMessage(): ArticulationsMessage {
    return { cmd: "mytabs.setArticulations", notes: latest };
}

/** In the worker: the techniques of the notes, by where they start */
export class ArticulationTable {
    private flags = new Map<string, number>();

    set(notes: number[]): void {
        this.flags.clear();
        for (let i = 0; i + 3 < notes.length; i += 4) {
            this.flags.set(`${notes[i]}:${notes[i + 1]}:${notes[i + 2]}`, notes[i + 3]);
        }
    }

    find(track: number, tick: number, key: number): number {
        return this.flags.size ? this.flags.get(`${track}:${tick}:${key}`) ?? 0 : 0;
    }
}
