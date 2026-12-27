<script lang="ts">
import { defineComponent, type PropType } from "vue";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import type { BarMap, TickRange } from "../practice/bar-map.ts";
import { barRuns, centsAt, type Fact, factsOf, measuredLine, type MeasuredNote, measuredOf, type TrackExpression } from "../practice/expression.ts";
import { HeardTick } from "../practice/heard-tick.ts";
import { writtenClock } from "../practice/media-map.ts";
import { hasTechnique, type WrittenNote } from "../practice/score-notes.ts";

/** What is seen at once, in milliseconds at the written tempo, and the part of it that already went by */
const WINDOW_MS = 4000;
const PAST = 0.3;
const HEIGHT = 132;
const TOP = 10;
/** For the frets */
const BOTTOM = 20;
const LEFT = 30;
/** In cents. The highest and lowest points of the track can ask for more. */
const HIGHEST = 220;
const LOWEST = -60;
const LINES = [-400, -300, -200, -100, 0, 100, 200, 300, 400, 500, 600];
const LINE_NAMES: Record<number, string> = { 0: "0", 100: "½", 200: "1", 300: "1½", 400: "2", 500: "2½", 600: "3" };

interface Shown {
    written: WrittenNote;
    measured?: MeasuredNote;
    line: [number, number | null][];
}

