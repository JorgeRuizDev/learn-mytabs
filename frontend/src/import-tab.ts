import { notify } from "@kyvg/vue3-notification";
import { baseURL, checkFetch } from "./app.ts";
import { checkTabFile, maxTabBytes, supportedFormatCommaString, supportedFormatList } from "../../backend/common.ts";
import { unpack } from "./library/gpc.ts";
import { addSong, editSong, loadSong, serverMode, setTracks } from "./library/store.ts";
import type { Blank, CatalogTrack, Entry } from "./library/catalog.ts";

export const importFormats = supportedFormatCommaString + (serverMode ? "" : ", .gpc");

export interface ImportedTab {
    id: string;
    name: string;
}

interface Inspection {
    title: string;
    artist: string;
    summary: string;
    tracks: CatalogTrack[];
    content: Entry["content"];
}

/** The score engine is only loaded in the worker, and only while it is needed. */
async function runWorker<T>(message: object, transfer: Transferable[] = []): Promise<T> {
    const worker = new Worker(new URL("./practice/inspect-worker.ts", import.meta.url), { type: "module" });
    let timer: ReturnType<typeof setTimeout>;
    return await new Promise<T>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Score inspection timed out")), 15000);
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = () => reject(new Error("Score inspection failed"));
        worker.postMessage(message, transfer);
    }).finally(() => {
        clearTimeout(timer);
        worker.terminate();
    });
}

/** @throws If the file is not a tab */
async function inspectScore(file: File): Promise<Inspection> {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!supportedFormatList.includes(ext)) {
        throw new Error(`Unsupported file. Use ${supportedFormatCommaString}`);
    }

    if (file.size > maxTabBytes) throw new Error("Score exceeds 16 MiB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkTabFile(bytes, ext);
    return runWorker({ cmd: "mytabs.inspect", bytes }, [bytes.buffer]);
}

/** Show what a file contains and ask before using it. */
export async function inspectTab(file: File, replacing = false) {
    const result = await inspectScore(file);
    const action = replacing ? (serverMode ? "Replace this score and keep a backup?" : "Replace this score?") : "Add to library?";
    return window.confirm([file.name, result.title, result.artist, result.summary, action].join("\n")) ? result : null;
}

/** Create an arrangement with one bar of rests (R06). */
export async function createTab(blank: Blank, arrangement: string): Promise<string> {
    const { bytes } = await runWorker<{ bytes: Uint8Array<ArrayBuffer> }>({ cmd: "mytabs.create", blank });
    const file = new File([bytes], blank.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 200) + ".gp");
    const { tracks, content } = await inspectScore(file);
    const key = crypto.randomUUID();
    const artist = blank.artist.trim();
    return addSong({
        version: 1,
        title: blank.title,
        artist,
        arrangement,
        folder: [artist || "Unknown Artist"],
        created: true,
        tracks,
        content,
        score: { key, filename: file.name, size: file.size },
        media: [],
        youtube: [],
        cues: [],
        practice: {},
    }, new Map([[key, file]]));
}

/** Read the tracks of a song saved before the library kept them. */
export async function catalogSong(id: string): Promise<void> {
    const { data, files } = await loadSong(id);
    const score = await inspectScore(new File([files.get(data.score.key)!], data.score.filename));
    await editSong(id, (current) => {
        // The file may have been replaced meanwhile
        if (current.score.key === data.score.key) setTracks(current, score);
    });
}

/**
 * Add a tab file to the library.
 * @throws If the file is not a tab, or the server rejects it
 */
export async function importTab(file: File): Promise<ImportedTab | null> {
    if (!serverMode && file.name.toLowerCase().endsWith(".gpc")) {
        const { data, files } = await unpack(file);
        const score = new File([files.get(data.score.key)!], data.score.filename);
        const inspected = await inspectTab(score);
        if (!inspected) return null;
        // The score is the source. The package only adds the levels.
        setTracks(data, inspected);
        return { id: await addSong(data, files), name: data.title };
    }
    const score = await inspectTab(file);
    if (!score) return null;
    if (!serverMode) {
        const key = crypto.randomUUID();
        const title = score.title.trim() || file.name;
        const artist = score.artist.trim();
        const id = await addSong({
            version: 1,
            title,
            artist,
            folder: [artist || "Unknown Artist"],
            tracks: score.tracks,
            content: score.content,
            score: { key, filename: file.name, size: file.size },
            media: [],
            youtube: [],
            cues: [],
            practice: {},
        }, new Map([[key, file]]));
        return { id, name: [artist, title].filter(Boolean).join(" - ") };
    }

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
