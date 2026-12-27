/**
 * Follows the pitch of a written note in a full mix.
 *
 * The old tracker looked at 12 ms of sound with an autocorrelation, so an organ or a second guitar a third away
 * pulled it, and every frame where nothing was clear dropped the whole note. This one looks at 46 ms with a fine
 * spectrum, adds the harmonics of each possible pitch near the written one, and follows the most likely line
 * through the whole note, where silence is also a possible state. Measured on real songs: from 37 to 94 of the 116
 * bent notes of a solo in a full mix, with a line two or three times calmer.
 */

/** Seconds between two points of a curve */
export const HOP_S = 0.005;
/** How far below and above the written note it looks, in cents */
const BELOW = 400;
const ABOVE = 560;
const STEP = 5;
const STATES = (BELOW + ABOVE) / STEP + 1;
/** The highest harmonic that is looked at, in Hz */
const TOP_HZ = 5000;
/** A pitch that is held for a frame wins over silence by this much */
const SILENCE = 0.4;
/** Moving costs this much each 100 cents, and leaving the line costs this */
const MOVE = 0.6;
const LEAP = 1;
/** Fastest movement between two frames, in cents */
const MAX_STEP = 45;

const cents = (k: number) => -BELOW + k * STEP;

function fft(re: Float32Array, im: Float32Array): void {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            [re[i], re[j]] = [re[j], re[i]];
            [im[i], im[j]] = [im[j], im[i]];
        }
    }
    for (let length = 2; length <= n; length <<= 1) {
        const angle = (-2 * Math.PI) / length;
        const [wr, wi] = [Math.cos(angle), Math.sin(angle)];
        for (let i = 0; i < n; i += length) {
            let [cr, ci] = [1, 0];
            for (let k = 0; k < length / 2; k++) {
                const a = i + k;
                const b = a + length / 2;
                const tr = re[b] * cr - im[b] * ci;
                const ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
            }
        }
    }
}

/**
 * Compressed spectra of an audio, one every 5 ms, made only where they are asked for and kept for the next
 * notes: a bar tried earlier and later needs the same frames again.
 */
export class Spectrogram {
    readonly window: number;
    readonly size: number;
    readonly binHz: number;
    readonly bins: number;
    private rows = new Map<number, Float32Array>();
    private taper: Float32Array;
    private re: Float32Array;
    private im: Float32Array;

    constructor(readonly pcm: Float32Array, readonly sampleRate: number) {
        // 46 ms, and four times as many points for a fine reading of each peak
        this.window = 2 ** Math.round(Math.log2(0.046 * sampleRate));
        this.size = this.window * 4;
        this.binHz = sampleRate / this.size;
        this.bins = Math.ceil(TOP_HZ / this.binHz) + 2;
        this.taper = Float32Array.from({ length: this.window }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / this.window));
        this.re = new Float32Array(this.size);
        this.im = new Float32Array(this.size);
    }

    get frames(): number {
        return Math.floor(this.pcm.length / this.sampleRate / HOP_S);
    }

    row(frame: number): Float32Array {
        let row = this.rows.get(frame);
        if (row) return row;
        const { re, im, window, pcm, taper } = this;
        re.fill(0);
        im.fill(0);
        const center = Math.round(frame * HOP_S * this.sampleRate) - window / 2;
        for (let i = 0; i < window; i++) {
            const k = center + i;
            if (k >= 0 && k < pcm.length) re[i] = pcm[k] * taper[i];
        }
        fft(re, im);
        row = new Float32Array(this.bins);
        // The square root of the magnitude: loud peaks do not hide the weaker harmonics
        for (let b = 0; b < this.bins; b++) row[b] = Math.sqrt(Math.hypot(re[b], im[b]));
        this.rows.set(frame, row);
        return row;
    }
}

/** A note to follow: seconds in the audio, and the written pitch with the tuning of the recording */
export interface Wanted {
    start: number;
    end: number;
    midi: number;
}