/** Pitch of the notes of a track as a line that goes by with the music. Only shown: it makes no sound. */
export default defineComponent({
    components: { FontAwesomeIcon },
    props: {
        track: { type: Number, required: true },
        trackName: { type: String, required: true },
        expression: { type: Object as PropType<TrackExpression>, default: undefined },
        getMap: { type: Function as PropType<() => BarMap>, required: true },
        getTick: { type: Function as PropType<() => number>, required: true },
        /** Ticks per millisecond, 0 when stopped */
        getRate: { type: Function as PropType<() => number>, required: true },
        getRange: { type: Function as PropType<() => TickRange | null>, required: true },
        /** Of the audio output, in ms */
        latency: { type: Number, required: true },
        notesOf: { type: Function as PropType<(track: number, bar: number) => WrittenNote[]>, required: true },
        /** Whether it can be measured in a recording */
        canMeasure: { type: Boolean, default: false },
    },
    emits: ["close", "measure"],
    data() {
        return { facts: [] as (Fact & { active: boolean })[], bar: 0, hasMeasured: false };
    },
    computed: {
        measuredBars(): number[] {
            return [...new Set((this.expression?.notes ?? []).map(({ bar }) => bar))];
        },
        hint(): string {
            if (!this.expression?.notes.length) return "As written. Measure a recording to see how it was played.";
            if (this.measuredBars.includes(this.bar)) return "Dashed: as written. Solid colour: as played.";
            return `As written: bar ${this.bar + 1} was not measured. Measured in ${barRuns(this.measuredBars)}.`;
        },
    },
    watch: {
        track: "forget",
        expression: "forget",
    },
    created() {
        this.heard = new HeardTick();
        this.shown = new Map<number, Shown[]>();
        this.frame = 0;
        this.clock = null;
        this.said = "";
    },
    mounted() {
        const canvas = this.$refs.canvas as HTMLCanvasElement;
        this.observer = new ResizeObserver(() => {
            canvas.width = Math.round(canvas.clientWidth * devicePixelRatio);
            canvas.height = Math.round(HEIGHT * devicePixelRatio);
            const style = getComputedStyle(canvas);
            const color = (name: string) => style.getPropertyValue(name).trim();
            this.colors = { ink: color("--ink"), muted: color("--muted"), line: color("--line"), accent: color("--accent"), cursor: color("--cursor-edge") };
        });
        this.observer.observe(canvas);
        const follow = () => {
            this.draw();
            this.frame = requestAnimationFrame(follow);
        };
        this.frame = requestAnimationFrame(follow);
    },
    unmounted() {
        cancelAnimationFrame(this.frame);
        this.observer.disconnect();
    },
    methods: {
        forget() {
            this.shown.clear();
        },
        notes(bar: number): Shown[] {
            let notes = this.shown.get(bar);
            if (!notes) {
                notes = this.notesOf(this.track, bar).map((written) => {
                    const measured = measuredOf(this.expression?.notes ?? [], bar, written);
                    return { written, measured, line: measured ? measuredLine(measured) : written.line };
                });
                this.shown.set(bar, notes);
            }
            return notes;
        },
        draw() {
            const canvas = this.$refs.canvas as HTMLCanvasElement | undefined;
            const context = canvas?.getContext("2d");
            const map = this.getMap();
            if (!canvas?.width || !context || !this.colors || !map.bars.length) return;
            if (this.clock?.map !== map) {
                this.clock = { map, at: writtenClock(map) };
                this.forget();
            }
            const clock = this.clock.at;
            const tick = this.heard.at(this.getTick(), this.getRate(), this.getRange(), this.latency);
            const now = clock(tick);
            const width = canvas.clientWidth;
            const scale = (width - LEFT) / WINDOW_MS;
            const x = (at: number) => LEFT + (clock(at) - now + WINDOW_MS * PAST) * scale;

            // Notes tied from the bars before are still seen
            const position = map.positionAt(tick);
            const visible: (Shown & { start: number })[] = [];
            for (let i = Math.max(0, position - 3); i < map.bars.length && x(map.bars[i].start) < width; i++) {
                const { index, start } = map.bars[i];
                for (const note of this.notes(index)) {
                    if (x(start + note.written.tick + note.written.ticks) > LEFT) visible.push({ ...note, start: start + note.written.tick });
                }
            }
            let [low, high] = [LOWEST, HIGHEST];
            for (const { line } of visible) {
                for (const [, cents] of line) {
                    if (cents !== null) [low, high] = [Math.min(low, cents - 30), Math.max(high, cents + 30)];
                }
            }
            // The scale moves little by little
            this.low = this.low === undefined ? low : this.low + (low - this.low) * 0.15;
            this.high = this.high === undefined ? high : this.high + (high - this.high) * 0.15;
            const y = (cents: number) => TOP + ((this.high - cents) / (this.high - this.low)) * (HEIGHT - TOP - BOTTOM);

            const { colors } = this;
            context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
            context.clearRect(0, 0, width, HEIGHT);
            context.font = "11px 'Archivo Variable', sans-serif";
            context.textBaseline = "middle";
            context.textAlign = "right";
            context.lineWidth = 1;
            for (const cents of LINES.filter((value) => value > this.low && value < this.high)) {
                context.strokeStyle = cents ? colors.line : colors.muted;
                context.fillStyle = colors.muted;
                context.beginPath();
                context.moveTo(LEFT, y(cents));
                context.lineTo(width, y(cents));
                context.stroke();
                context.fillText(LINE_NAMES[Math.abs(cents)] ? (cents < 0 ? "−" : "") + LINE_NAMES[Math.abs(cents)] : "", LEFT - 6, y(cents));
            }
            context.save();
            context.beginPath();
            context.rect(LEFT, 0, width - LEFT, HEIGHT);
            context.clip();
            for (let i = Math.max(0, position - 3); i < map.bars.length && x(map.bars[i].start) < width; i++) {
                context.strokeStyle = colors.line;
                context.beginPath();
                context.moveTo(x(map.bars[i].start), TOP);
                context.lineTo(x(map.bars[i].start), HEIGHT - BOTTOM);
                context.stroke();
            }
            const stroke = (start: number, line: [number, number | null][], end: number) => {
                context.beginPath();
                let isDown = false;
                const to = (at: number, cents: number | null) => {
                    if (cents === null) isDown = false;
                    else if (isDown) context.lineTo(x(start + at), y(cents));
                    else {
                        context.moveTo(x(start + at), y(cents));
                        isDown = true;
                    }
                };
                line.forEach(([at, cents]) => to(at, cents));
                const last = line.at(-1);
                if (last && last[0] < end) to(end, last[1]);
                context.stroke();
            };
            context.lineJoin = "round";
            context.textAlign = "center";
            for (const { written, measured, line, start } of visible) {
                const end = written.ticks;
                const isSpecial = hasTechnique(written) || !!measured;
                if (measured && written.bend) {
                    context.strokeStyle = colors.muted;
                    context.lineWidth = 1.5;
                    context.setLineDash([4, 4]);
                    stroke(start, written.line, end);
                    context.setLineDash([]);
                }
                context.strokeStyle = measured ? colors.accent : isSpecial ? colors.ink : colors.muted;
                context.lineWidth = isSpecial ? 3 : 2;
                // A note heard less clearly is drawn fainter
                context.globalAlpha = measured ? 0.35 + 0.65 * measured.confidence : 1;
                stroke(start, line, measured ? 0 : end);
                context.globalAlpha = 1;
                context.fillStyle = isSpecial ? colors.ink : colors.muted;
                if (written.fret >= 0) context.fillText(String(written.fret), x(start) + 4, HEIGHT - 9);
            }

            const playing = visible.filter(({ start, written }) => tick >= start && tick < start + written.ticks);
            const present = playing.find(({ measured }) => measured) ?? playing.find(({ written }) => hasTechnique(written)) ?? playing[0];
            context.strokeStyle = colors.cursor;
            context.lineWidth = 2;
            context.beginPath();
            context.moveTo(x(tick), 0);
            context.lineTo(x(tick), HEIGHT - BOTTOM);
            context.stroke();
            const cents = present ? centsAt(present.line, tick - present.start) : null;
            if (cents !== null) {
                context.fillStyle = colors.cursor;
                context.beginPath();
                context.arc(x(tick), y(cents), 5, 0, 7);
                context.fill();
            }
            context.restore();
            this.say(present, present ? tick - present.start : 0, map.bars[position].index);
        },
        /** The texts only change with the note, or when something starts or ends in it. */
        say(present: Shown | undefined, tick: number, bar: number) {
            let facts: (Fact & { active: boolean })[] = [];
            if (present?.measured) {
                const { late, pace } = present.measured;
                const ms = (tick - late) / pace;
                facts = factsOf(present.measured, present.written).map((fact) => ({ ...fact, active: ms >= fact.from && ms <= fact.to }));
            }
            const said = JSON.stringify([bar, facts]);
            if (said === this.said) return;
            this.said = said;
            this.bar = bar;
            this.facts = facts;
            this.hasMeasured = !!present?.measured;
        },
    },
});
</script>

