import type { FileEntry } from "@zip.js/zip.js";
import * as z from "zod";
import { checkConfirmedSync, type StoredSync } from "../../../backend/sync-map.ts";
import { maxTabBytes, supportedAudioFormatList, supportedFormatList } from "../../../backend/common.ts";
import { levels } from "./catalog.ts";

export const maxPackageBytes = 500 * 1024 * 1024;
const maxManifestBytes = 1024 * 1024;
const manifestPath = "manifest.json";
const name = z.string().trim().min(1).max(512);
const filename = z.string().min(1).max(512).regex(/^[^/\\\x00-\x1f]+$/);
const bar = z.int().min(0).max(1000000);
const sync = {
    syncMethod: z.enum(["simple", "advanced"]).default("simple"),
    simpleSync: z.number().default(0),
    advancedSync: z.string().default(""),
    route: z.string().max(500000).optional(),
};
function validSync(media: StoredSync) {
    try {
        checkConfirmedSync(media);
        return true;
    } catch {
        return false;
    }
}
const file = z.object({
    key: z.uuid(),
    filename,
    size: z.int().positive().max(maxPackageBytes),
});
const mediaTypes: Record<string, string> = {
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac",
};
export function mediaType(filename: string) {
    return mediaTypes[filename.split(".").pop()!.toLowerCase()];
}

const practice = z.object({
    isLooping: z.boolean().optional(),
    range: z.object({ from: bar, to: bar }).refine((r) => r.from <= r.to).nullable().optional(),
    enableCountIn: z.boolean().optional(),
    countIn: z.object({
        bars: z.int().min(0).max(32),
        lapBars: z.int().min(0).max(32),
        lapMode: z.enum(["same", "none", "custom"]),
        subdivide: z.boolean(),
    }).optional(),
    enableMetronome: z.boolean().optional(),
    speed: z.number().min(20).max(1000).optional(),
    transpose: z.int().min(-12).max(12).optional(),
    masterVolume: z.int().min(0).max(100).optional(),
    trackID: z.int().min(-1).optional(),
    audio: z.string().max(540).optional(),
    mix: z.object({
        metronome: z.number(),
        tracks: z.array(z.object({
            index: z.int(),
            name: z.string(),
            program: z.int(),
            isPercussion: z.boolean(),
            tuning: z.array(z.number()),
            volume: z.number(),
            pan: z.number(),
        })),
    }).optional(),
});

const track = z.object({
    index: z.int().min(0),
    name: z.string().max(512),
    program: z.int(),
    isPercussion: z.boolean(),
    tuning: z.array(z.int().min(0).max(127)).max(16),
    level: z.enum(levels).optional(),
});

export const manifest = z.object({
    version: z.literal(1),
    title: name,
    artist: z.string().trim().max(512),
    arrangement: z.string().trim().max(512).default(""),
    // Made in the app, blank or as a copy, and not imported
    created: z.boolean().default(false),
    // Read from the score. Missing in songs saved before the catalog existed.
    content: z.enum(["tab", "score", "chords"]).optional(),
    tracks: z.array(track).max(64).optional(),
    folder: z.array(name).max(2),
    fav: z.boolean().default(false),
    score: file.refine((f) => f.size <= maxTabBytes && supportedFormatList.includes(f.filename.split(".").pop()!.toLowerCase())),
    media: z.array(file.extend(sync).refine((f) => supportedAudioFormatList.includes(f.filename.split(".").pop()!.toLowerCase()))).max(64),
    youtube: z.array(z.object({ videoID: z.string().regex(/^[\w-]{11}$/), ...sync })).max(64),
    cues: z.array(z.object({ bar, label: name })).max(1000),
    practice,
}).refine((data) => {
    const files = [data.score, ...data.media];
    return [...data.youtube, ...data.media].every(validSync) &&
        new Set(files.map((f) => f.key)).size === files.length &&
        new Set(data.media.map((f) => f.filename)).size === data.media.length &&
        new Set(data.youtube.map((y) => y.videoID)).size === data.youtube.length &&
        files.reduce((total, f) => total + f.size, 0) <= maxPackageBytes;
}, "Invalid sync map, duplicate files or oversized package");

export type Manifest = z.infer<typeof manifest>;
export type ManifestInput = z.input<typeof manifest>;
export type Files = Map<string, Blob>;

export async function pack(data: Manifest, files: Files) {
    const json = new TextEncoder().encode(JSON.stringify(manifest.parse(data)));
    if (json.length > maxManifestBytes) throw new Error("GPC manifest too large");
    const { BlobReader, BlobWriter, ZipWriter } = await import("@zip.js/zip.js");
    const writer = new ZipWriter(new BlobWriter("application/zip"), { level: 0, useWebWorkers: false });
    await writer.add(manifestPath, new BlobReader(new Blob([json])));
    for (const f of [data.score, ...data.media]) {
        const blob = files.get(f.key);
        if (!blob || blob.size !== f.size) throw new Error("Missing or damaged file");
        await writer.add("files/" + f.key, new BlobReader(blob));
    }
    const result = await writer.close();
    if (result.size > maxPackageBytes) throw new Error("GPC exceeds 500 MiB");
    return result;
}

// Enforce the limit on actual output as well as the ZIP directory's declared size.
async function extract(entry: FileEntry, limit: number, type?: string) {
    if (entry.uncompressedSize > limit || entry.encrypted) throw new Error("Invalid GPC entry");
    const chunks: Blob[] = [];
    let size = 0;
    await entry.getData(
        new WritableStream<Uint8Array>({
            write(chunk) {
                size += chunk.byteLength;
                if (size > limit) throw new Error("GPC entry exceeds size limit");
                chunks.push(new Blob([chunk]));
            },
        }),
        { checkSignature: true, useWebWorkers: false },
    );
    if (size !== entry.uncompressedSize) throw new Error("Incomplete GPC entry");
    return new Blob(chunks, { type });
}

export async function unpack(blob: Blob) {
    if (blob.size > maxPackageBytes) throw new Error("GPC exceeds 500 MiB");
    const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
    const reader = new ZipReader(new BlobReader(blob));
    try {
        const entries = new Map<string, FileEntry>();
        for await (const entry of reader.getEntriesGenerator()) {
            if (!("getData" in entry) || entries.has(entry.filename) || entries.size >= 66) throw new Error("Invalid GPC directory");
            entries.set(entry.filename, entry);
        }
        const header = entries.get(manifestPath);
        if (!header) throw new Error("Missing GPC manifest");
        const data = manifest.parse(JSON.parse(await (await extract(header, maxManifestBytes)).text()));
        if (entries.size !== data.media.length + 2) throw new Error("Unexpected GPC entries");
        const files: Files = new Map();
        for (const f of [data.score, ...data.media]) {
            const entry = entries.get("files/" + f.key);
            if (!entry || entry.uncompressedSize !== f.size) throw new Error("Missing or damaged GPC file");
            files.set(f.key, await extract(entry, f.size, mediaType(f.filename)));
        }
        return { data, files };
    } finally {
        await reader.close();
    }
}
