<script lang="ts">
import { defineComponent, type PropType } from "vue";
import type { BarMap, PlayedBar, TickRange } from "../practice/bar-map.ts";
import { type Fingering, ORIGINS } from "../practice/strum-score.ts";
import { type Attack, divisionNames, divisionsFor, type GuideBar, guideFor, type StrumBook } from "../practice/strum.ts";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import ChordDiagram from "./ChordDiagram.vue";
import StrumRow from "./StrumRow.vue";

/** alphaTab tells its position in steps. Between them the cursor goes on, but not for longer than this. */
const MAX_GUESS_MS = 120;
/** Pixels that a stroke needs to be read from the guitar */
const STEP_WIDTH = 38;
/** The guide is for a corner: a longer bar goes on in another line */
const MAX_WIDTH = 640;
const SIDES = 18;
/** How often the chord is looked up: a 64th note */
const CHORD_TICKS = 60;

/** Strokes of the present bar, following the music (R69). Only shown: it makes no sound. */
export default defineComponent({
    components: { ChordDiagram, FontAwesomeIcon, StrumRow },
    props: {
        book: { type: Object as PropType<StrumBook>, required: true },
        track: { type: Number, required: true },
        trackName: { type: String, required: true },
        getMap: { type: Function as PropType<() => BarMap>, required: true },
        getTick: { type: Function as PropType<() => number>, required: true },
        /** Ticks per millisecond, 0 when stopped */
        getRate: { type: Function as PropType<() => number>, required: true },
        getRange: { type: Function as PropType<() => TickRange | null>, required: true },
        /** Of the audio output, in ms */
        latency: { type: Number, required: true },
        attacksOf: { type: Function as PropType<(track: number, bar: number) => Attack[]>, required: true },
        fingeringAt: { type: Function as PropType<(track: number, bar: number, tick: number) => Fingering>, required: true },
    },
    emits: ["edit", "close"],
    data() {
        return {
            divisionNames,
            ORIGINS,
            bar: null as PlayedBar | null,
            chordTick: 0,
            /** Steps per whole note, 0 to choose it from the notes */
            division: 0,
            hasFingering: false,
            windowWidth: innerWidth,
            /** Of the longest bar so far, so that the guide does not change its size at each bar */
            widest: 0,
        };
    },
    computed: {
        guide(): GuideBar | null {
            const division = this.divisions.includes(this.division) ? this.division : undefined;
            return this.bar && guideFor(this.book, this.track, this.bar.index, this.bar, this.attacksOf(this.track, this.bar.index), division);
        },
        columns(): number {
            const room = Math.min(MAX_WIDTH, this.windowWidth) - SIDES;
            let columns = this.guide?.steps.length ?? 0;
            while (columns * STEP_WIDTH > room && columns % 2 === 0) columns /= 2;
            return columns;
        },
        divisions(): number[] {
            return this.bar ? divisionsFor(this.bar) : [];
        },
        isMixed(): boolean {
            const origins = new Set(this.guide?.steps.filter(({ stroke }) => stroke !== "none").map(({ from }) => from));
            return origins.size > 1;
        },
        origin(): string {
            if (!this.guide) {
                return "";
            }
            if (this.guide.pattern) {
                return `Pattern “${this.guide.pattern.name}”`;
            }
            if (this.isMixed) {
                return "From Guitar Pro (GP), the rest by alternation";
            }
            return this.guide.steps.some(({ from }) => from === "score") ? "From Guitar Pro" : "By alternation";
        },
        fingering(): Fingering | null {
            return this.bar && this.fingeringAt(this.track, this.bar.index, this.chordTick);
        },
    },
    watch: {
        columns: {
            immediate: true,
            handler(columns: number) {
                this.widest = Math.max(this.widest, columns * STEP_WIDTH + SIDES);
            },
        },
        track() {
            this.widest = this.columns * STEP_WIDTH + SIDES;
        },
    },
    created() {
        this.measure = () => this.windowWidth = innerWidth;
        addEventListener("resize", this.measure);
        this.frame = 0;
        this.last = { tick: -1, at: 0 };
    },
    mounted() {
        const follow = () => {
            this.follow();
            this.frame = requestAnimationFrame(follow);
        };
        follow();
    },
    unmounted() {
        cancelAnimationFrame(this.frame);
        removeEventListener("resize", this.measure);
    },
    methods: {
        /** Where the music that is heard now is. */
        heardTick(): number {
            const tick = this.getTick();
            const rate = this.getRate();
            const now = performance.now();
            if (tick !== this.last.tick) {
                this.last = { tick, at: now };
            }
            const range = this.getRange();
            const guess = tick + (Math.min(now - this.last.at, MAX_GUESS_MS) - this.latency) * rate;
            return rate ? Math.max(range?.startTick ?? 0, Math.min(guess, range?.endTick ?? Infinity)) : tick;
        },
        follow() {
            const tick = this.heardTick();
            const bar = this.getMap().at(tick) ?? null;
            if (bar !== this.bar) {
                this.bar = bar;
            }
            if (!bar || !this.guide) {
                return;
            }
            const inside = Math.max(0, Math.min(tick, bar.end - 1) - bar.start);
            this.chordTick = Math.floor(inside / CHORD_TICKS) * CHORD_TICKS;
            const place = (inside * this.guide.division) / (4 * 960);
            (this.$refs.row as InstanceType<typeof StrumRow> | undefined)?.place(place);
        },
        /** @returns Whether it was open */
        closeFingering(): boolean {
            const wasOpen = this.hasFingering;
            this.hasFingering = false;
            return wasOpen;
        },
    },
});
</script>

