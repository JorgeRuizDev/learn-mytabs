/**
 * Delay of the equipment (R44): from a sound of the app until it comes back through the input. One for each pair of
 * input and output, kept only in this device. It has nothing to do with the one of the cursor.
 */

/** Between clicks, in ms. They are uneven so that a click cannot pass for the next one. */
const GAPS = [430, 570, 490, 640, 450, 600, 520];
/** When each click sounds, from the first one */
export const CLICKS = GAPS.reduce((times, gap) => [...times, times.at(-1)! + gap], [0]);
export const MAX_DELAY_MS = 600;
/** Clicks that agree this well are the same delay */
const AGREE_MS = 6;
const LEAST = 6;

export interface Delay {
    ms: number;
    /** Clicks that were heard with it */
    heard: number;
}

/** The delay that explains most clicks, or null when too few of them agree. Any other noise is left out. */
export function findDelay(clicks: number[], attacks: number[], least = LEAST): Delay | null {
    const all = clicks.flatMap((click) => attacks.map((attack) => attack - click).filter((delay) => delay >= 0 && delay <= MAX_DELAY_MS));
    const near = (delay: number) => clicks.flatMap((click) => attacks.map((attack) => attack - click).filter((other) => Math.abs(other - delay) <= AGREE_MS).slice(0, 1));
    const best = all.map(near).reduce((a, b) => b.length > a.length ? b : a, []);
    if (best.length < least) {
        return null;
    }
    const sorted = best.sort((a, b) => a - b);
    return { ms: (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2, heard: sorted.length };
}

export interface Equipment {
    delayMs: number;
    /** The input hears what the app plays, as without headphones */
    leaks: boolean;
}

const KEY = "listen-equipment";
type Saved = Record<string, Equipment>;

function read(): Saved {
    try {
        return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

const nameOf = (input: string, output: string) => JSON.stringify([input, output]);

/** Null when this pair was never calibrated. */
export function readEquipment(input: string, output: string): Equipment | null {
    const saved = read()[nameOf(input, output)];
    return saved && Number.isFinite(saved.delayMs) ? { delayMs: saved.delayMs, leaks: saved.leaks !== false } : null;
}

export function saveEquipment(input: string, output: string, equipment: Equipment): void {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [nameOf(input, output)]: equipment }));
}
