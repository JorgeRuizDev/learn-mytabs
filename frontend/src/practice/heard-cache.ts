/**
 * What was heard of a video, kept in this browser so that it does not have to be played again: to listen to
 * more, to measure other bars, or to measure again after a change in the tab.
 *
 * Pieces are kept as they were captured, in 16 bits. A minute in stereo takes about 10 MB.
 */
import type { StereoPiece } from "./listener.ts";

const CACHE = "mytabs-heard";
const PREFIX = "/heard/";
/** The cache needs whole addresses */
const ORIGIN = typeof location === "undefined" ? "http://heard.local" : location.origin;

/** Where a piece is, from its address */
interface Stored {
    url: string;
    source: string;
    rate: number;
    time: number;
    seconds: number;
}

const urlOf = (source: string, rate: number, time: number, seconds: number, channels: number) =>
    `${ORIGIN}${PREFIX}${encodeURIComponent(source)}/${rate}/${Math.round(time * 1000)}-${Math.round(seconds * 1000)}-${channels}`;

function read(url: string): Stored | null {
    const match = new URL(url, ORIGIN).pathname.match(/^\/heard\/([^/]+)\/(\d+)\/(\d+)-(\d+)-\d$/);
    return match ? { url, source: decodeURIComponent(match[1]), rate: Number(match[2]), time: Number(match[3]) / 1000, seconds: Number(match[4]) / 1000 } : null;
}

const isAvailable = () => typeof caches !== "undefined";

function toBytes(channels: Float32Array[]): ArrayBuffer {
    const out = new Int16Array(channels.length * channels[0].length);
    channels.forEach((data, c) => data.forEach((x, i) => out[c * data.length + i] = Math.round(Math.max(-1, Math.min(1, x)) * 32767)));
    return out.buffer;
}

function fromBytes(buffer: ArrayBuffer, count: number): Float32Array[] {
    const all = new Int16Array(buffer);
    const length = all.length / count;
    return Array.from({ length: count }, (_, c) => Float32Array.from(all.subarray(c * length, (c + 1) * length), (x) => x / 32767));
}

/** The same as the listener gives: the mix, and both sides when they differ */
function pieceOf(time: number, channels: Float32Array[]): StereoPiece {
    const [left, right] = channels;
    return right ? { time, pcm: left.map((x, i) => (x + right[i]) / 2), sides: channels } : { time, pcm: left, sides: [] };
}

/** The pieces of one recording */
export class HeardStore {
    private constructor(private source: string, private rate: number, private stored: Stored[]) {}

    static async open(source: string, rate: number): Promise<HeardStore> {
        if (!isAvailable()) return new HeardStore(source, rate, []);
        const keys = await (await caches.open(CACHE)).keys();
        return new HeardStore(source, rate, keys.flatMap(({ url }) => read(url) ?? []).filter((item) => item.source === source && item.rate === rate));
    }

    /** Seconds of the recording that are kept */
    get ranges(): { from: number; to: number }[] {
        return this.stored.map(({ time, seconds }) => ({ from: time, to: time + seconds })).sort((a, b) => a.from - b.from);
    }

    has(from: number, seconds: number): boolean {
        return !!this.find(from, seconds);
    }

    private find(from: number, seconds: number): Stored | undefined {
        return this.stored.find(({ time, seconds: length }) => time <= from + 1e-3 && time + length >= from + seconds - 1e-3);
    }

    /** Null when that part was not heard yet */
    async get(from: number, seconds: number): Promise<StereoPiece | null> {
        const stored = this.find(from, seconds);
        if (!stored) return null;
        const response = await (await caches.open(CACHE)).match(stored.url);
        if (!response) {
            this.stored = this.stored.filter((item) => item !== stored);
            return null;
        }
        const count = Number(stored.url.at(-1));
        const first = Math.round((from - stored.time) * this.rate);
        const channels = fromBytes(await response.arrayBuffer(), count).map((data) => data.slice(first, first + Math.round(seconds * this.rate)));
        return pieceOf(from, channels);
    }

    /** It is not an error if the browser has no room: it is only heard again next time. */
    async put({ time, pcm, sides }: StereoPiece): Promise<void> {
        if (!isAvailable() || !pcm.length) return;
        const channels = sides.length ? sides : [pcm];
        const seconds = pcm.length / this.rate;
        const url = urlOf(this.source, this.rate, time, seconds, channels.length);
        try {
            await (await caches.open(CACHE)).put(url, new Response(toBytes(channels), { headers: { "Content-Type": "application/octet-stream" } }));
            this.stored.push(read(url)!);
        } catch (error) {
            console.warn("What was heard is not kept", error);
        }
    }
}

export async function heardBytes(): Promise<number> {
    if (!isAvailable() || !await caches.has(CACHE)) return 0;
    // The address says the size, and the pieces do not have to be read
    return (await (await caches.open(CACHE)).keys()).reduce((sum, { url }) => {
        const stored = read(url);
        return sum + (stored ? Math.round(stored.seconds * stored.rate) * Number(url.at(-1)) * 2 : 0);
    }, 0);
}

export async function clearHeard(): Promise<void> {
    if (isAvailable()) await caches.delete(CACHE);
}
