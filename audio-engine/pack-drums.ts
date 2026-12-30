/**
 * Makes the small drum kit of the app out of MuldjordKit (CC BY 4.0, Lars Muldjord).
 * deno run -A audio-engine/pack-drums.ts <folder Samples of the kit>
 *
 * Each blow is one stereo mix: its own microphone, the two over the kit and a little
 * of the room. All of them go one after another in `drum-kit.mp3`, and `drum-kit.ts`
 * says where each one is. It needs ffmpeg.
 */
import { Biquad } from "../frontend/src/practice/filters.ts";

const RATE = 44100;
const [samples] = Deno.args;
const target = new URL("../frontend/src/practice/", import.meta.url);

interface Piece {
    folder: string;
    /** Its own microphones, with their level. */
    near: Record<string, number>;
    over: number;
    room: number;
    seconds: number;
    /** Numbers of the takes, from the softest blows to the hardest */
    layers: number[][];
    /** Frequency, width and dB */
    tone?: [number, number, number][];
    low?: number;
    /** Level of its body, with the peaks rounded to fit */
    squash?: number;
}

const tom = (n: number, seconds: number, layers: number[][]): Piece => ({
    folder: `Tom${n}`,
    near: { [`Tom${n}`]: 1 },
    over: 0.5,
    room: 0.25,
    seconds,
    layers,
    tone: [[420, 0.9, -5], [4200, 0.8, 4]],
    low: 50,
});
const cymbal = (folder: string, seconds: number, layers: number[][], near: Record<string, number> = {}): Piece => ({
    folder,
    near,
    over: 1,
    room: 0.2,
    seconds,
    layers,
    low: 220,
    tone: [[700, 0.8, -2]],
});

const pieces: Record<string, Piece> = {
    kick: {
        folder: "KdrumR",
        near: { KdrumR: 1 },
        over: 0.3,
        room: 0.2,
        seconds: 0.5,
        layers: [[4, 6], [10, 12, 14], [22, 24, 26]],
        tone: [[52, 1, 3], [330, 0.8, -4], [4500, 0.5, 11]],
        low: 32,
        squash: 0.2,
    },
    snare: {
        folder: "Snare",
        near: { Snare_top: 1, Snare_bottom: 1.1 },
        over: 1,
        room: 1.6,
        seconds: 0.55,
        layers: [[4, 6, 8], [19, 22, 26], [48, 50, 53]],
        tone: [[210, 1, -4], [480, 1, -3], [5200, 0.4, 7]],
        low: 90,
        squash: 0.24,
    },
    stick: { folder: "SnareRest", near: { Snare_top: 1 }, over: 0.75, room: 0.3, seconds: 0.35, layers: [[3, 5, 7]], low: 150, squash: 0.12 },
    tom1: tom(1, 0.9, [[4], [7, 9]]),
    tom2: tom(2, 1, [[4], [8, 10]]),
    tom3: tom(3, 1.1, [[4], [8, 10]]),
    tom4: tom(4, 1.2, [[5], [9, 11]]),
    closed: cymbal("HihatClosed", 0.28, [[5, 6, 7], [10, 11, 12], [18, 20, 21]], { Hihat: 0.7 }),
    open: cymbal("HihatOpen", 1, [[8, 9], [14, 16, 17]], { Hihat: 0.7 }),
    crash1: cymbal("CrashL", 3.2, [[4], [7, 9]]),
    crash2: cymbal("CrashR", 3, [[4], [8, 10]]),
    ride: cymbal("RideR", 2, [[3, 4], [6, 7, 9]], { RideR: 0.5 }),
    bell: cymbal("RideRBell", 2, [[5, 7]], { RideR: 0.5 }),
    china: cymbal("China", 2.2, [[6, 9]]),
};

async function read(folder: string, take: number, mic: string): Promise<Float32Array> {
    const { stdout, success } = await new Deno.Command("ffmpeg", {
        args: ["-v", "error", "-i", `${samples}/${folder}/${take}-${folder}-${mic}.flac`, "-f", "f32le", "-ac", "1", "-ar", `${RATE}`, "-"],
    }).output();
    if (!success) throw Error(`No ${folder} ${take} ${mic}`);
    return new Float32Array(stdout.buffer);
}

/** Two microphones of the same drum may move against each other, and would take the body off it. */
function agrees(a: Float32Array, b: Float32Array): boolean {
    const [x, y] = [Biquad.lowPass(RATE, 400), Biquad.lowPass(RATE, 400)];
    const [p, q] = [a, b].map((mic, i) => mic.slice(0, RATE / 5).map((s) => (i ? y : x).process(s)));
    let best = 0;
    // The one that is farther hears it later
    for (let late = 0; late < 300; late += 5) {
        let sum = 0;
        for (let i = 0; i + late < Math.min(p.length, q.length); i++) sum += p[i] * q[i + late];
        if (Math.abs(sum) > Math.abs(best)) best = sum;
    }
    return best >= 0;
}