export interface Followed {
    /** Where the curve starts, in seconds: 0.12 s before the written start */
    from: number;
    /** Cents over the written note every 5 ms, NaN where nothing sounds */
    cents: Float32Array;
    /** How strong the clearest pitch is at each point, which the drums do not move */
    level: Float32Array;
    /** Share of the written length with a pitch */
    voiced: number;
    /** How clear its harmonics are along the line, about 1 for a usual note of the song */
    salience: number;
}

/** Seconds before the written start where a note is looked for */
export const EARLY_S = 0.12;

interface Grid {
    salience: Float32Array;
    level: Float32Array;
    frames: number;
    first: number;
}

/** How much each possible pitch sounds at each frame, before it is compared with the rest of the song */
function grid(spectrum: Spectrogram, note: Wanted): Grid {
    const first = Math.max(0, Math.round((note.start - EARLY_S) / HOP_S));
    const frames = Math.max(0, Math.min(spectrum.frames - first, Math.round((note.end - first * HOP_S) / HOP_S)));
    const reference = 440 * 2 ** ((note.midi - 69) / 12);
    const low = reference * 2 ** (-BELOW / 1200);
    const high = reference * 2 ** (ABOVE / 1200);
    const harmonics = Math.max(2, Math.min(10, Math.floor(TOP_HZ / high)));
    const { binHz } = spectrum;
    const b0 = Math.max(1, Math.floor((low * 0.5) / binHz));
    const b1 = Math.min(spectrum.bins - 2, Math.ceil((high * (harmonics + 1)) / binHz));
    const salience = new Float32Array(frames * STATES);
    const level = new Float32Array(frames);
    const row = new Float32Array(spectrum.bins);
    const reach = Math.max(3, Math.round(60 / binHz));
    // The frequencies of every state and harmonic, the same in each frame
    const places = new Float32Array(STATES * harmonics);
    const halves = new Float32Array(STATES * 4);
    for (let k = 0; k < STATES; k++) {
        const f = reference * 2 ** (cents(k) / 1200);
        for (let h = 0; h < harmonics; h++) places[k * harmonics + h] = ((h + 1) * f) / binHz;
        for (let h = 0; h < 4; h++) halves[k * 4 + h] = ((h + 1.5) * f) / binHz;
    }
    const at = (x: number) => {
        const j = Math.floor(x);
        const u = x - j;
        return Math.max(row[j] * (1 - u) + row[j + 1] * u, 0.85 * Math.max(row[j], row[j + 1]));
    };
    const weights = Float32Array.from({ length: harmonics }, (_, h) => 1 / Math.sqrt(h + 1));
    const halfWeights = Float32Array.from({ length: 4 }, (_, h) => 1 / Math.sqrt(h + 1.5));
    for (let i = 0; i < frames; i++) {
        const raw = spectrum.row(first + i);
        // Without the slow tilt and the noise of the drums: what is left are the peaks
        let sum = 0;
        let count = 0;
        for (let b = b0; b <= Math.min(b1, b0 + reach); b++) {
            sum += raw[b];
            count++;
        }
        for (let b = b0; b <= b1; b++) {
            const mean = sum / count;
            const add = b + reach + 1;
            const drop = b - reach;
            if (add <= b1) {
                sum += raw[add];
                count++;
            }
            if (drop >= b0) {
                sum -= raw[drop];
                count--;
            }
            row[b] = Math.max(0, raw[b] - mean);
        }
        let strongest = 0;
        for (let k = 0; k < STATES; k++) {
            let s = 0;
            for (let h = 0; h < harmonics; h++) s += at(places[k * harmonics + h]) * weights[h];
            // A pitch whose half steps between harmonics are also full is a lower one, or another sound
            let o = 0;
            for (let h = 0; h < Math.min(4, harmonics); h++) o += at(halves[k * 4 + h]) * halfWeights[h];
            salience[i * STATES + k] = Math.max(0, s - 0.5 * o);
            strongest = Math.max(strongest, salience[i * STATES + k]);
        }
        level[i] = strongest;
    }
    return { salience, level, frames, first };
}

