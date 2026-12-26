import { matchTracks } from "../practice/mixer.ts";
import type { CatalogTrack } from "./catalog.ts";
import { type Files, type Manifest, manifest, type ManifestInput } from "./gpc.ts";

export const serverMode = window.isDemo || window.serverLibrary || import.meta.env.VITE_SERVER_LIBRARY === "true";
export const changed = new EventTarget();
export interface Song {
    owner: string;
    id: string;
    revision: string;
    base: string | null;
    data: Manifest | null;
    createdAt: string;
    lastAccessAt?: string;
    /** Only in the trash */
    deletedAt?: string;
}

/** Ordered references to songs. It stays in this browser. A reference may point to a song in the trash. */
export interface SongList {
    owner: string;
    id: string;
    name: string;
    position: number;
    songs: string[];
}

let owner = "guest";
export function useLibrary(account: string) {
    owner = account;
}

// Deleted songs change owner, so neither the library nor the sync sees them
const trash = (account = owner) => "trash:" + account;

let database: Promise<IDBDatabase>;
function open() {
    return database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("mytabs-library", 2);
        request.onupgradeneeded = ({ oldVersion }) => {
            const db = request.result;
            if (oldVersion < 1) {
                db.createObjectStore("songs", { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
                db.createObjectStore("files");
            }
            db.createObjectStore("lists", { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
        };
        request.onsuccess = () => {
            // Let a newer version of the app upgrade the library from another window
            request.result.onversionchange = () => request.result.close();
            resolve(request.result);
        };
        request.onblocked = () => reject(new Error("Close the other Learn MyTabs windows and reload to update the library"));
        request.onerror = () => reject(request.error);
    });
}

function read<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

interface Stores {
    songs: IDBObjectStore;
    files: IDBObjectStore;
    lists: IDBObjectStore;
}

/** All of it is saved or, if anything fails, nothing is. The action may only wait for requests. */
async function write<T>(action: (stores: Stores) => T | Promise<T>): Promise<T> {
    const db = await open();
    const tx = db.transaction(["songs", "files", "lists"], "readwrite");
    const complete = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("Could not save library"));
    });
    complete.catch(() => {});
    try {
        const result = await action({ songs: tx.objectStore("songs"), files: tx.objectStore("files"), lists: tx.objectStore("lists") });
        await complete;
        return result;
    } catch (error) {
        try {
            tx.abort();
        } catch {
            // Already aborted
        }
        throw error;
    }
}

function edited() {
    changed.dispatchEvent(new Event("edit"));
}

export async function list(account = owner): Promise<Song[]> {
    const db = await open();
    return read(db.transaction("songs").objectStore("songs").index("owner").getAll(account));
}

export function listTrash() {
    return list(trash());
}

export async function loadSong(id: string) {
    const db = await open();
    const tx = db.transaction(["songs", "files"]);
    const key = [owner, id];
    const [song, files]: [Song, Files] = await Promise.all([
        read(tx.objectStore("songs").get(key)),
        read(tx.objectStore("files").get(key)),
    ]);
    if (!song?.data || !files) throw new Error("Song unavailable in this library");
    return { song, data: song.data, files };
}

export async function addSong(data: ManifestInput, files: Files) {
    const id = crypto.randomUUID();
    const song: Song = { owner, id, revision: crypto.randomUUID(), base: null, data: manifest.parse(data), createdAt: new Date().toISOString() };
    await write(({ songs, files: blobs }) => {
        songs.add(song);
        blobs.add(files, [song.owner, id]);
    });
    edited();
    return id;
}

/** An independent arrangement, with its own files, practice settings and identity. */
export async function duplicateSong(id: string) {
    const { data, files } = await loadSong(id);
    return addSong({ ...data, arrangement: data.arrangement ? data.arrangement.slice(0, 500) + " (copy)" : "Copy", created: true, fav: false }, files);
}

