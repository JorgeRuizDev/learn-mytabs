// The library of the app: the data layer of src/data, holding the manifests of features/library/gpc.ts.
// Pages import `library` from here; nothing else opens the database.
import { createIndexedDbLibrary } from "@/data/indexeddb.ts";
import type { DocumentSpec, SongList, StoredSong } from "@/data/types.ts";
import { matchTracks } from "../../audio/mixer.ts";
import type { CatalogTrack } from "./catalog.ts";
import { checkScoreFile, extensionOf } from "./formats.ts";
import { filesOf, type Manifest, manifest, mediaType } from "./gpc.ts";

export type Song = StoredSong<Manifest>;
export type { SongList };

/** What the data layer needs to know of a manifest */
export const songSpec: DocumentSpec<Manifest> = {
    parse: (value) => manifest.parse(value),
    filesOf,
    mediaType,
    async checkFiles(data, files) {
        const score = files.get(data.score.key);
        if (!score) throw new Error("The song came without its score");
        checkScoreFile(new Uint8Array(await score.arrayBuffer()), extensionOf(data.score.filename));
    },
    asConflictCopy: (data) => ({ ...data, title: data.title.slice(0, 500) + " (conflict)" }),
};

export const library = createIndexedDbLibrary(songSpec);

/** An independent arrangement, with its own files, practice settings and identity */
export async function duplicateSong(id: string): Promise<string> {
    const { data, files } = await library.loadSong(id);
    const arrangement = data.arrangement ? data.arrangement.slice(0, 500) + " (copy)" : "Copy";
    return library.addSong({ ...data, arrangement, created: true, fav: false }, files);
}

/** What a score says of its tracks, keeping the levels that the musician gave them */
export function setTracks(data: Manifest, score: { tracks: CatalogTrack[]; content: Manifest["content"] }): void {
    const known = matchTracks(score.tracks, data.tracks ?? []);
    data.tracks = score.tracks.map((track) => ({ ...track, level: known.get(track)?.level }));
    data.content = score.content;
    const { defaultTrack } = data.practice;
    if (typeof defaultTrack === "number") {
        data.practice.defaultTrack = [...known].find(([, old]) => old.index === defaultTrack)?.[0].index ?? null;
    }
}
