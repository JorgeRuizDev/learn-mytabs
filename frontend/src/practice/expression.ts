/**
 * Bends, vibrato and tremolo as they were played in a recording: what to listen to, what is kept in the GPC
 * project, and how to say it.
 */
import { hop, type Note, type Report } from "../../../pitch-analyzer/pitch.ts";
import type { BarMap, BarRange } from "./bar-map.ts";
import { hasTechnique, type LinePoint, type WrittenNote } from "./score-notes.ts";

/** Milliseconds between two points of a kept curve. Enough for a fast vibrato. */
export const CURVE_MS = 20;
/** Of a long note, 30 s */
export const MAX_CURVE = 1500;
export const MAX_MEASURED = 5000;
/** All the curves of a project together, so that it fits in the manifest */
export const MAX_POINTS = 60_000;
/** Extra audio around the notes, in seconds */
const MARGIN_S = 0.5;
/** Shorter pauses are cheaper to hear than to skip */
const JOIN_S = 3;
/** A vibrato softer than this is the hand */
const MIN_VIBRATO_CENTS = 8;
/** What the tab does not write has to be clearer */
const UNWRITTEN_CONFIDENCE = 0.9;
/** Nobody bends this fast, in cents per millisecond: it is another note */
const MAX_SPEED = 5;

/** A stretch in milliseconds from the start of the note */
export type Span = [from: number, to: number];

/** Pitches in cents over the fret. */
export interface MeasuredNote {
    /** Written bar, zero-based, and ticks from its start */
    bar: number;
    tick: number;
    string: number;
    /** It tells whether the note is still the measured one */
    midi: number;
    /** Ticks between the written start and the played one */
    late: number;
    /** Ticks for each millisecond when it was measured */
    pace: number;
    /** A point every CURVE_MS from the start, null where there is no clear pitch */
    curve: (number | null)[];
    start: number;
    peak: number;
    end: number;
    bend?: Span;
    release?: Span;
    vibrato?: { from: number; hz: number; cents: number };
    tremolo?: { hz: number; db: number };
    /** 0 to 1 */
    confidence: number;
    /** What the tab says otherwise */
    flags: string[];
}

export interface TrackExpression {
    track: number;
    /** The recording: `youtube-…` or `audio-…`, as in the list of sources */
    source: string;
    notes: MeasuredNote[];
}

/** A note to look for, with its place in the recording in seconds */
export interface Target {
    bar: number;
    written: WrittenNote;
    start: number;
    end: number;
    pace: number;
}

export interface Range {
    from: number;
    to: number;
}

/**
 * The notes to hear, once each: only the bars with bends, vibrato or tremolo.
 * @param timeAt Milliseconds in the recording of a tick
 * @param duration Of the recording, in seconds
 */
export function targetsOf(map: BarMap, notesOf: (bar: number) => WrittenNote[], timeAt: (tick: number) => number, duration: number, bars?: BarRange): { targets: Target[]; ranges: Range[] } {
    const seen = new Set<number>();
    const targets: Target[] = [];
    const ranges: Range[] = [];
    for (const played of map.bars) {
        if (seen.has(played.index) || (bars && (played.index < bars.from || played.index > bars.to))) continue;
        const all = notesOf(played.index).map((written) => {
            const start = played.start + written.tick;
            const [from, to] = [timeAt(start) / 1000, timeAt(start + written.ticks) / 1000];
            return { bar: played.index, written, start: from, end: to, pace: written.ticks / Math.max(1, (to - from) * 1000) };
        }).filter(({ start, end }) => start >= 0 && end > start && end <= duration);
        const special = all.filter(({ written }) => hasTechnique(written));
        if (!special.length) continue;
        seen.add(played.index);
        const range = { from: Math.max(0, Math.min(...special.map(({ start }) => start)) - MARGIN_S), to: Math.min(duration, Math.max(...special.map(({ end }) => end)) + MARGIN_S) };
        targets.push(...all.filter(({ start, end }) => start >= range.from && end <= range.to));
        ranges.push(range);
    }
    ranges.sort((a, b) => a.from - b.from);
    const joined: Range[] = [];
    for (const range of ranges) {
        const last = joined.at(-1);
        if (last && range.from - last.to < JOIN_S) last.to = Math.max(last.to, range.to);
        else joined.push({ ...range });
    }
    return { targets: targets.sort((a, b) => a.start - b.start), ranges: joined };
}

export function secondsOf(ranges: Range[]): number {
    return ranges.reduce((sum, { from, to }) => sum + to - from, 0);
}

