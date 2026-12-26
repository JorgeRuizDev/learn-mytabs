/** Connects the page with `synth-worker.ts`. */
import type { TrackMix } from "./mixer.ts";
import type { MixMessage } from "./track-bus.ts";

// deno-lint-ignore no-explicit-any
type AlphaTab = any;

/** Make alphaTab start its workers from our file. Call it before creating the player. */
export function useSynthWorker(alphaTab: AlphaTab): void {
    // alphaTab does `new Environment.alphaTabWorker(url, options)`
    const create = function () {
        return new Worker(new URL("./synth-worker.ts", import.meta.url), { type: "module" });
    };
    Object.defineProperty(alphaTab.Environment, "alphaTabWorker", { configurable: true, get: () => create });
}

/** Does nothing with a recording or a video, which have no tracks. */
export function sendMix(api: AlphaTab, tracks: TrackMix[]): void {
    const message: MixMessage = { cmd: "mytabs.setMix", tracks };
    api.player?.instance?.worker?.postMessage(message);
}
