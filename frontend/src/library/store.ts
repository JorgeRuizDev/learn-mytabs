import { type Files, type Manifest, manifest } from "./gpc.ts";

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
}

let owner = "guest";
export function useLibrary(account: string) {
    owner = account;
}

let database: Promise<IDBDatabase>;
function open() {
    return database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("mytabs-library", 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore("songs", { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
            db.createObjectStore("files");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function read<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function write(action: (songs: IDBObjectStore, files: IDBObjectStore) => void) {
    const db = await open();
    return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(["songs", "files"], "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("Could not save library"));
        action(tx.objectStore("songs"), tx.objectStore("files"));
    });
}

export async function list(account = owner): Promise<Song[]> {
    const db = await open();
    return read(db.transaction("songs").objectStore("songs").index("owner").getAll(account));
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

export async function addSong(data: Manifest, files: Files) {
    const id = crypto.randomUUID();
    const song: Song = { owner, id, revision: crypto.randomUUID(), base: null, data: manifest.parse(data), createdAt: new Date().toISOString() };
    await write((songs, blobs) => {
        songs.add(song);
        blobs.add(files, [song.owner, id]);
    });
    changed.dispatchEvent(new Event("edit"));
    return id;
}

export async function editSong(id: string, edit: (data: Manifest, files: Files) => void, changeFiles = false) {
    const key = [owner, id];
    const db = await open();
    const tx = db.transaction(["songs", "files"], "readwrite");
    const songs = tx.objectStore("songs");
    const blobs = tx.objectStore("files");
    const complete = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
    });
    try {
        const song: Song = await read(songs.get(key));
        if (!song?.data) throw new Error("Song unavailable");
        const files = changeFiles ? await read(blobs.get(key)) : new Map();
        edit(song.data, files);
        song.data = manifest.parse(song.data);
        song.revision = crypto.randomUUID();
        songs.put(song);
        if (changeFiles) blobs.put(files, key);
        await complete;
    } catch (error) {
        if (!tx.error) tx.abort();
        await complete.catch(() => {});
        throw error;
    }
    changed.dispatchEvent(new Event("edit"));
}

export async function recordAccess(id: string) {
    const key = [owner, id];
    await write(songs => {
        const request = songs.get(key);
        request.onsuccess = () => {
            if (request.result?.data) songs.put({ ...request.result, lastAccessAt: new Date().toISOString() });
        };
    });
}

export async function deleteSong(id: string) {
    const key = [owner, id];
    await write((songs, files) => {
        const request = songs.get(key);
        request.onsuccess = () => {
            if (!request.result) return;
            if (key[0] === "guest") songs.delete(key);
            else songs.put({ ...request.result, revision: crypto.randomUUID(), data: null });
            files.delete(key);
        };
    });
    changed.dispatchEvent(new Event("edit"));
}

export async function moveGuests(ids: string[]) {
    const account = owner;
    if (account === "guest") throw new Error("Sign in to sync");
    await write((songs, files) => {
        const request = songs.index("owner").getAll("guest");
        request.onsuccess = () => {
            for (const song of request.result) {
                if (!ids.includes(song.id)) continue;
                const key = ["guest", song.id];
                const payload = files.get(key);
                payload.onsuccess = () => {
                    songs.add({ ...song, owner: account });
                    files.add(payload.result, [account, song.id]);
                    songs.delete(key);
                    files.delete(key);
                };
            }
        };
    });
    changed.dispatchEvent(new Event("edit"));
}

// Only commit a download if the local snapshot still matches. A concurrent edit
// stays dirty and is reconciled on the next pass.
export async function applyRemote(remote: Song, expected?: Song, payload?: Files, conflict = false) {
    const key = [remote.owner, remote.id];
    await write((songs, files) => {
        const request = songs.get(key);
        request.onsuccess = () => {
            const current: Song | undefined = request.result;
            if (current?.revision !== expected?.revision) return;
            if (conflict && current?.data) {
                const copy = { ...current, id: crypto.randomUUID(), revision: crypto.randomUUID(), base: null };
                copy.data = { ...current.data, title: current.data.title.slice(0, 500) + " (conflict)" };
                const local = files.get(key);
                local.onsuccess = () => files.add(local.result, [copy.owner, copy.id]);
                songs.add(copy);
            }
            songs.put({ ...remote, lastAccessAt: current?.lastAccessAt });
            if (!remote.data) files.delete(key);
            else if (payload) files.put(payload, key);
        };
    });
}

export async function acknowledge(sent: Song) {
    await write(songs => {
        const request = songs.get([sent.owner, sent.id]);
        request.onsuccess = () => {
            const current: Song = request.result;
            if (current && current.base === sent.base) songs.put({ ...current, base: sent.revision });
        };
    });
}
