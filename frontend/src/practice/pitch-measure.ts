/**
 * Measures how written notes were played: bends, releases, vibrato and tremolo, and what differs from the tab.
 *
 * The same reports as the analyzer in pitch-analyzer/src/lib.rs, whose rules it keeps, over the line of
 * pitch-track.ts. A note is trusted when most of it has a clear pitch, and no longer when its line is not smooth:
 * a gap where the guitar is covered for a moment does not throw the whole note away.
 */
import type { Flag, Note, Report } from "../../../pitch-analyzer/pitch.ts";
import { EARLY_S, follow, type Followed, HOP_S, loudness, Spectrogram, type Wanted } from "./pitch-track.ts";

const LONGEST = 30;
const MIN_BEND = 40;
const TOLERANCE = 60;
const JUMP = 70;
/** Points at each side that tell a change of note */
const CHANGE = 6;
/** Missing points a line can cross and still be the same note */
const GAP = 8;
/** A note is trusted with a pitch in this share of it, and harmonics this clear */
const MIN_VOICED = 0.6;
const MIN_SALIENCE = 0.85;
/** Fewer plain notes cannot tell the tuning */
const MIN_TUNING_NOTES = 5;

const finite = (v: number) => !Number.isNaN(v);

function median(values: number[]): number {
    if (!values.length) return NaN;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
}

/** Median of the first voiced points */
function settle(values: Iterable<number>): number {
    const found: number[] = [];
    for (const v of values) {
        if (finite(v)) found.push(v);
        if (found.length === 8) break;
    }
    return median(found);
}

function isJump(curve: Float32Array, i: number): boolean {
    const before = settle(curve.slice(Math.max(0, i - 4), i));
    const after = settle(curve.slice(i, Math.min(curve.length, i + 4)));
    return Math.abs(curve[i] - curve[i - 1]) > JUMP && Math.abs(after - before) > JUMP;
}

/** Short pieces apart from the rest: an echo, or another instrument louder for a moment */
function dropStrays(curve: Float32Array): void {
    const shortest = Math.max(6, Math.min(20, Math.floor(curve.length / 8)));
    let [from, points, last] = [0, 0, NaN];
    for (let i = 0; i <= curve.length; i++) {
        const v = i < curve.length ? curve[i] : Infinity;
        if (!finite(v)) continue;
        if (Math.abs(v - last) > JUMP) {
            if (points < shortest) curve.fill(NaN, from, i);
            [from, points] = [i, 0];
        }
        points++;
        last = v;
    }
}

interface Limits {
    minSwing: number;
    maxSwing: number;
    minHalf: number;
    maxHalf: number;
    minCycle: number;
}

/** A regular up and down: a vibrato in pitch, or a tremolo in level */
class Wobble {
    private constructor(private turns: [number, number][]) {}

    static find(curve: Float32Array, limits: Limits): Wobble | null {
        const turns = turningPoints(curve, limits.minSwing);
        let [best, length] = [0, 0];
        for (let a = 0; a < turns.length; a++) {
            let mean = 0;
            let b = a;
            while (b + 1 < turns.length) {
                const swing = Math.abs(turns[b + 1][1] - turns[b][1]);
                const half = turns[b + 1][0] - turns[b][0];
                const isOdd = b > a && !(swing >= 0.45 * mean && swing <= 2.2 * mean);
                const isFast = b > a && turns[b + 1][0] - turns[b - 1][0] < limits.minCycle;
                if (isOdd || isFast || swing > limits.maxSwing || half < limits.minHalf || half > limits.maxHalf) break;
                mean = b === a ? swing : 0.5 * (mean + swing);
                b++;
            }
            if (b - a + 1 > length) [best, length] = [a, b - a + 1];
        }
        // A cycle and a half. Less could be a bend and its release.
        return length < 4 ? null : new Wobble(turns.slice(best, best + length));
    }

    get first(): number {
        return this.turns[0][0];
    }

    get cycle(): number {
        return (2 * (this.turns.at(-1)![0] - this.first)) / (this.turns.length - 1);
    }

    get amplitude(): number {
        let sum = 0;
        for (let i = 1; i < this.turns.length; i++) sum += Math.abs(this.turns[i][1] - this.turns[i - 1][1]);
        return (0.5 * sum) / (this.turns.length - 1);
    }

