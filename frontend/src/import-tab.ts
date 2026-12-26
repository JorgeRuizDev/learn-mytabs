import { notify } from "@kyvg/vue3-notification";
import { baseURL, checkFetch } from "./app.ts";
import { checkTabFile, maxTabBytes, supportedFormatCommaString, supportedFormatList } from "../../backend/common.ts";

export interface ImportedTab {
    id: string;
    name: string;
}

/**
 * Add a tab file to the library.
 * @throws If the file is not a tab, or the server rejects it
 */
export async function inspectTab(file: File, replacing = false) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!supportedFormatList.includes(ext)) {
        throw new Error(`Unsupported file. Use ${supportedFormatCommaString}`);
    }

    if (file.size > maxTabBytes) throw new Error("Score exceeds 16 MiB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkTabFile(bytes, ext);
    const worker = new Worker(new URL("./practice/inspect-worker.ts", import.meta.url), { type: "module" });
    let timer: ReturnType<typeof setTimeout>;
    const result = await new Promise<{ title: string; artist: string; summary: string }>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Score inspection timed out")), 15000);
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = () => reject(new Error("Score inspection failed"));
        worker.postMessage({ cmd: "mytabs.inspect", bytes }, [bytes.buffer]);
    }).finally(() => {
        clearTimeout(timer);
        worker.terminate();
    });
    const action = replacing ? "Replace this score and keep a backup?" : "Add to library?";
    return window.confirm([file.name, result.title, result.artist, result.summary, action].join("\n")) ? result : null;
}

export async function importTab(file: File): Promise<ImportedTab | null> {
    const score = await inspectTab(file);
    if (!score) return null;

    const formData = new FormData();
    formData.append("file", file);
    formData.append("title", score.title);
    formData.append("artist", score.artist);

    const res = await fetch(baseURL + "/api/new-tab", {
        method: "POST",
        credentials: "include",
        body: formData,
    });
    await checkFetch(res);

    const { id } = await res.json();
    return { id, name: [score.artist, score.title || file.name].filter(Boolean).join(" - ") };
}

/**
 * Import several files, reporting each result.
 * @returns The id of the first one imported, or null if none was
 */
export async function importTabs(files: File[]): Promise<string | null> {
    let first: string | null = null;
    for (const file of files) {
        try {
            const tab = await importTab(file);
            if (!tab) continue;
            notify({ text: `Added: ${tab.name}`, type: "success" });
            first ??= tab.id;
        } catch (e) {
            notify({ text: `${file.name}: ${e instanceof Error ? e.message : "Unknown error"}`, type: "error" });
        }
    }
    return first;
}