<template>
    <section class="strum-guide" aria-label="Strumming guide" :style="{ width: `min(${Math.max(widest, 356)}px, 100vw)` }">
        <div class="fingering" id="fingering" role="region" aria-label="Fingering" v-if="hasFingering && fingering">
            <strong>{{ fingering.name || "Chord" }}</strong>
            <template v-if='fingering.origin !== "none"'>
                <ChordDiagram :fingering="fingering" />
                <small>{{ ORIGINS[fingering.origin] }}</small>
            </template>
            <p v-else>Fingering not available</p>
        </div>

        <div class="header">
            <strong class="chord">{{ fingering?.name || "–" }}</strong>
            <select class="form-select form-select-sm" aria-label="Steps" v-if="!guide?.pattern" v-model.number="division">
                <option :value="0">Steps: automatic</option>
                <option v-for="option in divisions" :key="option" :value="option">{{ divisionNames[option] }}</option>
            </select>
            <button type="button" aria-label="View fingering" title="View fingering" aria-controls="fingering" :aria-expanded="hasFingering" @click="hasFingering = !hasFingering">
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 2h12M2 6h12M2 10h12M2 14h12M2 2v12M6 2v12M10 2v12M14 2v12" stroke="currentColor" fill="none" /><circle cx="6" cy="8" r="2" fill="currentColor" /></svg>
            </button>
            <button type="button" aria-label="Patterns…" title="Patterns…" @click='$emit("edit")'><font-awesome-icon icon="pen" /></button>
            <button type="button" aria-label="Close the strumming guide" title="Close" @click='$emit("close")'><font-awesome-icon icon="xmark" /></button>
        </div>
        <div class="origin">
            <span v-if="bar" class="place" :title="trackName">Bar {{ bar.index + 1 }} · {{ trackName }}</span>
            <span>{{ origin }}</span>
            <span v-if="guide?.offGrid">{{ guide.offGrid }} notes fall between steps</span>
        </div>
        <StrumRow ref="row" v-if="guide" :steps="guide.steps" :columns="columns" :is-mixed="isMixed" />
    </section>
</template>

<style scoped lang="scss">
.strum-guide {
    position: relative;
    padding: 4px 8px 6px;
    border: 1px solid var(--edge);
    background: var(--surface);
    color: var(--ink);
}

.header {
    display: flex;
    align-items: center;
    gap: 2px;

    .form-select {
        width: auto;
        min-width: 0;
        margin-right: 4px;
        padding-block: 2px;
        border: 0;
        color: var(--muted);
    }

    button {
        display: grid;
        flex: none;
        place-items: center;
        width: 36px;
        height: 34px;
        padding: 0;
        border: 0;
        background: none;
        color: var(--ink);

        &:hover,
        &[aria-expanded="true"] {
            background: var(--raised);
        }
    }
}

.chord {
    flex: 1;
    min-width: 30px;
    overflow: hidden;
    font-size: 1.15rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.origin {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    margin-bottom: 2px;
    color: var(--muted);
    font-size: .78rem;
}

.place {
    max-width: 100%;
    overflow-wrap: anywhere;
}

.fingering {
    position: absolute;
    right: -1px;
    bottom: 100%;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 10px 16px;
    border: 1px solid var(--edge);
    background: var(--surface);

    p {
        margin: 6px 0 0;
    }
}
</style>
