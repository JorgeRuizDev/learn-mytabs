/** What a score says of the strokes and the fingering of a bar (R69). */
import type { model } from "@coderline/alphatab";
import type { Attack } from "./strum.ts";

// Values of alphaTab, which is only loaded with the player
const PICK = { 1: "up", 2: "down" } as const;
const BRUSH = { 1: "up", 2: "down", 3: "up", 4: "down" } as const;

/** Struck beats of a bar. Notes struck at once are one attack, and tied ones none. */
export function readAttacks(track: model.Track, bar: number): Attack[] {
    const attacks = new Map<number, Attack>();
    for (const voice of track.staves[0].bars[bar]?.voices ?? []) {
        for (const beat of voice.beats) {
            if (beat.graceType || !beat.notes.some((note) => !note.isTieDestination)) {
                continue;
            }
            const tick = Math.round(beat.displayStart);
            const written = PICK[beat.pickStroke as 1 | 2] ?? BRUSH[beat.brushType as 1 | 2 | 3 | 4];
            if (!attacks.get(tick)?.written) {
                attacks.set(tick, written ? { tick, written } : { tick });
            }
        }
    }
    return [...attacks.values()].sort((a, b) => a.tick - b.tick);
}

export interface Fingering {
    /** Empty when the score does not say it */
    name: string;
    /** Where the positions come from. "none" when only the name is known, or nothing. */
    origin: "diagram" | "tab" | "none";
    /** From the highest string. Null is a string that is not played. */
    frets: (number | null)[];
    /** From the thumb, 0, to the little finger, 4. Null when it is not written. */
    fingers: (number | null)[];
}

function fromNotes(beat: model.Beat, strings: number): Pick<Fingering, "frets" | "fingers"> {
    const frets: (number | null)[] = Array(strings).fill(null);
    const fingers: (number | null)[] = Array(strings).fill(null);
    for (const note of beat.notes) {
        // alphaTab counts the strings of a note from the lowest one
        const i = strings - note.string;
        if (note.string > 0 && i >= 0 && !note.isDead) {
            frets[i] = note.fret;
            fingers[i] = note.leftHandFinger >= 0 ? note.leftHandFinger : null;
        }
    }
    return { frets, fingers };
}

/** The chord in force at a tick of a bar. Positions are read, never made up. */
export function readFingering(track: model.Track, bar: number, tick: number): Fingering {
    const staff = track.staves[0];
    const strings = staff.tuning.length;
    let struck: model.Beat | undefined;
    let named: model.Beat | undefined;
    for (let i = bar; i >= 0 && !named; i--) {
        const beats = (staff.bars[i]?.voices ?? []).flatMap((voice) => voice.beats).filter((beat) => i < bar || beat.displayStart <= tick)
            .sort((a, b) => a.displayStart - b.displayStart);
        named = beats.findLast((beat) => beat.chord);
        // Notes of another bar do not tell the chord of this one
        struck ??= i === bar ? beats.findLast((beat) => beat.notes.some((note) => note.string > 0)) : undefined;
    }
    const read = struck && fromNotes(struck, strings);
    // Other notes struck later are another chord, although the score does not name it. A single line of notes is not.
    const isOther = !!named?.chord && !!read && struck !== named && read.frets.filter((fret) => fret !== null).length > 2 &&
        named.chord.strings.some((fret) => fret >= 0) && read.frets.some((fret, i) => fret !== null && fret !== named.chord!.strings[i]);
    const chord = isOther ? undefined : named?.chord;
    const name = chord?.name ?? "";
    if (chord?.strings.some((fret) => fret >= 0)) {
        return { name, origin: "diagram", frets: chord.strings.map((fret) => fret < 0 ? null : fret), fingers: chord.strings.map(() => null) };
    }
    if (read?.frets.some((fret) => fret !== null)) {
        return { name, origin: "tab", ...read };
    }
    return { name, origin: "none", frets: [], fingers: [] };
}
