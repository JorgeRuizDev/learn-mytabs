/** Thin wrapper over the WASM module. Works in browsers, workers, Deno, Node and edge functions. */

export interface Note {
    /** Seconds in the audio. */
    start: number;
    end: number;
    /** Fretted note, before any bend. */
    midi: number;
    /** Written bend in cents: first, farthest and last point. */
    bend?: [start: number, peak: number, end: number];
    vibrato?: boolean;
    tremolo?: boolean;
}

// Same order as the bits in src/lib.rs
const flagNames = [
    "unreliable",
    "noAttack",
    "jumps",
    "otherPitch",
    "bendMissing",
    "bendUnwritten",
    "bendHeight",
    "bendShape",
    "vibratoMissing",
    "vibratoUnwritten",
    "tremoloMissing",
] as const;
export type Flag = typeof flagNames[number];

// Same order as `Report` in src/lib.rs, after `flags` and before the curve
const fieldNames = [
    "confidence",
    "start",
    "end",
    "startCents",
    "peakCents",
    "endCents",
    "bendFrom",
    "bendTo",
    "releaseFrom",
    "releaseTo",
    "vibratoStart",
    "vibratoHz",
    "vibratoCents",
    "tremoloHz",
    "tremoloDb",
    "tremoloRise",
] as const;

/** Times in seconds, pitches in cents over the written note. NaN when not found. */
export type Report = Record<typeof fieldNames[number], number> & {
    flags: Flag[];
    /** Cents, one point every `hop` seconds from `start`. NaN where there is no clear pitch. */
    curve: Float32Array;
};

export const hop = 0.005;

const noteSize = 7;
const reportSize = fieldNames.length + 3;

interface Exports {
    memory: WebAssembly.Memory;
    input(samples: number, notes: number): number;
    run(samples: number, notes: number, sampleRate: number, tuning: number): number;
}

/**
 * @param module The compiled pitch_analyzer.wasm
 * @param pcm Mono audio
 * @param tuning Cents over A = 440 Hz. By default it is taken from the notes without techniques.
 */
export async function analyze(module: WebAssembly.Module, pcm: Float32Array, sampleRate: number, notes: Note[], tuning = NaN): Promise<{ tuning: number; notes: Report[] }> {
    // A new instance each time, so the memory of a long song is given back.
    const wasm = (await WebAssembly.instantiate(module)).exports as unknown as Exports;
    const at = wasm.input(pcm.length, notes.length) >>> 0;
    if (!at) {
        throw new Error("Not enough memory for this audio");
    }
    const input = new Float32Array(wasm.memory.buffer, at, pcm.length + notes.length * noteSize);
    input.set(pcm);
    notes.forEach((n, i) => {
        const techniques = (n.vibrato ? 1 : 0) | (n.tremolo ? 2 : 0);
        input.set([n.start, n.end, n.midi, ...(n.bend ?? [0, 0, 0]), techniques], pcm.length + i * noteSize);
    });

    const out = wasm.run(pcm.length, notes.length, sampleRate, tuning) >>> 0;
    if (!out) {
        throw new Error("Not enough memory for these notes");
    }
    const [usedTuning, curveLength] = new Float32Array(wasm.memory.buffer, out, 2);
    const reports = new Float32Array(wasm.memory.buffer, out + 8, notes.length * reportSize);
    const curves = new Float32Array(wasm.memory.buffer, out + 8 + reports.byteLength, curveLength);
    return {
        tuning: usedTuning,
        notes: notes.map((_, i) => {
            const [flags, ...values] = reports.subarray(i * reportSize, (i + 1) * reportSize);
            const [from, length] = values.slice(fieldNames.length);
            return {
                ...Object.fromEntries(fieldNames.map((name, k) => [name, values[k]])) as Record<typeof fieldNames[number], number>,
                flags: flagNames.filter((_, bit) => flags & (1 << bit)),
                curve: curves.slice(from, from + length),
            };
        }),
    };
}
