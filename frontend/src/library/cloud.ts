import type { SupabaseClient } from "@supabase/supabase-js";
import { reactive } from "vue";
import { checkTabFile } from "../../../backend/common.ts";
import { type Files, manifest, mediaType } from "./gpc.ts";
import { acknowledge, applyRemote, changed, list, loadSong, moveGuests, serverMode, type Song, useLibrary } from "./store.ts";

const url = window.supabase?.url ?? import.meta.env.VITE_SUPABASE_URL;
const key = window.supabase?.publishableKey ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
let client: SupabaseClient | null = null;
export const cloud = reactive({ enabled: false, email: "", connected: false, guests: [] as Song[], syncing: false, error: "" });
let account = "";
let timer: ReturnType<typeof setTimeout>;
let pending = false;

export async function connect() {
    if (serverMode || !url || !key) return;
    const { createClient } = await import("@supabase/supabase-js");
    client = createClient(url, key, { auth: { flowType: "pkce" } });
    cloud.enabled = true;
    // A stalled OAuth callback or token refresh must leave the guest library usable.
    let timeout: ReturnType<typeof setTimeout>;
    const result = await Promise.race([
        client.auth.getSession(),
        new Promise<null>(resolve => timeout = setTimeout(() => resolve(null), 1500)),
    ]).finally(() => clearTimeout(timeout));
    if (!result) {
        cloud.error = "Sign-in timed out. Reload to retry.";
        return;
    }
    const { data, error } = result;
    if (error) cloud.error = error.message;
    if (data.session) {
        account = data.session.user.id;
        useLibrary(account);
        cloud.connected = true;
        cloud.email = data.session.user.email ?? "";
        cloud.guests = await list("guest");
        changed.addEventListener("edit", schedule);
        window.addEventListener("online", schedule);
        window.addEventListener("focus", schedule);
        void sync();
    }
    client.auth.onAuthStateChange((_event, session) => {
        if ((session?.user.id ?? "") !== account) location.assign("/");
    });
}

export async function signIn(provider: "google" | "azure") {
    const { error } = await client!.auth.signInWithOAuth({
        provider,
        options: { redirectTo: location.origin + "/", scopes: provider === "azure" ? "email" : undefined },
    });
    if (error) cloud.error = error.message;
}

export async function signOut() {
    const { error } = await client!.auth.signOut({ scope: "local" });
    if (error) cloud.error = error.message;
}

export async function importGuests(ids: string[]) {
    await moveGuests(ids);
    cloud.guests = await list("guest");
    changed.dispatchEvent(new Event("refresh"));
    schedule();
}

function schedule() {
    clearTimeout(timer);
    timer = setTimeout(sync, 1200);
}

function entries(song?: Song) {
    return song?.data ? [song.data.score, ...song.data.media] : [];
}

function path(song: Song, key: string) {
    return [song.owner, song.id, key].join("/");
}

async function download(remote: Song, local?: Song) {
    if (!remote.data) return;
    const cached = local?.data ? (await loadSong(remote.id)).files : new Map<string, Blob>();
    const files: Files = new Map();
    for (const f of entries(remote)) {
        let blob = cached.get(f.key);
        if (!blob) {
            const { data, error } = await client!.storage.from("song-files").download(path(remote, f.key));
            if (error) throw error;
            blob = data.slice(0, data.size, mediaType(f.filename));
        }
        if (blob.size !== f.size) throw new Error("Incomplete song download");
        files.set(f.key, blob);
    }
    const score = remote.data.score;
    checkTabFile(new Uint8Array(await files.get(score.key)!.arrayBuffer()), score.filename.split(".").pop()!.toLowerCase());
    return files;
}

async function upload(song: Song, remote?: Song) {
    const storage = client!.storage.from("song-files");
    const oldKeys = new Set(entries(remote).map(f => f.key));
    const newKeys = new Set(entries(song).map(f => f.key));
    const added = entries(song).filter(f => !oldKeys.has(f.key));
    if (added.length) {
        const snapshot = await loadSong(song.id);
        if (snapshot.song.revision !== song.revision) return;
        for (const f of added) {
            const { error } = await storage.upload(path(song, f.key), snapshot.files.get(f.key)!, { contentType: "application/octet-stream" });
            // A previous attempt may already have uploaded this immutable file.
            if (error && !("statusCode" in error && String(error.statusCode) === "409")) throw error;
        }
    }
    const row = { owner: account, id: song.id, revision: song.revision, created_at: song.createdAt, manifest: song.data };
    const table = client!.from("songs");
    const result = remote
        ? await table.update(row).eq("owner", account).eq("id", song.id).eq("revision", remote.revision).select("id")
        : await table.insert(row).select("id");
    if (result.error?.code === "23505") return schedule();
    if (result.error) throw result.error;
    if (!result.data.length) return schedule();
    await acknowledge(song);
    const obsolete = entries(remote).filter(f => !newKeys.has(f.key)).map(f => path(song, f.key));
    if (obsolete.length) {
        const { error } = await storage.remove(obsolete);
        if (error) throw error;
    }
}

export async function sync() {
    if (!account) return;
    if (cloud.syncing) {
        pending = true;
        return;
    }
    cloud.syncing = true;
    cloud.error = "";
    try {
        const local = new Map((await list()).map(song => [song.id, song]));
        let last = "";
        while (true) {
            let query = client!.from("songs").select("id, revision, created_at, manifest").eq("owner", account).order("id").limit(100);
            if (last) query = query.gt("id", last);
            const { data, error } = await query;
            if (error) throw error;
            for (const row of data) {
                last = row.id;
                const song = local.get(row.id);
                local.delete(row.id);
                const remote: Song = {
                    owner: account, id: row.id, revision: row.revision, base: row.revision,
                    createdAt: row.created_at, data: row.manifest === null ? null : manifest.parse(row.manifest),
                };
                if (song?.revision === remote.revision) {
                    if (song.base !== song.revision) await acknowledge(song);
                } else if (song?.base === remote.revision) {
                    await upload(song, remote);
                } else {
                    const conflict = !!song && song.base !== song.revision;
                    await applyRemote(remote, song, await download(remote, song), conflict);
                    if (conflict) schedule();
                }
            }
            if (data.length < 100) break;
        }
        for (const song of local.values()) await upload(song);
    } catch (error) {
        cloud.error = error && typeof error === "object" && "message" in error ? String(error.message) : String(error);
    } finally {
        cloud.syncing = false;
        changed.dispatchEvent(new Event("refresh"));
        if (pending) {
            pending = false;
            schedule();
        }
    }
}
