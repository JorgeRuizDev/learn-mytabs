/// <reference lib="webworker" />
/** Listens to the blocks of the microphone outside of the page. The samples end here: only what was heard goes on. */
import { Detector, type Heard } from "./listen-detect.ts";
import type { Block } from "./listen-worklet.ts";

export type ListenMessage =
    | { type: "heard"; heard: Heard }
    /** Everything before this frame is analyzed */
    | { type: "until"; frame: number; peak: number }
    /** Samples that never came */
    | { type: "gap"; from: number; to: number };

/** The level is told this often, in blocks */
const TELL_EVERY = 4;

const tell = (message: ListenMessage) => self.postMessage(message);

self.onmessage = ({ data: { port, rate } }: MessageEvent<{ port: MessagePort; rate: number }>) => {
    const detector = new Detector(rate, (heard) => tell({ type: "heard", heard }));
    let next: number | null = null;
    let peak = 0;
    let count = 0;
    port.onmessage = ({ data: { frame, samples } }: MessageEvent<Block>) => {
        port.postMessage(null);
        if (next !== null && frame !== next) {
            tell({ type: "gap", from: next, to: frame });
        }
        next = frame + samples.length;
        detector.push(samples, frame);
        for (const sample of samples) {
            peak = Math.max(peak, Math.abs(sample));
        }
        if (++count % TELL_EVERY === 0) {
            tell({ type: "until", frame: next, peak });
            peak = 0;
        }
    };
};
