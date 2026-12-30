/// <reference lib="dom" />
/**
 * Drafts of the score editor in this browser (R36). A draft belongs to the score file it
 * started from, its base. Another base never overwrites it: each one keeps its own draft.
 */

export interface Draft {
    /** `${song}:${base}` */
    key: string;
    song: string;
    /** Key of the score file the draft was started from */
    base: string;
    /** Name of that file, to tell it apart */
    baseFilename: string;
    /** The score as alphaTab JSON, compressed */
    score: Blob;
    /** Where the cursor was */
    place: unknown;
    savedAt: string;
}

const DB = "mytabs-score-drafts";
const STORE = "drafts";

/** Lets the tests make saving fail on purpose (CA-R36) */
export const failures = { next: 0 };

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB, 1);
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore(STORE, { keyPath: "key" });
            store.createIndex("song", "song");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const request = action(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(request.result);
            tx.onerror = () => reject(tx.error ?? request.error);
            tx.onabort = () => reject(tx.error ?? new Error("The draft could not be saved"));
        });
    } finally {
        db.close();
    }
}

export const draftKey = (song: string, base: string) => `${song}:${base}`;

export async function packJson(json: string): Promise<Blob> {
    return await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

export async function unpackJson(blob: Blob): Promise<string> {
    return await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** Resolves only once the browser has written it */
export async function saveDraft(draft: Omit<Draft, "key" | "savedAt">): Promise<Draft> {
    if (failures.next > 0) {
        failures.next--;
        throw new Error("The browser did not save the draft");
    }
    const saved: Draft = { ...draft, key: draftKey(draft.song, draft.base), savedAt: new Date().toISOString() };
    await run("readwrite", (store) => store.put(saved));
    return saved;
}

export async function listDrafts(song: string): Promise<Draft[]> {
    const drafts = await run<Draft[]>("readonly", (store) => store.index("song").getAll(song));
    return drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function deleteDraft(key: string): Promise<void> {
    await run("readwrite", (store) => store.delete(key));
}