/** The heard ranges go one after another. Null for a time that was not heard. */
export function timeInPieces(pieces: { time: number; pcm: ArrayLike<number> }[], sampleRate: number, time: number): number | null {
    let before = 0;
    for (const { time: from, pcm } of pieces) {
        const seconds = pcm.length / sampleRate;
        if (time >= from && time <= from + seconds) return before + time - from;
        before += seconds;
    }
    return null;
}

export function noteOf({ written }: Target, start: number, end: number): Note {
    const cents = written.line.map(([, value]) => value);
    const peak = cents.reduce((most, value) => Math.abs(value) > Math.abs(most) ? value : most, 0);
    return { start, end, midi: written.midi, bend: written.bend ? [cents[0], peak, cents.at(-1)!] : undefined, vibrato: written.vibrato, tremolo: written.tremolo };
}

const isKnown = (...values: number[]) => values.every(Number.isFinite);

/** The best hearing of a note, from the mix or from one side. */
export function bestReport(reports: Report[]): Report {
    // The mix goes first: a side has to be clearly better
    return reports.reduce((best, other) => {
        const isBetter = best.flags.includes("unreliable") ? !other.flags.includes("unreliable") : !other.flags.includes("unreliable") && other.confidence > best.confidence + 0.05;
        return isBetter ? other : best;
    });
}

/** What is kept of a note. Null when it cannot be trusted, or it is just a steady note as written. */
export function keep(target: Target, start: number, report: Report): MeasuredNote | null {
    if (report.flags.includes("unreliable") || !isKnown(report.start, report.startCents, report.peakCents, report.endCents)) return null;
    const { written } = target;
    const has = (flag: Report["flags"][number]) => report.flags.includes(flag);
    if (!hasTechnique(written)) {
        // Without a whammy bar, a string only bends up
        const isBent = has("bendUnwritten") && report.peakCents > report.startCents - 20 && report.endCents > -50;
        if (report.confidence < UNWRITTEN_CONFIDENCE || (has("bendUnwritten") ? !isBent : !has("vibratoUnwritten"))) return null;
    }
    const span = (from: number, to: number, cents: number): Span | undefined =>
        isKnown(from, to) && to - from > Math.abs(cents) * 0.8 / MAX_SPEED / 1000 ? [Math.round((from - report.start) * 1000), Math.round((to - report.start) * 1000)] : undefined;
    const every = Math.round(CURVE_MS / (hop * 1000));
    const curve: (number | null)[] = [];
    for (let i = 0; i < report.curve.length && curve.length < MAX_CURVE; i += every) {
        curve.push(Number.isNaN(report.curve[i]) ? null : Math.round(report.curve[i]));
    }
    const moves = Math.max(Math.abs(report.peakCents - report.startCents), Math.abs(report.peakCents - report.endCents)) >= 40;
    const note: MeasuredNote = {
        bar: target.bar,
        tick: written.tick,
        string: written.string,
        midi: written.midi,
        late: Math.round((report.start - start) * 1000 * target.pace),
        pace: Number(target.pace.toFixed(4)),
        curve,
        start: Math.round(report.startCents),
        peak: Math.round(report.peakCents),
        end: Math.round(report.endCents),
        confidence: Number(Math.min(1, report.confidence).toFixed(2)),
        flags: report.flags.filter((flag) => flag !== "noAttack"),
    };
    if (moves) {
        note.bend = span(report.bendFrom, report.bendTo, report.peakCents - report.startCents);
        note.release = span(report.releaseFrom, report.releaseTo, report.peakCents - report.endCents);
    }
    if (isKnown(report.vibratoHz, report.vibratoCents) && report.vibratoCents >= MIN_VIBRATO_CENTS) {
        note.vibrato = {
            from: isKnown(report.vibratoStart) ? Math.max(0, Math.round((report.vibratoStart - report.start) * 1000)) : 0,
            hz: Number(report.vibratoHz.toFixed(1)),
            cents: Math.round(report.vibratoCents),
        };
    }
    // In a mix, the level of the others also goes up and down: it only counts where the tab writes it
    if (written.tremolo && isKnown(report.tremoloHz, report.tremoloDb)) {
        note.tremolo = { hz: Number(report.tremoloHz.toFixed(1)), db: Number(report.tremoloDb.toFixed(1)) };
    }
    return note;
}

