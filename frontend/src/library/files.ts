import { pack, type Manifest } from "./gpc.ts";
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
        audioList,
        youtubeList: data.youtube,
        dispose: () => audioList.forEach(media => URL.revokeObjectURL(media.url)),
    };
}

export async function exportSong(id: string, packageFile: boolean) {
    const { data, files } = await loadSong(id);
    const blob = packageFile ? await pack(data, files) : files.get(data.score.key)!;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = packageFile ? data.title + ".gpc" : data.score.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