<template>
    <section class="pitch-guide" aria-label="Pitch line">
        <div class="header">
            <strong>Pitch</strong>
            <span class="place" :title="trackName">Bar {{ bar + 1 }} · {{ trackName }}</span>
            <button type="button" class="btn btn-secondary btn-sm" v-if="canMeasure && !expression" @click="$emit('measure')">Measure…</button>
            <button type="button" class="close" aria-label="Close the pitch line" title="Close" @click="$emit('close')"><font-awesome-icon icon="xmark" /></button>
        </div>
        <canvas ref="canvas" role="img" aria-label="Pitch of each note in tones over its fret"></canvas>
        <dl class="facts">
            <div v-for="fact in facts" :key="fact.name" :class="{ active: fact.active }">
                <dt>{{ fact.name }}</dt>
                <dd>{{ fact.text }}</dd>
            </div>
            <p v-if="!hasMeasured">{{ hint }}</p>
        </dl>
    </section>
</template>

<style scoped lang="scss">
.pitch-guide {
    width: min(480px, 100vw);
    padding: 4px 8px 6px;
    border: 1px solid var(--edge);
    background: var(--surface);
    color: var(--ink);
}

.header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
}

.place {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--muted);
    font-size: .78rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.close {
    width: 36px;
    height: 34px;
    border: 0;
    background: none;
    color: var(--ink);

    &:hover {
        background: var(--raised);
    }
}

canvas {
    display: block;
    width: 100%;
    height: 132px;
}

// Room for four, so that the line does not jump at each note
.facts {
    height: 74px;
    margin: 4px 0 0;
    overflow-y: auto;
    font-size: .82rem;
    line-height: 1.25;

    div {
        color: var(--muted);
    }
    .active {
        color: var(--ink);
    }
    p {
        margin: 0;
        color: var(--muted);
    }
    dt {
        display: inline;
        margin-right: 6px;
        font-weight: 700;
    }
    .active dt {
        color: var(--accent);
    }
    dd {
        display: inline;
        margin: 0;
    }
}
</style>
