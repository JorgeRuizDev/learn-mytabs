/** Times of a recording or video for the positions of the score between the first and last mark (R39, R54). */
import type { SyncMark, SyncPoint } from "../../../backend/sync-map.ts";
import { type BarMap, type PlayedBar, TICKS_PER_QUARTER } from "./bar-map.ts";

export interface MediaBeat {
    tick: number;
    /** Time in the recording */
    ms: number;
    accent: boolean;
}

/** Written time of each tick, in milliseconds at normal speed. */
export function writtenClock(map: BarMap): (tick: number) => number {
    const changes = [{ tick: 0, ms: 0, bpm: map.tempoAt(0) }];
    for (const { tick, bpm } of map.bars.flatMap((bar) => bar.tempos)) {
        const last = changes[changes.length - 1];
        if (bpm > 0 && bpm !== last.bpm && tick > last.tick) {
            changes.push({ tick, bpm, ms: last.ms + ((tick - last.tick) * 60000) / (last.bpm * TICKS_PER_QUARTER) });
        }
    }
    return (tick) => {
        const last = changes.findLast((change) => change.tick <= tick) ?? changes[0];
        return last.ms + ((tick - last.tick) * 60000) / (last.bpm * TICKS_PER_QUARTER);
    };
}

export class MediaMap {
    /** Every beat of the meter with a known time, in listening order */
    readonly beats: MediaBeat[] = [];
    private clock: (tick: number) => number;

    /** @param points In listening order, with increasing times. At least two. */
    constructor(private points: SyncPoint[], map: BarMap) {
        this.clock = writtenClock(map);
        for (const bar of map.bars) {
            for (let tick = bar.start; tick < bar.end; tick += beatTicks(bar)) {
                const ms = this.msAt(tick);
                if (ms !== null) {
                    this.beats.push({ tick, ms, accent: tick === bar.start });
                }
            }
        }
    }

    get startTick(): number {
        return this.points[0].tick;
    }

    get endTick(): number {
        return this.points[this.points.length - 1].tick;
    }

    covers(ms: number): boolean {
        return ms >= this.points[0].ms && ms <= this.points[this.points.length - 1].ms;
    }

    /** Null outside the marks. Between two of them the written tempo changes are kept. */
    msAt(tick: number): number | null {
        const next = this.points.findIndex((point) => point.tick >= tick);
        if (next < 0 || (next === 0 && this.points[0].tick > tick)) {
            return null;
        }
        const to = this.points[next];
        if (to.tick === tick) {
            return to.ms;
        }
        const from = this.points[next - 1];
        const start = this.clock(from.tick);
        return from.ms + ((to.ms - from.ms) * (this.clock(tick) - start)) / (this.clock(to.tick) - start);
    }
}

export function beatTicks(bar: PlayedBar): number {
    return (TICKS_PER_QUARTER * 4) / bar.denominator;
}

/** The played bar of a mark, undefined if the score does not have it. */
export function barOfMark(map: BarMap, { bar, pass }: Pick<SyncMark, "bar" | "pass">): PlayedBar | undefined {
    return map.bars.filter(({ index }) => index === bar)[pass];
}
