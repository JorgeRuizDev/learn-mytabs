<script lang="ts">
import { defineComponent, type PropType } from "vue";
import { MIN_MARKS, parseMarks, resolveMarks, type StoredSync, type SyncMark } from "../../../backend/sync-map.ts";
import { type BarMap, routeOf } from "../practice/bar-map.ts";
import { barOfMark, beatTicks } from "../practice/media-map.ts";
import NumberField from "./NumberField.vue";

/** Ties bars of the score to times of the recording (R39, R54). Nothing is saved until it is confirmed. */
export default defineComponent({
    components: { NumberField },
    props: {
        media: { type: Object as PropType<StoredSync & { simpleSync: number }>, required: true },
        bars: { type: Object as PropType<BarMap>, required: true },
        /** Zero-based bar of the cursor */
        firstBar: { type: Number, required: true },
        /** Zero-based first bar that changed since the marks were confirmed */
        changedBar: { type: Number as PropType<number | null>, default: null },
        isPreviewing: { type: Boolean, required: true },
        /** Where the recording is, in milliseconds */
        mediaTime: { type: Function as PropType<() => number>, required: true },
    },
    emits: ["preview", "stop", "confirm", "close"],
    data() {
        const marks = this.media.syncMethod === "advanced" ? parseMarks(this.media.advancedSync).marks : [{ bar: 0, pass: 0, position: 0, ms: this.media.simpleSync }];
        return { marks, next: { bar: this.firstBar, pass: 0, position: 0 }, hasListened: false };
    },
    computed: {
        resolved() {
            return resolveMarks(this.marks, routeOf(this.bars));
        },
        problems(): string[] {
            const { problems } = this.resolved;
            return problems.length > 0 || this.marks.length >= MIN_MARKS ? problems : [`Add at least ${MIN_MARKS} marks`];
        },
        hasRepeats(): boolean {
            return this.bars.bars.length > this.bars.barCount;
        },
    },
    methods: {
        beatOf(mark: Omit<SyncMark, "ms">): number {
            const bar = barOfMark(this.bars, mark);
            return bar ? Number((1 + (mark.position * (bar.end - bar.start)) / beatTicks(bar)).toFixed(3)) : 1;
        },
        positionOf(mark: Omit<SyncMark, "ms">, beat: number): number {
            const bar = barOfMark(this.bars, mark);
            return bar ? Math.min(1, Math.max(0, ((beat - 1) * beatTicks(bar)) / (bar.end - bar.start))) : 0;
        },
        edit(mark: Partial<SyncMark>, field: "bar" | "pass" | "beat" | "seconds", text: string) {
            const value = Number(text);
            if (!Number.isFinite(value)) {
                return;
            }
            this.changed();
            if (field === "beat") {
                mark.position = this.positionOf(mark as SyncMark, value);
            } else if (field === "seconds") {
                mark.ms = Math.round(value * 1000);
            } else {
                mark[field] = Math.max(0, Math.round(value) - 1);
            }
        },
        /** Works while it plays: press it on the beat and the next bar is ready. */
        markNow() {
            const ms = Math.round(this.mediaTime());
            const { bar, pass, position } = this.next;
            this.changed();
            this.marks = [...this.marks.filter((mark) => mark.bar !== bar || mark.pass !== pass || mark.position !== position), { bar, pass, position, ms }];
            this.marks = this.resolved.marks.length === this.marks.length ? this.resolved.marks : this.marks;

            const played = barOfMark(this.bars, this.next);
            const following = played && this.bars.bars[this.bars.bars.indexOf(played) + 1];
            if (following) {
                const pass = this.bars.bars.filter((other) => other.index === following.index && other.start < following.start).length;
                this.next = { bar: following.index, pass, position: 0 };
            }
        },
        remove(mark: SyncMark) {
            this.changed();
            this.marks = this.marks.filter((other) => other !== mark);
        },
        shift(ms: number) {
            this.changed();
            this.marks = this.marks.map((mark) => ({ ...mark, ms: mark.ms + ms }));
        },
        changed() {
            this.hasListened = false;
            this.$emit("stop");
        },
        preview(part: number) {
            this.hasListened = true;
            this.$emit("preview", this.resolved.marks, part);
        },
    },
});
</script>