/** The clearest part of a note, to compare notes of one song with each other */
export function loudness(spectrum: Spectrogram, note: Wanted): number {
    const { salience } = grid(spectrum, note);
    if (!salience.length) return 0;
    const sorted = Float32Array.from(salience).sort();
    return sorted[Math.floor(sorted.length * 0.98)];
}

/**
 * @param reference The usual loudness of the notes of this song, from {@link loudness}
 */
export function follow(spectrum: Spectrogram, note: Wanted, reference: number): Followed {
    const { salience, level, frames, first } = grid(spectrum, note);
    const n = frames;
    const scale = reference > 0 ? 1 / reference : 0;
    for (let q = 0; q < salience.length; q++) salience[q] = Math.min(1.5, salience[q] * scale);

    // The most likely line, where silence is the last state
    const silence = STATES;
    const states = STATES + 1;
    let previous = new Float32Array(states);
    let current = new Float32Array(states);
    const back = new Int16Array(n * states);
    const reach = Math.round(MAX_STEP / STEP);
    if (n) {
        previous.set(salience.subarray(0, STATES));
        previous[silence] = SILENCE;
    }
    for (let i = 1; i < n; i++) {
        let best = -1e9;
        let bestAt = 0;
        for (let k = 0; k < STATES; k++) {
            if (previous[k] > best) [best, bestAt] = [previous[k], k];
        }
        for (let k = 0; k < STATES; k++) {
            let value = previous[silence] - 0.2;
            let from = silence;
            if (best - LEAP > value) [value, from] = [best - LEAP, bestAt];
            for (let d = -reach; d <= reach; d++) {
                const j = k + d;
                if (j < 0 || j >= STATES) continue;
                const v = previous[j] - (MOVE * Math.abs(d) * STEP) / 100;
                if (v > value) [value, from] = [v, j];
            }
            current[k] = value + salience[i * STATES + k];
            back[i * states + k] = from;
        }
        let quiet = previous[silence];
        let quietFrom = silence;
        if (best - 0.2 > quiet) [quiet, quietFrom] = [best - 0.2, bestAt];
        current[silence] = quiet + SILENCE;
        back[i * states + silence] = quietFrom;
        [previous, current] = [current, previous];
    }
    const line = new Float32Array(n).fill(NaN);
    let k = 0;
    for (let j = 1; j < states; j++) if (previous[j] > previous[k]) k = j;
    for (let i = n - 1; i >= 0; i--) {
        if (k < STATES) {
            // Between two steps of the grid
            const [l, c, r] = [salience[i * STATES + Math.max(0, k - 1)], salience[i * STATES + k], salience[i * STATES + Math.min(STATES - 1, k + 1)]];
            const d = l - 2 * c + r;
            line[i] = cents(k + (d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / d)) : 0));
        }
        k = back[i * states + k];
    }
    // A median of five takes the single wrong readings away
    const smooth = new Float32Array(n).fill(NaN);
    const near: number[] = [];
    for (let i = 0; i < n; i++) {
        if (Number.isNaN(line[i])) continue;
        near.length = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) if (!Number.isNaN(line[j])) near.push(line[j]);
        near.sort((a, b) => a - b);
        smooth[i] = near[near.length >> 1];
    }
    const written = Math.min(n, Math.round(EARLY_S / HOP_S));
    let voiced = 0;
    let clear = 0;
    for (let i = written; i < n; i++) {
        if (Number.isNaN(line[i])) continue;
        voiced++;
        clear += salience[i * STATES + Math.round((line[i] + BELOW) / STEP)];
    }
    return { from: first * HOP_S, cents: smooth, level, voiced: voiced / Math.max(1, n - written), salience: voiced ? clear / voiced : 0 };
}
