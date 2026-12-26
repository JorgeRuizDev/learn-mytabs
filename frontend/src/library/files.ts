import type { Cue } from "../practice/cues.ts";
import { clipFormats, maxClipBytes, pack, type Manifest } from "./gpc.ts";
import { editSong, loadSong } from "./store.ts";

type Media = Manifest["media"][number] | Manifest["youtube"][number];

export async function saveLocalSync(id: string, media: Media) {
    const { syncMethod, simpleSync, advancedSync, route } = media;
    await editSong(id, data => {
        const target = "videoID" in media ? data.youtube.find(y => y.videoID === media.videoID) : data.media.find(m => m.key === media.key);
        if (!target) throw new Error("Media unavailable");
        Object.assign(target, { syncMethod, simpleSync, advancedSync, route: syncMethod === "advanced" ? route : undefined });
    });
}

export interface Clip {
    filename: string;
    blob: Blob;
}

/** @throws If a recording cannot go with the song */
export function checkClip(file: File): void {
    if (!clipFormats.includes(file.name.split(".").pop()!.toLowerCase())) throw new Error(`Use a recording in ${clipFormats.join(", ")}`);
    if (!file.size || file.size > maxClipBytes) throw new Error("The recording is empty or over 10 MiB");
}

/** Save the cues and, of the recordings, only those in use. */
export async function saveCues(id: string, cues: Cue[], clips: Map<string, Clip>) {
    const used = [...new Set(cues.flatMap((cue) => cue.clip ?? []))];
    await editSong(id, (data, files) => {
        for (const { key } of data.clips) files.delete(key);
        data.cues = cues;
        data.clips = used.map((key) => ({ key, filename: clips.get(key)!.filename, size: clips.get(key)!.blob.size }));
        for (const key of used) files.set(key, clips.get(key)!.blob);
    }, true);
}

export async function openLocal(id: string) {
    const { data, files } = await loadSong(id);
    const score = files.get(data.score.key)!;
    const audioList = data.media.map(media => ({
        ...media,
        url: URL.createObjectURL(files.get(media.key)!),
    }));
    return {
        tab: { ...data, id, originalFilename: data.score.filename },
        score,
        clips: new Map<string, Clip>(data.clips.map(({ key, filename }) => [key, { filename, blob: files.get(key)! }])),
        audioList,
        youtubeList: data.youtube,
        dispose: () => audioList.forEach(media => URL.revokeObjectURL(media.url)),
    };
}

export function saveFile(blob: Blob, filename: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function exportSong(id: string, packageFile: boolean) {
    const { data, files } = await loadSong(id);
    if (packageFile) saveFile(await pack(data, files), data.title + ".gpc");
    else saveFile(files.get(data.score.key)!, data.score.filename);
}