/** Puts new measurements in the place of the old ones of the same bars. */
export function mergeExpression(all: TrackExpression[], added: TrackExpression, bars: number[]): TrackExpression[] {
    const replaced = new Set(bars);
    const before = all.find(({ track }) => track === added.track);
    const notes = [...(before?.notes ?? []).filter(({ bar }) => !replaced.has(bar)), ...added.notes].sort((a, b) => a.bar - b.bar || a.tick - b.tick || a.string - b.string);
    const others = all.filter((item) => item !== before);
    return notes.length ? [...others, { ...added, notes }].sort((a, b) => a.track - b.track) : others;
}

export function countPoints(all: { notes: { curve: unknown[] }[] }[]): number {
    return all.reduce((sum, { notes }) => sum + notes.reduce((part, { curve }) => part + curve.length, 0), 0);
}

/** The measurement of a written note, if the score has not changed under it. */
export function measuredOf(notes: MeasuredNote[], bar: number, written: WrittenNote): MeasuredNote | undefined {
    return notes.find((note) => note.bar === bar && note.string === written.string && note.midi === written.midi && Math.abs(note.tick - written.tick) < 2);
}

/** Ticks from the written start, and cents. Null where there is no clear pitch. */
export function measuredLine(note: MeasuredNote): [tick: number, cents: number | null][] {
    return note.curve.map((cents, i) => [note.late + i * CURVE_MS * note.pace, cents]);
}

/** Cents of a line at a tick. Written lines go straight from point to point. */
export function centsAt(line: (LinePoint | [number, number | null])[], tick: number): number | null {
    if (!line.length) return null;
    const next = line.findIndex(([at]) => at >= tick);
    if (next === 0) return line[0][1];
    if (next < 0) return line.at(-1)![1];
    const [[a, from], [b, to]] = [line[next - 1], line[next]];
    return from === null || to === null ? null : from + ((to - from) * (tick - a)) / Math.max(1e-6, b - a);
}

function tones(cents: number): string {
    return `${Number((Math.abs(cents) / 200).toFixed(2))} tone${Math.abs(cents) > 205 ? "s" : ""}`;
}

export interface Fact {
    name: "Bend" | "Release" | "Vibrato" | "Tremolo" | "Tab";
    text: string;
    /** Milliseconds from the start of the note while it happens */
    from: number;
    to: number;
}

const speed = (cents: number, [from, to]: Span) => `${to - from} ms (${(Math.abs(cents) * 0.8 / 200 / Math.max(0.001, (to - from) / 1000)).toFixed(1)} tones/s)`;

const FLAGS: Record<string, (note: MeasuredNote, written: WrittenNote) => string> = {
    bendMissing: () => "the tab writes a bend that is not heard",
    bendUnwritten: () => "this bend is not in the tab",
    bendHeight: (_, written) => `the tab says ${tones(written.line.reduce((most, [, cents]) => Math.abs(cents) > Math.abs(most) ? cents : most, 0))}`,
    bendShape: () => "it starts or ends at another height than in the tab",
    vibratoMissing: () => "the tab writes a vibrato that is not heard",
    vibratoUnwritten: () => "this vibrato is not in the tab",
    tremoloMissing: () => "the tab writes a tremolo that is not heard",
    otherPitch: () => "it sounds at another pitch than in the tab",
};

/** What to say of a measured note. */
export function factsOf(note: MeasuredNote, written: WrittenNote): Fact[] {
    const facts: Fact[] = [];
    const length = note.curve.length * CURVE_MS;
    if (note.bend) {
        const [from, to] = note.bend;
        facts.push({
            name: "Bend",
            text: `${note.peak < note.start ? "−" : "+"}${tones(note.peak - note.start)} in ${speed(note.peak - note.start, note.bend)}`,
            from,
            to: note.release?.[0] ?? Math.max(to, length),
        });
    } else if (Math.abs(note.start) >= 40) {
        facts.push({ name: "Bend", text: `${note.start < 0 ? "−" : "+"}${tones(note.start)} from the start`, from: 0, to: note.release?.[0] ?? length });
    }
    if (note.release) facts.push({ name: "Release", text: `${tones(note.peak - note.end)} in ${speed(note.peak - note.end, note.release)}`, from: note.release[0], to: note.release[1] });
    if (note.vibrato) facts.push({ name: "Vibrato", text: `${note.vibrato.hz} per second, ±${note.vibrato.cents} cents`, from: note.vibrato.from, to: length });
    if (note.tremolo) facts.push({ name: "Tremolo", text: `${note.tremolo.hz} per second, ±${note.tremolo.db} dB`, from: 0, to: length });
    const others = note.flags.flatMap((flag) => FLAGS[flag]?.(note, written) ?? []);
    if (others.length) facts.push({ name: "Tab", text: others.join("; "), from: 0, to: length });
    return facts;
}