export async function editSong(id: string, edit: (data: Manifest, files: Files) => void, changeFiles = false) {
    const key = [owner, id];
    await write(async ({ songs, files: blobs }) => {
        const song: Song = await read(songs.get(key));
        if (!song?.data) throw new Error("Song unavailable");
        const files = changeFiles ? await read(blobs.get(key)) : new Map();
        edit(song.data, files);
        song.data = manifest.parse(song.data);
        song.revision = crypto.randomUUID();
        songs.put(song);
        if (changeFiles) blobs.put(files, key);
    });
    edited();
}

/** What a score says of its tracks, keeping the levels that the musician gave them. */
export function setTracks(data: Manifest, score: { tracks: CatalogTrack[]; content: Manifest["content"] }) {
    const known = matchTracks(score.tracks, data.tracks ?? []);
    data.tracks = score.tracks.map((track) => ({ ...track, level: known.get(track)?.level }));
    data.content = score.content;
    const { defaultTrack } = data.practice;
    if (typeof defaultTrack === "number") {
        data.practice.defaultTrack = [...known].find(([, old]) => old.index === defaultTrack)?.[0].index ?? null;
    }
}

export async function recordAccess(id: string) {
    await write(async ({ songs }) => {
        const song: Song = await read(songs.get([owner, id]));
        if (song?.data) songs.put({ ...song, lastAccessAt: new Date().toISOString() });
    });
}

/** Move a song to the trash. Its lists keep the reference, so restoring it brings back its place. */
export async function deleteSong(id: string) {
    const key = [owner, id];
    await write(async ({ songs, files }) => {
        const song: Song = await read(songs.get(key));
        if (!song?.data) return;
        songs.put({ ...song, owner: trash(), deletedAt: new Date().toISOString() });
        files.put(await read(files.get(key)), [trash(), id]);
        if (owner === "guest") songs.delete(key);
        else songs.put({ ...song, revision: crypto.randomUUID(), data: null });
        files.delete(key);
    });
    edited();
}

export async function restoreSong(id: string) {
    const from = [trash(), id];
    await write(async ({ songs, files }) => {
        const { deletedAt: _, ...song }: Song = await read(songs.get(from));
        const current: Song | undefined = await read(songs.get([owner, id]));
        // Another device may have kept editing it
        const newId = current?.data ? crypto.randomUUID() : id;
        songs.put({ ...song, owner, id: newId, revision: crypto.randomUUID(), base: current && !current.data ? current.base : null });
        files.put(await read(files.get(from)), [owner, newId]);
        songs.delete(from);
        files.delete(from);
    });
    edited();
}

/** Delete songs in the trash for good. */
export async function purgeSongs(ids: string[]) {
    await write(async ({ songs, files, lists }) => {
        const gone = new Set<string>();
        for (const id of ids) {
            songs.delete([trash(), id]);
            files.delete([trash(), id]);
            const current: Song | undefined = await read(songs.get([owner, id]));
            if (!current?.data) gone.add(id);
        }
        for (const list of await listsOf(lists)) {
            if (list.songs.some((id) => gone.has(id))) lists.put({ ...list, songs: list.songs.filter((id) => !gone.has(id)) });
        }
    });
}

async function listsOf(lists: IDBObjectStore, account = owner): Promise<SongList[]> {
    const found: SongList[] = await read(lists.index("owner").getAll(account));
    return found.sort((a, b) => a.position - b.position);
}

export async function listLists() {
    const db = await open();
    return listsOf(db.transaction("lists").objectStore("lists"));
}

function listName(name: string) {
    name = name.trim();
    if (!name) throw new Error("Enter a name for the list");
    return name.slice(0, 512);
}

export function createList(name: string) {
    return write(async ({ lists }) => {
        const position = Math.max(-1, ...(await listsOf(lists)).map((list) => list.position)) + 1;
        const list: SongList = { owner, id: crypto.randomUUID(), name: listName(name), position, songs: [] };
        lists.add(list);
        return list.id;
    });
}

