/**
 * Finds where each bar of a solo is really played before its bends are measured.
 *
 * The analyzer looks for a note only 0.12 s around its written time. A free solo goes behind or ahead of the
 * beat by more, and then it measures the end of the note before or the start of the next one: other pitches,
 * missing bends and jumps that were never played. So each bar is tried a bit earlier and later, and it keeps
 * the place where its notes sound as they are written, as long as the bars around it agree.
 */
import type { Note, Report } from "../../../pitch-analyzer/pitch.ts";

/** Seconds a bar is moved by in each try */
export const STEP_S = 0.12;
/** Tries to each side. With the search of the analyzer itself, it reaches 0.84 s. */
const STEPS = 6;
/** A bar that sounds this well where it is written is not moved */
const GOOD = 0.85;
/** What a step costs: from one bar to the next, and away from the written time */
const TURN = 0.03;
const AWAY = 0.03;
/** Moving has to be clearly better than not moving */
const BETTER = 0.15;
/** Steps a single note looks around its bar */
const NEAR = 2;

/** 0 to 1: how much a measured note looks like the written one, whatever its bend */
export function fitness(report: Report): number {
    if (report.flags.includes("unreliable") || !Number.isFinite(report.confidence)) return 0;
    let fit = report.confidence;
    // A wrong place hears another note, a jump to the next one, or the end of a bend before it. A tab can be
    // wrong too, but not in every note of a bar.
    const costs: Partial<Record<Report["flags"][number], number>> = { otherPitch: 0.3, jumps: 0.6, bendMissing: 0.6, bendUnwritten: 0.5, bendShape: 0.7, noAttack: 0.6 };
    for (const flag of report.flags) fit *= costs[flag] ?? 1;
    return fit;
}

export interface Placed {
    note: Note;
    /** Its bar: notes of the same bar move together. In the order they are played. */
    group: number;
    /** Where the audio of its piece starts and ends, in the same seconds as the note */
    from: number;
    to: number;
}

/**
 * @param analyze Measures notes in the audio, in the same order
 * @param first What was measured where the notes are written, if it is known
 * @returns Seconds to move each note
 */
export async function realign(placed: Placed[], analyze: (notes: Note[]) => Promise<Report[]>, first?: Report[]): Promise<number[]> {
    if (!placed.length) return [];
    const base = first ?? await analyze(placed.map(({ note }) => note));
    const groups = [...new Set(placed.map(({ group }) => group))];
    const members = groups.map((group) => placed.flatMap((item, i) => item.group === group ? [i] : []));
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const steps = Array.from({ length: 2 * STEPS + 1 }, (_, i) => i - STEPS);

    // How well each bar sounds at each step. Null where it falls out of its piece.
    const scores: (number | null)[][] = members.map((list) => steps.map((step) => step === 0 ? mean(list.map((i) => fitness(base[i]))) : null));
    /** What each note sounds like at each step */
    const heard = placed.map((): Map<number, Report> => new Map());
    base.forEach((report, i) => heard[i].set(0, report));
    const moved = (i: number, step: number): Note | null => {
        const { note, from, to } = placed[i];
        const shift = step * STEP_S;
        return note.start + shift >= from && note.end + shift <= to ? { ...note, start: note.start + shift, end: note.end + shift } : null;
    };
    const tried: { group: number; step: number; index: number; note: Note }[] = [];
    members.forEach((list, g) => {
        if (scores[g][STEPS]! >= GOOD) return;
        for (const step of steps) {
            if (!step) continue;
            const notes = list.map((i) => moved(i, step));
            if (notes.some((note) => !note)) continue;
            notes.forEach((note, k) => tried.push({ group: g, step, index: list[k], note: note! }));
        }
    });
    if (tried.length) {
        const reports = await analyze(tried.map(({ note }) => note));
        const sums = new Map<string, number[]>();
        tried.forEach(({ group, step, index }, k) => {
            heard[index].set(step, reports[k]);
            const key = `${group} ${step}`;
            sums.set(key, [...sums.get(key) ?? [], fitness(reports[k])]);
        });
        for (const [key, values] of sums) {
            const [group, step] = key.split(" ").map(Number);
            scores[group][step + STEPS] = mean(values);
        }
    }

    // The best path through the bars: a solo moves away from the beat little by little
    const worth = (g: number, s: number) => {
        const score = scores[g][s];
        if (score === null) return -Infinity;
        const away = Math.abs(steps[s]);
        return away && score < scores[g][STEPS]! + BETTER ? -Infinity : score - AWAY * away;
    };
    const best: number[][] = [];
    const from: number[][] = [];
    groups.forEach((group, g) => {
        best.push([]);
        from.push([]);
        // Bars apart from each other do not need to agree
        const isNext = g > 0 && group === groups[g - 1] + 1;
        steps.forEach((_, s) => {
            let value = g ? -Infinity : 0;
            let previous = -1;
            if (g) {
                best[g - 1].forEach((before, p) => {
                    const total = before - (isNext ? TURN * Math.abs(s - p) : 0);
                    if (total > value) [value, previous] = [total, p];
                });
            }
            best[g].push(value + worth(g, s));
            from[g].push(previous);
        });
    });
    const chosen: number[] = new Array(groups.length);
    let at = best.at(-1)!.reduce((most, value, s, all) => value > all[most] ? s : most, STEPS);
    for (let g = groups.length - 1; g >= 0; g--) {
        chosen[g] = at;
        at = from[g][at];
    }
    const placedAt = new Array<number>(placed.length).fill(0);
    members.forEach((list, g) => list.forEach((i) => placedAt[i] = steps[chosen[g]]));

    // A phrase can be late from the middle of a bar: each note that still sounds wrong looks a bit around
    const near = (i: number) => [-NEAR, ...Array.from({ length: 2 * NEAR }, (_, k) => k - NEAR + 1)].map((d) => placedAt[i] + d).filter((step) => Math.abs(step) <= STEPS);
    const unsure = placed.flatMap((_, i) => fitness(heard[i].get(placedAt[i])!) < GOOD ? [i] : []);
    const missing = unsure.flatMap((i) =>
        near(i).flatMap((step) => {
            const note = heard[i].has(step) ? null : moved(i, step);
            return note ? [{ index: i, step, note }] : [];
        })
    );
    if (missing.length) {
        const reports = await analyze(missing.map(({ note }) => note));
        missing.forEach(({ index, step }, k) => heard[index].set(step, reports[k]));
    }
    for (const i of unsure) {
        const own = placedAt[i];
        const worthOf = (step: number) => fitness(heard[i].get(step)!) - AWAY * Math.abs(step - own);
        let pick = own;
        for (const step of near(i)) {
            if (!heard[i].has(step)) continue;
            // Notes keep their order
            const start = placed[i].note.start + step * STEP_S;
            const isInOrder = (i === 0 || placed[i - 1].group !== placed[i].group || start > placed[i - 1].note.start + placedAt[i - 1] * STEP_S) &&
                (i === placed.length - 1 || placed[i + 1].group !== placed[i].group || start < placed[i + 1].note.start + placedAt[i + 1] * STEP_S);
            if (isInOrder && worthOf(step) > worthOf(pick) + (pick === own ? BETTER : 0)) pick = step;
        }
        placedAt[i] = pick;
    }
    return placedAt.map((step) => step * STEP_S);
}
