import { pack } from "./gpc.ts";
import { loadSong } from "./store.ts";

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
