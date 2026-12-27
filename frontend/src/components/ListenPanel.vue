<script lang="ts">
import { defineComponent, type PropType } from "vue";
import type { model } from "@coderline/alphatab";
import { resolveMarks, type SyncMark } from "../../../backend/sync-map.ts";
import { autoSync, type Heard, type Listener } from "../practice/auto-sync.ts";
import { type BarMap, routeOf } from "../practice/bar-map.ts";
import { halve } from "../practice/decimate.ts";
import { bestReport, countPoints, keep, MAX_POINTS, type MeasuredNote, mergeExpression, noteOf, secondsOf, targetsOf, timeInPieces, type TrackExpression } from "../practice/expression.ts";
import type { StereoPiece } from "../practice/listener.ts";
import { MediaMap } from "../practice/media-map.ts";
import { PitchClient } from "../practice/pitch-client.ts";
import { hasTechnique, readBeats, readEvents, readNotes } from "../practice/score-notes.ts";

const RATE = 44100;

export type Ear = Listener & { listen(from: number, seconds: number): Promise<StereoPiece>; close?(): void };

function clockText(seconds: number): string {
    return seconds < 90 ? `${Math.round(seconds)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

/** Listens to the recording to place the sync marks and to measure bends, vibrato and tremolo. */
export default defineComponent({
    props: {
        score: { type: Object as PropType<model.Score>, required: true },
        bars: { type: Object as PropType<BarMap>, required: true },
        track: { type: Number, required: true },
        /** Name of the recording in the list of sources */
        source: { type: String, required: true },
        isVideo: { type: Boolean, required: true },
        /** Confirmed marks, null without them */
        sync: { type: Object as PropType<MediaMap | null>, default: null },
        /** What is measured, null where it cannot be kept */
        expression: { type: Array as PropType<TrackExpression[] | null>, default: null },
        /** Starts to listen. It asks for permission with a video. */
        open: { type: Function as PropType<(sampleRate: number) => Promise<Ear>>, required: true },
    },
    emits: ["marks", "measured", "busy"],
    data() {
        return {
            wantsMarks: !this.sync,
            wantsPitch: this.expression !== null,
            busy: false,
            status: "",
            error: "",
            results: [] as string[],
            hasDoubts: false,
        };
    },
    computed: {
        notes(): (bar: number) => ReturnType<typeof readNotes> {
            const track = this.score.tracks[this.track];
            const read = new Map<number, ReturnType<typeof readNotes>>();
            return (bar) => read.get(bar) ?? (read.set(bar, readNotes(track, bar)), read.get(bar)!);
        },
        special(): number {
            let count = 0;
            for (let bar = 0; bar < this.bars.barCount; bar++) count += this.notes(bar).filter(hasTechnique).length;
            return count;
        },
        measures(): boolean {
            return this.expression !== null && this.wantsPitch && this.special > 0;
        },
        /** How long the bends take, once the marks are known */
        estimate(): string {
            if (!this.measures || !this.sync) return "";
            const { ranges } = targetsOf(this.bars, this.notes, (tick) => this.sync!.cueTimeAt(tick), Infinity);
            return clockText(secondsOf(ranges));
        },
    },
    watch: {
        busy(value: boolean) {
            this.$emit("busy", value);
        },
    },
    created() {
        /** To go on listening where the marks are not sure */
        this.heard = [] as Heard[];
    },
    beforeUnmount() {
        this.stop();
        // Nothing is watched after this
        if (this.busy) this.$emit("busy", false);
    },
    methods: {
        stop() {
            this.client?.close();
            this.ear?.close?.();
        },
        async start(goesOn = false) {
            if (this.busy) return;
            this.busy = true;
            this.error = "";
            this.results = [];
            this.hasDoubts = false;
            this.status = this.isVideo ? "Choose this tab and share its audio" : "Opening the recording";
            if (!goesOn) this.heard = [];
            try {
                this.ear = await this.open(RATE);
                this.client = new PitchClient();
                const placed = this.wantsMarks || goesOn ? await this.place() : this.sync;
                if (this.measures && placed) await this.measure(placed);
            } catch (error) {
                this.error = (error as Error).message;
            } finally {
                this.stop();
                this.client = undefined;
                this.ear = undefined;
                this.busy = false;
                this.status = "";
            }
        },
        async place(): Promise<MediaMap> {
            const beats = readBeats(this.bars);
            const events = readEvents(this.score, this.bars);
            const times = beats.map(({ time }) => time);
            const rate = RATE / 2;
            const listener: Listener = {
                duration: this.ear!.duration,
                listen: async (from, seconds) => {
                    const { time, pcm } = await this.ear!.listen(from, seconds);
                    this.status = "Looking for the beats";
                    return { time, pcm: halve(pcm) };
                },
            };
            const { marks, doubtful, heard } = await autoSync(beats, listener, rate, (pieces) => this.client!.findBeats(pieces, rate, events, times), ({ piece, heard }) => {
                this.status = `Listening for the beats, part ${piece}${heard ? ` (${clockText(heard)} so far)` : ""}`;
            }, this.heard);
            this.$emit("marks", marks as SyncMark[]);
            this.results.push(`${marks.length} marks placed after listening to ${clockText(heard)}${this.isVideo ? ` of ${clockText(listener.duration)}` : ""}.`);
            if (doubtful.length) {
                this.hasDoubts = true;
                this.results.push(`The tempo changes, so these bars are estimated: ${doubtful.map(({ from, to }) => from === to ? from + 1 : `${from + 1}–${to + 1}`).join(", ")}.`);
            }
            return new MediaMap(resolveMarks(marks, routeOf(this.bars)).points, this.bars);
        },
        async measure(sync: MediaMap) {
            const { targets, ranges } = targetsOf(this.bars, this.notes, (tick) => sync.cueTimeAt(tick), this.ear!.duration);
            const pieces: StereoPiece[] = [];
            for (const [i, { from, to }] of ranges.entries()) {
                this.status = `Listening to the bends, part ${i + 1} of ${ranges.length} (${clockText(secondsOf(ranges.slice(i)))} left)`;
                pieces.push(await this.ear!.listen(from, to - from));
            }
            this.status = "Measuring";
            const length = pieces.reduce((sum, { pcm }) => sum + pcm.length, 0);
            const join = (pick: (piece: StereoPiece) => Float32Array) => {
                const all = new Float32Array(length);
                let at = 0;
                for (const piece of pieces) {
                    all.set(pick(piece), at);
                    at += piece.pcm.length;
                }
                return all;
            };
            const versions = [join(({ pcm }) => pcm)];
            // A guitar on one side is clearer there
            if (pieces.some(({ sides }) => sides.length)) versions.push(...[0, 1].map((side) => join(({ pcm, sides }) => sides[side] ?? pcm)));
            const placed = targets.flatMap((target) => {
                const [start, end] = [timeInPieces(pieces, RATE, target.start), timeInPieces(pieces, RATE, target.end)];
                return start === null || end === null ? [] : [{ target, start, end }];
            });
            const heard = placed.length ? await this.client!.analyze(versions, RATE, placed.map(({ target, start, end }) => noteOf(target, start, end))) : [];
            const kept = placed.flatMap(({ target, start }, i): MeasuredNote[] => keep(target, start, bestReport(heard.map(({ notes }) => notes[i]))) ?? []);
            const written = placed.filter(({ target }) => hasTechnique(target.written));
            const found = written.filter(({ target }) => kept.some((note) => note.bar === target.bar && note.tick === target.written.tick && note.string === target.written.string)).length;
            const bars = [...new Set(targets.map(({ bar }) => bar))];
            const expression = mergeExpression(this.expression!, { track: this.track, source: this.source, notes: kept }, bars);
            if (countPoints(expression) > MAX_POINTS) throw new Error("There are too many measurements for one project.");
            if (kept.length) this.$emit("measured", expression);
            const others = kept.filter(({ flags }) => flags.length).length;
            this.results.push(
                `${found} of ${written.length} notes with bends, vibrato or tremolo measured in ${clockText(secondsOf(ranges))}.${
                    found < written.length ? " The others are covered by other instruments or do not sound clearly." : ""
                }`,
            );
            if (others) this.results.push(`${others} ${others === 1 ? "is" : "are"} not played as the tab says. The pitch line shows how.`);
        },
    },
});
</script>

<template>
    <section class="listen-panel" aria-label="Listen to the recording">
        <label class="form-check"><input type="checkbox" class="form-check-input" v-model="wantsMarks" :disabled="busy" /> Place the sync marks</label>
        <label class="form-check" v-if="expression !== null">
            <input type="checkbox" class="form-check-input" v-model="wantsPitch" :disabled="busy || !special" />
            {{ special ? `Measure bends, vibrato and tremolo of ${score.tracks[track].name || "this track"} (${special} notes${estimate ? `, ${estimate}` : ""})` : "This track has no bends, vibrato or tremolo to measure" }}
        </label>
        <div class="actions">
            <button type="button" class="btn btn-primary" v-if="!busy" :disabled="!wantsMarks && !(measures && sync)" @click="start()">Listen</button>
            <button type="button" class="btn btn-secondary" v-else @click="stop()">Stop listening</button>
            <button type="button" class="btn btn-secondary" v-if="!busy && hasDoubts" @click="start(true)">Listen to more</button>
            <span role="status">{{ status }}</span>
        </div>
        <p
            v-if="isVideo && !busy && !results.length && !error">It plays only the parts it needs, at normal speed. The browser asks to share this tab with its audio. Nothing is recorded to a file or sent.</p>
        <p v-if="error" class="problem" role="alert">{{ error }}</p>
        <p v-for="result in results" :key="result">{{ result }}</p>
    </section>
</template>

<style scoped lang="scss">
.listen-panel {
    margin-bottom: 12px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    background: var(--raised);
}

.form-check {
    display: block;
    margin-bottom: 4px;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
}

p {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: .85rem;
}

.problem {
    color: #ffc46b;
}
</style>