async function mix(piece: Piece, take: number): Promise<[Float32Array, Float32Array]> {
    const length = Math.round(piece.seconds * RATE);
    const sides: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
    const near = await Promise.all(Object.entries(piece.near).map(async ([mic, level]) => ({ level, x: await read(piece.folder, take, mic) })));
    const [overL, overR, roomL, roomR] = await Promise.all(["OHL", "OHR", "AmbL", "AmbR"].map((mic) => read(piece.folder, take, mic)));
    const add = (side: number, x: Float32Array, level: number) => {
        for (let i = 0; i < Math.min(length, x.length); i++) sides[side][i] += level * x[i];
    };
    const main = near[0]?.x ?? overL;
    for (const { x, level } of near) for (const side of [0, 1]) add(side, x, agrees(main, x) ? level : -level);
    const over = near[0] && !agrees(main, overL) ? -piece.over : piece.over;
    add(0, overL, over);
    add(1, overR, over);
    add(0, roomL, piece.room);
    add(1, roomR, piece.room);
    for (const side of sides) {
        const filters = [Biquad.highPass(RATE, piece.low ?? 40), ...(piece.tone ?? []).map(([hz, q, db]) => Biquad.peak(RATE, hz, q, db))];
        const fade = Math.round(0.35 * length);
        for (let i = 0; i < length; i++) {
            side[i] = filters.reduce((x, filter) => filter.process(x), side[i]);
            if (i > length - fade) side[i] *= 0.5 + 0.5 * Math.cos(Math.PI * (i - length + fade) / fade);
        }
    }
    // Every take gives the same energy. How strong it sounds is for who plays it
    let sum = 0, peak = 0;
    for (const side of sides) {
        for (let i = 0; i < length; i++) {
            if (i < 0.12 * RATE) sum += side[i] ** 2;
            peak = Math.max(peak, Math.abs(side[i]));
        }
    }
    const rms = Math.sqrt(sum / (0.24 * RATE));
    // Drums are recorded hot: their peaks are rounded, and the body comes up
    const level = piece.squash ? piece.squash / rms : Math.min(0.09 / rms, 0.89 / peak);
    for (const side of sides) for (let i = 0; i < length; i++) side[i] = piece.squash ? 0.89 * Math.tanh(side[i] * level / 0.89) : side[i] * level;
    return sides;
}

const GAP = Math.round(0.045 * RATE);
/** A click before everything: each browser adds a different silence when it decodes the file */
const MARK = 4410;
const parts: { at: number; sides: [Float32Array, Float32Array] }[] = [];
const table: Record<string, [at: number, length: number][][]> = {};
let at = MARK + 8820;
for (const [name, piece] of Object.entries(pieces)) {
    table[name] = [];
    for (const layer of piece.layers) {
        const mixes = await Promise.all(layer.map((take) => mix(piece, take)));
        table[name].push(mixes.map((sides) => {
            const start = at;
            parts.push({ at, sides });
            at += sides[0].length + GAP;
            return [start - MARK, sides[0].length];
        }));
    }
}
const all = new Float32Array(2 * at);
all[2 * MARK] = all[2 * MARK + 1] = 0.9;
for (const { at, sides } of parts) sides.forEach((side, s) => side.forEach((x, i) => all[2 * (at + i) + s] = x));

const encoder = new Deno.Command("ffmpeg", {
    args: [
        "-v",
        "error",
        "-y",
        "-f",
        "f32le",
        "-ac",
        "2",
        "-ar",
        `${RATE}`,
        "-i",
        "-",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "160k",
        "-metadata",
        "title=Drum kit of MyTabs",
        "-metadata",
        "artist=Lars Muldjord",
        "-metadata",
        "comment=Mixed and shortened from MuldjordKit, https://drumgizmo.org. CC BY 4.0, https://creativecommons.org/licenses/by/4.0/",
        new URL("drum-kit.mp3", target).pathname.replace(/^\/(\w:)/, "$1"),
    ],
    stdin: "piped",
}).spawn();
const writer = encoder.stdin.getWriter();
await writer.write(new Uint8Array(all.buffer));
await writer.close();
if (!(await encoder.status).success) throw Error("ffmpeg failed");
await Deno.writeTextFile(
    new URL("drum-kit.ts", target),
    `/** Written by \`audio-engine/pack-drums.ts\`: where each blow is in \`drum-kit.mp3\`, in samples after its first click. */
export const KIT_RATE = ${RATE};
/** By piece, from the softest layer to the hardest: start and length of each take */
export const KIT_TAKES: Record<string, [at: number, length: number][][]> = ${JSON.stringify(table)};
`,
);
console.log(`${(at / RATE).toFixed(1)} s, ${parts.length} blows`);
