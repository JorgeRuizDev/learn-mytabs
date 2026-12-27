/// <reference lib="webworker" />
import { analyze, type Event, type Note, type Piece, sync } from "../../../pitch-analyzer/pitch.ts";
import wasmUrl from "./pitch_analyzer.wasm?url";

export type PitchRequest =
    | { id: number; cmd: "sync"; pieces: Piece[]; sampleRate: number; events: Event[]; beats: number[] }
    | { id: number; cmd: "analyze"; pcm: Float32Array[]; sampleRate: number; notes: Note[] };

let module: Promise<WebAssembly.Module> | undefined;

self.onmessage = async ({ data }: MessageEvent<PitchRequest>) => {
    try {
        module ??= fetch(wasmUrl).then(async (response) => WebAssembly.compile(await response.arrayBuffer()));
        const wasm = await module;
        const result = data.cmd === "sync"
            ? (await sync(wasm, data.pieces, data.sampleRate, data.events, data.beats)).beats
            : await Promise.all(data.pcm.map((pcm) => analyze(wasm, pcm, data.sampleRate, data.notes)));
        self.postMessage({ id: data.id, result });
    } catch (error) {
        module = undefined;
        self.postMessage({ id: data.id, error: (error as Error).message });
    }
};
