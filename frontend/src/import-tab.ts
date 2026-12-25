import { notify } from "@kyvg/vue3-notification";
import { baseURL, checkFetch } from "./app.ts";
import { supportedFormatCommaString, supportedFormatList } from "../../backend/common.ts";

export interface ImportedTab {
    id: string;
    name: string;
}

/**
 * Add a tab file to the library.
 * @throws If the file is not a tab, or the server rejects it
 */
export async function importTab(file: File): Promise<ImportedTab> {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!supportedFormatList.includes(ext)) {
        throw new Error(`Unsupported file. Use ${supportedFormatCommaString}`);
    }

    // Parse the file with AlphaTab to ensure it's valid. It is a big module, so
    // it is only loaded when needed.
    const alphaTab = await import("@coderline/alphatab");
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
        new Uint8Array(await file.arrayBuffer()),
        new alphaTab.Settings(),
    );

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
    const ids = await Promise.all(files.map(async (file) => {
        try {
            const tab = await importTab(file);
            notify({ text: `Added: ${tab.name}`, type: "success" });
            return tab.id;
        } catch (e) {
            notify({ text: `${file.name}: ${e instanceof Error ? e.message : "Unknown error"}`, type: "error" });
            return null;
        }
    }));
    return ids.find((id) => id !== null) ?? null;
}
