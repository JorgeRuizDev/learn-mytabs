/** Connects the page with `synth-worker.ts`. */
import { articulationsMessage, collectArticulations } from "./articulations.ts";
import type { TrackMix } from "./mixer.ts";
import type { MetronomeClick } from "./metronome.ts";
import type { ClicksMessage } from "./synth-metronome.ts";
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
    collectArticulations(alphaTab);
}

/** Palm mutes, harmonics and the like of the MIDI just made. alphaTab sends the MIDI after this. */
export function sendArticulations(api: AlphaTab): void {
    api.player?.instance?.worker?.postMessage(articulationsMessage());
}

/** Does nothing with a recording or a video, which have no tracks. */
export function sendMix(api: AlphaTab, tracks: TrackMix[]): void {
    const message: MixMessage = { cmd: "mytabs.setMix", tracks };
    api.player?.instance?.worker?.postMessage(message);
}

/** The clicks of the metronome with the synthesizer, in the ticks of the score. */
export function sendClicks(api: AlphaTab, clicks: MetronomeClick[]): void {
    const message: ClicksMessage = { cmd: "mytabs.setClicks", clicks };
    api.player?.instance?.worker?.postMessage(message);
}
