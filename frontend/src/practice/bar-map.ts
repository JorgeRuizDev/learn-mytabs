/**
 * The bars of a score in the order they are played, with their tempo and meter.
 *
 * Ticks are alphaTab playback ticks (960 per quarter note), so a written repeat
 * takes one entry per pass. Everything here is plain data: no DOM, no player.
 */
import type { RouteBar } from "../../../backend/sync-map.ts";

export const TICKS_PER_QUARTER = 960;

export interface PlayedBar {
    /** Zero-based index of the written bar */
    index: number;
    start: number;
    /** Exclusive */
    end: number;
    numerator: number;
    denominator: number;
    /** Tempo changes inside the bar, in quarter notes per minute */
    tempos: { tick: number; bpm: number }[];
    section?: string;
}

export interface TickRange {
    startTick: number;
    endTick: number;
}

/** First and last written bar, both included, zero-based. */
export interface BarRange {
    from: number;
    to: number;
}

const DEFAULT_BPM = 120;

export class BarMap {
    constructor(readonly bars: PlayedBar[]) {}

    get barCount(): number {
        return this.bars.reduce((max, bar) => Math.max(max, bar.index + 1), 0);
    }

    /** Position in playback order of the bar that contains the tick. */
    positionAt(tick: number): number {
        let position = 0;
        for (let i = 0; i < this.bars.length && this.bars[i].start <= tick; i++) {
            position = i;
        }
        return position;
    }

    at(tick: number): PlayedBar | undefined {
        return this.bars[this.positionAt(tick)];
    }

    /** First time a written bar is played. */
    first(index: number): PlayedBar | undefined {
        return this.bars.find((bar) => bar.index === index);
    }

    /** Written tempo in force at the tick, also when it was set many bars before. */
    tempoAt(tick: number): number {
        let bpm = DEFAULT_BPM;
        for (const bar of this.bars) {
            if (bar.start > tick) {
                break;
            }
            for (const change of bar.tempos) {
                if (change.tick <= tick && change.bpm > 0) {
                    bpm = change.bpm;
                }
            }
        }
        return bpm;
    }

    /** Move by whole bars from the tick. */
    step(tick: number, bars: number): PlayedBar | undefined {
        const target = Math.max(0, Math.min(this.positionAt(tick) + bars, this.bars.length - 1));
        return this.bars[target];
    }

    /** Written bars covered by a tick range. */
    barsOf(range: TickRange): BarRange | null {
        const from = this.at(range.startTick);
        const to = this.at(Math.max(range.startTick, range.endTick - 1));
        return from && to ? { from: Math.min(from.index, to.index), to: Math.max(from.index, to.index) } : null;
    }

    /**
     * Ticks of a bar range. The end stays one tick short of the next bar,
     * because alphaTab looks the last beat up by the end tick.
     */
    ticksOf(range: BarRange): TickRange | null {
        const from = this.first(range.from);
        const to = this.first(range.to);
        return from && to && to.end > from.start ? { startTick: from.start, endTick: to.end - 1 } : null;
    }

    sections(): { index: number; name: string }[] {
        const seen = new Set<number>();
        const result: { index: number; name: string }[] = [];
        for (const bar of this.bars) {
            if (bar.section && !seen.has(bar.index)) {
                seen.add(bar.index);
                result.push({ index: bar.index, name: bar.section });
            }
        }
        return result;
    }
}

/** Keep a loop inside the score and never empty or inverted: the edited end gives way. */
export function moveLoopEdge(range: BarRange, edge: "from" | "to", value: number, barCount: number): BarRange {
    if (!Number.isFinite(value)) {
        return range;
    }
    value = Math.round(value);
    return edge === "from" ? { from: Math.max(0, Math.min(value, range.to)), to: range.to } : { from: range.from, to: Math.min(barCount - 1, Math.max(value, range.from)) };
}

/** The parts of the alphaTab API used to build the map. */
interface ScoreSource {
    tickCache: {
        masterBars: {
            start: number;
            end: number;
            tempoChanges: { tick: number; tempo: number }[];
            masterBar: {
                index: number;
                timeSignatureNumerator: number;
                timeSignatureDenominator: number;
                section?: { text?: string; marker?: string } | null;
            };
        }[];
    } | null;
}

export function readBarMap(api: ScoreSource): BarMap {
    return new BarMap(
        (api.tickCache?.masterBars ?? []).map((played) => ({
            index: played.masterBar.index,
            start: played.start,
            end: played.end,
            numerator: played.masterBar.timeSignatureNumerator,
            denominator: played.masterBar.timeSignatureDenominator,
            tempos: played.tempoChanges.map(({ tick, tempo }) => ({ tick, bpm: tempo })),
            section: played.masterBar.section?.text?.trim() || played.masterBar.section?.marker?.trim() || undefined,
        })),
    );
}

/** What a sync map depends on: bars added, removed, reordered or resized change it. */
export function routeOf(map: BarMap): RouteBar[] {
    return map.bars.map(({ index, start, end, numerator, denominator }) => ({ index, ticks: end - start, numerator, denominator }));
}
