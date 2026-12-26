import JSZip from "npm:jszip@~3.10.1";
import { validateScore } from "../frontend/src/practice/score-view.ts";

// alphaTab otherwise treats Deno as a browser.
delete (globalThis as { Window?: unknown }).Window;
const { importer, Settings } = await import("npm:@coderline/alphatab@1.8.4");

const worker = self as unknown as {
    onmessage: (event: MessageEvent<{ bytes: Uint8Array; ext: string }>) => void;
    postMessage: (result: string | null) => void;
};
worker.onmessage = async ({ data }) => {
    try {
        if (data.ext === "gp") await JSZip.loadAsync(data.bytes, { checkCRC32: true });
        const score = importer.ScoreLoader.loadScoreFromBytes(data.bytes, new Settings());
        validateScore(score);
        worker.postMessage(null);
    } catch (error) {
        worker.postMessage(String(error));
    }
};