<template>
    <div class="sync-editor">
        <div class="header">
            <strong>Sync marks</strong>
            <button type="button" class="btn-close" aria-label="Close" @click='$emit("close")'></button>
        </div>
        <p class="hint">
            Play the recording and press Mark now on the first beat of a bar. Put marks at the start, at the end, and wherever the tempo changes. The metronome only sounds between the first and the last one.
        </p>
        <p class="warning" v-if="changedBar !== null" role="status">
            The score changed around bar {{ changedBar + 1 }}. Check the marks from there on, and the earlier ones if you added or removed bars.
        </p>

        <div class="next">
            <label>Bar <NumberField class="form-control" min="1" :max="bars.barCount" :value="next.bar + 1" @commit='edit(next, "bar", $event)' /></label>
            <label v-if="hasRepeats">Pass <NumberField class="form-control" min="1" :value="next.pass + 1" @commit='edit(next, "pass", $event)' /></label>
            <label>Beat <NumberField class="form-control" min="1" step="any" :value="beatOf(next)" @commit='edit(next, "beat", $event)' /></label>
            <button type="button" class="btn btn-primary" @click="markNow()">Mark now</button>
        </div>

        <table>
            <thead>
                <tr>
                    <th scope="col">Bar</th>
                    <th scope="col" v-if="hasRepeats">Pass</th>
                    <th scope="col">Beat</th>
                    <th scope="col">Seconds</th>
                    <td></td>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(mark, i) in marks" :key="i" :class="{ affected: changedBar !== null && mark.bar >= changedBar }">
                    <td>
                        <NumberField class="form-control" min="1" :aria-label="`Bar of mark ${i + 1}`" :value="mark.bar + 1" @commit='edit(mark, "bar", $event)' />
                    </td>
                    <td v-if="hasRepeats">
                        <NumberField class="form-control" min="1" :aria-label="`Pass of mark ${i + 1}`" :value="mark.pass + 1" @commit='edit(mark, "pass", $event)' />
                    </td>
                    <td>
                        <NumberField class="form-control" min="1" step="any" :aria-label="`Beat of mark ${i + 1}`" :value="beatOf(mark)" @commit='edit(mark, "beat", $event)' />
                    </td>
                    <td>
                        <NumberField class="form-control time" step="0.01" :aria-label="`Seconds of mark ${i + 1}`" :value="mark.ms / 1000" @commit='edit(mark, "seconds", $event)' />
                    </td>
                    <td><button type="button" class="btn btn-secondary" :aria-label="`Delete mark ${i + 1}`" @click="remove(mark)">×</button></td>
                </tr>
            </tbody>
        </table>

        <div class="buttons" role="group" aria-label="Move all the marks">
            <span>Move all</span>
            <button v-for="ms in [-50, -10, 10, 50]" :key="ms" type="button" class="btn btn-secondary btn-sm" @click="shift(ms)">{{ ms > 0 ? "+" : "−" }}{{ Math.abs(ms) }} ms</button>
        </div>

        <ul class="problems" v-if="problems.length > 0" role="status">
            <li v-for="problem in problems" :key="problem">{{ problem }}</li>
        </ul>

        <div class="buttons" role="group" aria-label="Listen with the click">
            <span>Listen</span>
            <button type="button" class="btn btn-secondary" :disabled="problems.length > 0" @click="preview(0)">Start</button>
            <button type="button" class="btn btn-secondary" :disabled="problems.length > 0" @click="preview(0.5)">Middle</button>
            <button type="button" class="btn btn-secondary" :disabled="problems.length > 0" @click="preview(1)">End</button>
            <button type="button" class="btn btn-secondary" v-if="isPreviewing" @click='$emit("stop")'>Stop</button>
        </div>

        <button type="button" class="btn btn-primary w-100" :disabled="problems.length > 0 || !hasListened" @click='$emit("confirm", resolved.marks)'>Confirm</button>
        <p class="hint" v-if="problems.length === 0 && !hasListened">Listen to the click over the recording before confirming.</p>
    </div>
</template>

<style scoped lang="scss">
.sync-editor {
    width: 100%;
    min-width: 0;
    padding: 16px 20px;
    color: #d6d6d6;
}

.header,
.next,
.buttons {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
}

.header {
    justify-content: space-between;
}

.next {
    align-items: flex-end;
    flex-wrap: wrap;
}

.buttons {
    flex-wrap: wrap;

    span {
        min-width: 60px;
    }
}

.form-control {
    width: 72px;

    &.time {
        width: 110px;
    }
}

table {
    margin-bottom: 12px;

    th,
    td {
        padding: 2px 8px 2px 0;
    }
}

.affected td {
    border-left: 3px solid #d9a441;
    padding-left: 6px;

    ~ td {
        border-left: 0;
    }
}

.hint {
    font-size: 0.85rem;
    color: #b4babf;
}

.warning,
.problems {
    color: #f0c674;
}

.problems {
    padding-left: 18px;
}
</style>