    get rising(): number {
        let [up, all] = [0, 0];
        const whole = Math.floor((this.turns.length - 1) / 2) * 2 + 1;
        for (let i = 1; i < whole; i++) {
            const length = this.turns[i][0] - this.turns[i - 1][0];
            all += length;
            if (this.turns[i][1] > this.turns[i - 1][1]) up += length;
        }
        return up / Math.max(1, all);
    }

    /** Leaves the slower movement the wobble rides on */
    removeFrom(curve: Float32Array): void {
        const { turns } = this;
        const mid = (k: number) => 0.5 * (turns[k][1] + turns[k + 1][1]);
        const last = turns.length - 2;
        for (let k = 0; k <= last; k++) {
            const [a, b] = [turns[k][0], turns[k + 1][0]];
            for (let i = a; i <= b; i++) {
                const t = (i - a) / Math.max(1, b - a) - 0.5;
                const other = t < 0 ? Math.max(0, k - 1) : Math.min(k + 1, last);
                curve[i] = mid(k) + (mid(other) - mid(k)) * Math.abs(t);
            }
        }
        const reach = 1.3 * this.amplitude;
        const near = (v: number, m: number) => !finite(v) || Math.abs(v - m) <= reach;
        const [head, tail] = [mid(0), mid(last)];
        for (let i = turns[0][0] - 1; i >= 0 && near(curve[i], head); i--) curve[i] = head;
        for (let i = turns[last + 1][0] + 1; i < curve.length && near(curve[i], tail); i++) curve[i] = tail;
    }
}

function turningPoints(curve: Float32Array, minSwing: number): [number, number][] {
    const out: [number, number][] = [];
    let direction = 0;
    let hi: [number, number] = [0, -Infinity];
    let lo: [number, number] = [0, Infinity];
    for (let i = 0; i < curve.length; i++) {
        const v = curve[i];
        if (!finite(v)) continue;
        if (v > hi[1]) hi = [i, v];
        if (v < lo[1]) lo = [i, v];
        let turn: [[number, number], number] | null = null;
        if (direction >= 0 && hi[1] - v >= minSwing) {
            turn = [hi, -1];
            lo = [i, v];
        } else if (direction <= 0 && v - lo[1] >= minSwing) {
            turn = [lo, 1];
            hi = [i, v];
        }
        if (turn) {
            if (direction !== 0 && out.length < 256) out.push(turn[0]);
            direction = turn[1];
        }
    }
    return out;
}

const EMPTY = (): Report => ({
    flags: ["unreliable"],
    confidence: 0,
    start: NaN,
    end: NaN,
    startCents: NaN,
    peakCents: NaN,
    endCents: NaN,
    bendFrom: NaN,
    bendTo: NaN,
    releaseFrom: NaN,
    releaseTo: NaN,
    vibratoStart: NaN,
    vibratoHz: NaN,
    vibratoCents: NaN,
    tremoloHz: NaN,
    tremoloDb: NaN,
    tremoloRise: NaN,
    curve: new Float32Array(0),
});