function editList(id: string, edit: (list: SongList) => void) {
    return write(async ({ lists }) => {
        const list: SongList = await read(lists.get([owner, id]));
        if (!list) throw new Error("List unavailable");
        edit(list);
        lists.put(list);
    });
}

export function renameList(id: string, name: string) {
    return editList(id, (list) => list.name = listName(name));
}

/** A song is in a list at most once. */
export function setInList(id: string, song: string, included: boolean) {
    return editList(id, (list) => {
        if (!included) list.songs = list.songs.filter((entry) => entry !== song);
        else if (!list.songs.includes(song)) list.songs.push(song);
    });
}

/** Put a song in the place of another one of the same list. */
export function moveInList(id: string, song: string, target: string) {
    return editList(id, ({ songs }) => {
        const from = songs.indexOf(song);
        const to = songs.indexOf(target);
        if (from < 0 || to < 0) throw new Error("Song unavailable in this list");
        songs.splice(to, 0, ...songs.splice(from, 1));
    });
}

/** Move a list one place, -1 up and 1 down. */
export function moveList(id: string, offset: number) {
    return write(async ({ lists }) => {
        const all = await listsOf(lists);
        const from = all.findIndex((list) => list.id === id);
        if (from < 0 || !all[from + offset]) return;
        all.splice(from + offset, 0, ...all.splice(from, 1));
        all.forEach((list, position) => lists.put({ ...list, position }));
    });
}

export function deleteList(id: string) {
    return write(({ lists }) => {
        lists.delete([owner, id]);
    });
}

export async function moveGuests(ids: string[]) {
    const account = owner;
    if (account === "guest") throw new Error("Sign in to sync");
    await write(async ({ songs, files, lists }) => {
        for (const id of ids) {
            const key = ["guest", id];
            const song: Song | undefined = await read(songs.get(key));
            if (!song) continue;
            songs.add({ ...song, owner: account });
            files.add(await read(files.get(key)), [account, id]);
            songs.delete(key);
            files.delete(key);
        }
        // The songs take their lists with them. What stays behind keeps its own.
        for (const list of await listsOf(lists, "guest")) {
            const moved = list.songs.filter((id) => ids.includes(id));
            if (!moved.length) continue;
            const existing: SongList | undefined = await read(lists.get([account, list.id]));
            lists.put({ ...list, ...existing, owner: account, songs: [...new Set([...existing?.songs ?? [], ...moved])] });
            if (moved.length === list.songs.length) lists.delete(["guest", list.id]);
            else lists.put({ ...list, songs: list.songs.filter((id) => !ids.includes(id)) });
        }
    });
    edited();
}

// Only commit a download if the local snapshot still matches. A concurrent edit
// stays dirty and is reconciled on the next pass.
export async function applyRemote(remote: Song, expected?: Song, payload?: Files, conflict = false) {
    const key = [remote.owner, remote.id];
    await write(async ({ songs, files }) => {
        const current: Song | undefined = await read(songs.get(key));
        if (current?.revision !== expected?.revision) return;
        if (conflict && current?.data) {
            const copy = { ...current, id: crypto.randomUUID(), revision: crypto.randomUUID(), base: null };
            copy.data = { ...current.data, title: current.data.title.slice(0, 500) + " (conflict)" };
            files.add(await read(files.get(key)), [copy.owner, copy.id]);
            songs.add(copy);
        }
        songs.put({ ...remote, lastAccessAt: current?.lastAccessAt });
        if (!remote.data) files.delete(key);
        else if (payload) files.put(payload, key);
    });
}

export async function acknowledge(sent: Song) {
    await write(async ({ songs }) => {
        const current: Song = await read(songs.get([sent.owner, sent.id]));
        if (current && current.base === sent.base) songs.put({ ...current, base: sent.revision });
    });
}
