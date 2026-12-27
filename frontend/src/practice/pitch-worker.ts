/// <reference lib="webworker" />
import { type Event, type Note, type Piece, sync } from "../../../pitch-analyzer/pitch.ts";
import { Measurer } from "./pitch-measure.ts";
import wasmUrl from "./pitch_analyzer.wasm?url";

export type PitchRequest =
    | { id: number; cmd: "sync"; pieces: Piece[]; sampleRate: number; events: Event[]; beats: number[] }
    | { id: number; cmd: "analyze"; pcm: Float32Array[]; sampleRate: number; notes: Note[]; tuning: number };

let module: Promise<WebAssembly.Module> | undefined;

/**
 * The same audio comes again and again while each bar is tried earlier and later: its spectra are kept, for the
 * mix and both sides.
 */
const measurers: { key: string; measurer: Measurer }[] = [];
function measurerOf(pcm: Float32Array, sampleRate: number): Measurer {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += pcm[Math.floor((i * pcm.length) / 256)] ?? 0;
    const key = `${sampleRate}:${pcm.length}:${sum}`;
    let found = measurers.find((m) => m.key === key);
    if (!found) {
        found = { key, measurer: new Measurer(pcm, sampleRate) };
        measurers.unshift(found);
        measurers.length = Math.min(measurers.length, 3);
    }
    return found.measurer;
}

self.onmessage = async ({ data }: MessageEvent<PitchRequest>) => {
    try {
        let result;
        if (data.cmd === "sync") {
            module ??= fetch(wasmUrl).then(async (response) => WebAssembly.compile(await response.arrayBuffer()));
            result = await sync(await module, data.pieces, data.sampleRate, data.events, data.beats);
        } else result = data.pcm.map((pcm) => measurerOf(pcm, data.sampleRate).analyze(data.notes, data.tuning));
        self.postMessage({ id: data.id, result });
    } catch (error) {
        module = undefined;
        self.postMessage({ id: data.id, error: (error as Error).message });
    }
};