function measure(note: Note, followed: Followed, audioEnd: number): Report {
    const out = EMPTY();
    const duration = note.end - note.start;
    const t0 = followed.from;
    if (!(duration > 0 && duration <= LONGEST && note.end <= audioEnd + EARLY_S && t0 < audioEnd)) return out;
    const { cents, level } = followed;
    const n = cents.length;
    if (n < 12) return out;
    const index = (t: number) => Math.min(n, Math.round((t - t0) / HOP_S));

    // Where it really starts and ends: where the pitch changes, or a note is picked
    const slack = Math.min(EARLY_S, duration / 2.5);
    const loudest = level.reduce((m, v) => Math.max(m, v), 1e-9);
    const around = (i: number, from: number, to: number) => settle(Array.from({ length: Math.max(0, to - from) }, (_, k) => cents[from + k]));
    const change = (i: number, picks: boolean) => {
        const before = around(i, Math.max(0, i - CHANGE), i);
        const after = around(i, i, Math.min(n, i + CHANGE));
        const step = finite(before) && finite(after) ? Math.abs(after - before) : !finite(before) && finite(after) ? 60 : 0;
        const rise = (level[Math.min(n - 1, i + CHANGE)] - level[Math.max(0, i - CHANGE)]) / loudest;
        return Math.min(1, step / 100) + (picks ? 4 * Math.max(0, rise) : 0);
    };
    const best = (from: number, to: number, picks: boolean) => {
        let [at, score] = [-1, 0.5];
        for (let i = Math.max(1, from); i < Math.min(n - 1, to); i++) {
            const value = change(i, picks);
            if (value > score) [at, score] = [i, value];
        }
        return at;
    };
    // Pieces of one line: a bend or a vibrato moves smoothly, another note jumps or comes after a silence
    // A fast bend can look like a jump: one inside the written bend is still the same note
    const bend = note.bend ?? [0, 0, 0];
    const inside = (v: number) => v >= Math.min(...bend) - TOLERANCE && v <= Math.max(...bend) + TOLERANCE;
    const runs: [number, number][] = [];
    let [begin, last] = [-1, -1];
    for (let i = 0; i < n; i++) {
        if (!finite(cents[i])) continue;
        const jumps = Math.abs(cents[i] - cents[last]) > JUMP && !(i > index(note.start) && inside(cents[i]) && inside(cents[last]));
        if (begin < 0 || i - last > GAP || jumps) {
            if (begin >= 0) runs.push([begin, last + 1]);
            begin = i;
        }
        last = i;
    }
    if (begin >= 0) runs.push([begin, last + 1]);
    const written: [number, number] = [index(note.start), n];
    const overlap = ([a, b]: [number, number]) => Math.max(0, Math.min(b, written[1]) - Math.max(a, written[0]));
    const nothing: [number, number] = [0, 0];
    const run = runs.reduce((x, y) => (overlap(y) > overlap(x) ? y : x), nothing);
    let [from, to] = run === nothing ? written : run;
    const [early, late] = [index(note.start - slack), index(note.start + slack)];
    let hasAttack = run !== nothing && from >= early && from <= late;
    if (from < index(note.start) - CHANGE) {
        // The same pitch was already sounding: the note starts where it is picked
        const pick = best(Math.max(from, early), late, true);
        if (pick >= 0) [from, hasAttack] = [pick, true];
    }
    // Other pitches in a good part of the written length: it is not one note
    const others = runs.filter((r) => r !== run && r[1] - r[0] >= 12).reduce((sum, r) => sum + overlap(r), 0);
    const isMixed = others > 0.25 * (written[1] - written[0]);
    const length = to - from;
    out.start = t0 + from * HOP_S;
    out.end = t0 + to * HOP_S;
    const curve = cents.slice(from, to);
    out.curve = curve;
    if (length < 12) return out;
    dropStrays(curve);

    const flags = new Set<Flag>();
    if (!hasAttack) flags.add("noAttack");
    if (isMixed) flags.add("jumps");
    const voiced = curve.filter(finite).length / length;
    out.confidence = Math.min(1, voiced * Math.min(1, followed.salience)) ** 0.5;
    if (followed.voiced < MIN_VOICED || followed.salience < MIN_SALIENCE || voiced < MIN_VOICED) {
        out.flags = [...flags, "unreliable"];
        return out;
    }
    const time = (i: number) => out.start + i * HOP_S;
    const trend = curve.slice();

    const vibrato = Wobble.find(trend, { minSwing: 8, maxSwing: 250, minHalf: 7, maxHalf: 34, minCycle: 18 });
    if (vibrato) {
        vibrato.removeFrom(trend);
        out.vibratoStart = time(vibrato.first);
        out.vibratoHz = 1 / (vibrato.cycle * HOP_S);
        out.vibratoCents = vibrato.amplitude;
    }

    // The attack itself is out of tune
    const start = settle(trend.slice(2));
    const end = settle([...trend].reverse());
    let peak = 0;
    for (let i = 1; i < length; i++) if (!finite(trend[peak]) || Math.abs(trend[i]) > Math.abs(trend[peak])) peak = i;
    const top = settle(trend.slice(Math.max(0, Math.min(peak - 4, length - 9)), Math.max(0, Math.min(peak - 4, length - 9)) + 9));
    const bends = Math.abs(top - start) >= MIN_BEND;
    const releases = Math.abs(top - end) >= MIN_BEND;
    [out.startCents, out.peakCents, out.endCents] = [start, top, end];
    const progress = (i: number, base: number) => (trend[i] - base) / (top - base);
    if (bends) {
        let hi = peak;
        for (let i = 0; i < length; i++) {
            if (progress(i, start) >= 0.9) {
                hi = i;
                break;
            }
        }
        let lo = 0;
        for (let i = hi - 1; i >= 0; i--) {
            if (progress(i, start) <= 0.1) {
                lo = i;
                break;
            }
        }
        [out.bendFrom, out.bendTo] = [time(lo), time(hi)];
    }
    if (releases) {
        let hi = peak;
        for (let i = length - 1; i >= 0; i--) {
            if (progress(i, end) >= 0.9) {
                hi = i;
                break;
            }
        }
        let lo = length - 1;
        for (let i = hi; i < length; i++) {
            if (progress(i, end) <= 0.1) {
                lo = i;
                break;
            }
        }
        [out.releaseFrom, out.releaseTo] = [time(hi), time(lo)];
    }

    const decibels = level.slice(from, to).map((v) => 20 * Math.log10(Math.max(v, 1e-9)));
    const tremolo = Wobble.find(decibels, { minSwing: 2, maxSwing: 40, minHalf: 2, maxHalf: 40, minCycle: 9 });
    if (tremolo) {
        out.tremoloHz = 1 / (tremolo.cycle * HOP_S);
        out.tremoloDb = tremolo.amplitude;
        out.tremoloRise = tremolo.rising;
    }

    // What differs from the tab
    const [bendStart, bendPeak, bendEnd] = note.bend ?? [0, 0, 0];
    const isWritten = bendStart !== 0 || bendPeak !== 0 || bendEnd !== 0;
    const differs = (x: number, y: number) => Math.abs(x - y) > TOLERANCE;
    if (bends || releases) {
        if (!isWritten) flags.add("bendUnwritten");
        else {
            if (differs(top, bendPeak)) flags.add("bendHeight");
            if (differs(start, bendStart) || differs(end, bendEnd)) flags.add("bendShape");
        }
    } else if (isWritten && !differs(top, bendPeak)) {
        if (differs(start, bendStart) || differs(end, bendEnd)) flags.add("bendShape");
    } else {
        if (isWritten) flags.add("bendMissing");
        if (Math.abs(top) > TOLERANCE) flags.add("otherPitch");
    }
    if (note.vibrato && !vibrato) flags.add("vibratoMissing");
    if (!note.vibrato && vibrato) flags.add("vibratoUnwritten");
    if (note.tremolo && !finite(out.tremoloHz)) flags.add("tremoloMissing");
    out.flags = [...flags];
    return out;
}

const wanted = (note: Note, tuning: number): Wanted => ({ start: note.start, end: note.end, midi: note.midi + tuning / 100 });

/** What one audio needs between calls: its spectra, and how loud its notes usually are */
export class Measurer {
    private spectrum: Spectrogram;
    private reference: number | null = null;

    constructor(pcm: Float32Array, sampleRate: number) {
        this.spectrum = new Spectrogram(pcm, sampleRate);
    }

    private get duration(): number {
        return this.spectrum.pcm.length / this.spectrum.sampleRate;
    }

    /** The usual loudness is taken from the first notes asked for, so that later tries are compared the same way */
    private referenceOf(notes: Note[], tuning: number): number {
        this.reference ??= median(notes.map((note) => loudness(this.spectrum, wanted(note, tuning))).filter((v) => v > 0)) || 1e-9;
        return this.reference;
    }

    /** @param tuning Cents over the tab, NaN to find it from the plain notes */
    analyze(notes: Note[], tuning = NaN): { tuning: number; notes: Report[] } {
        const at = Number.isNaN(tuning) ? this.findTuning(notes) : tuning;
        const reference = this.referenceOf(notes, at);
        return { tuning: at, notes: notes.map((note) => measure(note, follow(this.spectrum, wanted(note, at), reference), this.duration)) };
    }

    /** Median pitch of the plain notes, which ignores the few written wrong */
    private findTuning(notes: Note[]): number {
        const plain = notes.filter((note) => !note.vibrato && !note.tremolo && !note.bend?.some(Boolean) && note.end - note.start >= 0.15).slice(0, 48);
        const reference = this.referenceOf(notes, 0);
        const found = plain.flatMap((note) => {
            const report = measure(note, follow(this.spectrum, wanted(note, 0), reference), this.duration);
            return report.flags.some((flag) => flag === "unreliable" || flag === "jumps" || flag === "bendUnwritten") ? [] : [report.startCents];
        });
        // The loudness was taken in the tuning of the tab: it is taken again in the one found
        this.reference = null;
        return found.length < MIN_TUNING_NOTES ? 0 : median(found);
    }
}
