<script lang="ts">
import { defineComponent, type PropType } from "vue";
import type { BarMap } from "../practice/bar-map.ts";
import {
    assign,
    type Attack,
    divisionNames,
    divisionOf,
    divisionsFor,
    fits,
    type GuideStep,
    guess,
    guideFor,
    MAX_PATTERNS,
    newPattern,
    parseBars,
    removePattern,
    strokes,
    type StrumAssignment,
    type StrumBook,
    type StrumPattern,
    withDivision,
} from "../practice/strum.ts";
import StrumRow from "./StrumRow.vue";

/** Strumming patterns of the song and the bars that use them (R70). The page saves them. */
export default defineComponent({
    components: { StrumRow },
    props: {
        book: { type: Object as PropType<StrumBook>, required: true },
        track: { type: Number, required: true },
        trackName: { type: String, required: true },
        map: { type: Object as PropType<BarMap>, required: true },
        cursorBar: { type: Number, required: true },
        attacksOf: { type: Function as PropType<(track: number, bar: number) => Attack[]>, required: true },
    },
    emits: { change: (book: StrumBook) => !!book, close: () => true },
    data() {
        return { divisionNames, selected: "", newName: "", barsText: String(this.cursorBar + 1), problem: "" };
    },
    computed: {
        pattern(): StrumPattern | undefined {
            return this.book.patterns.find(({ id }) => id === this.selected);
        },
        meter() {
            return this.map.first(this.cursorBar)!;
        },
        attacks(): Attack[] {
            return this.attacksOf(this.track, this.cursorBar);
        },
        isWritten(): boolean {
            return this.attacks.some(({ written }) => written);
        },
        steps(): GuideStep[] {
            const pattern = this.pattern!;
            return guideFor({ patterns: [pattern], assignments: [{ track: 0, bar: 0, pattern: pattern.id, status: "ok" }] }, 0, 0, pattern, []).steps;
        },
        divisions(): number[] {
            return divisionsFor(this.pattern!);
        },
        assigned(): StrumAssignment[] {
            return this.book.assignments.filter(({ track, pattern, status }) => pattern === this.selected && (track === this.track || status === "pending")).sort((a, b) => a.bar - b.bar);
        },
    },
    watch: {
        cursorBar(bar: number) {
            this.barsText = String(bar + 1);
        },
        selected() {
            this.problem = "";
        },
    },
    methods: {
        barsOf({ id }: StrumPattern): string {
            const bars = this.book.assignments.filter(({ track, pattern, status }) => pattern === id && track === this.track && status === "ok").map(({ bar }) => bar + 1).sort((a, b) => a - b);
            return bars.length ? `Bars ${bars.join(", ")}` : "Not used in this track";
        },
        add(pattern: StrumPattern) {
            if (this.book.patterns.length >= MAX_PATTERNS) {
                this.problem = `A song has room for ${MAX_PATTERNS} patterns.`;
                return;
            }
            this.newName = "";
            this.selected = pattern.id;
            this.$emit("change", { ...this.book, patterns: [...this.book.patterns, pattern] });
        },
        create(from: "empty" | "beats" | "score") {
            const name = this.newName.trim() || `Pattern ${this.book.patterns.length + 1}`;
            const division = divisionOf(this.attacks, this.meter);
            const pattern = newPattern(name, this.meter, division, from === "beats");
            this.add(from === "score" ? { ...pattern, strokes: guess(this.attacks, this.meter, division).steps.map(({ stroke }) => stroke) } : pattern);
        },
        duplicate() {
            const { name, ...rest } = this.pattern!;
            this.add({ ...rest, name: `${name.slice(0, 500)} (copy)`, id: crypto.randomUUID(), strokes: [...rest.strokes] });
        },
        update(pattern: StrumPattern) {
            this.$emit("change", { ...this.book, patterns: this.book.patterns.map((old) => old.id === pattern.id ? pattern : old) });
        },
        rename(input: HTMLInputElement) {
            const name = input.value.trim();
            if (name) {
                this.update({ ...this.pattern!, name });
            } else {
                input.value = this.pattern!.name;
            }
        },
        toggle(step: number) {
            const pattern = this.pattern!;
            const next = strokes[(strokes.indexOf(pattern.strokes[step]) + 1) % strokes.length];
            this.update({ ...pattern, strokes: pattern.strokes.with(step, next) });
        },
        setDivision(division: number) {
            this.update(withDivision(this.pattern!, division));
        },
        assignTo() {
            this.problem = "";
            try {
                const bars = parseBars(this.barsText, this.map.barCount);
                const other = bars.filter((bar) => !this.map.first(bar) || !fits(this.pattern!, this.map.first(bar)!));
                if (other.length) {
                    throw new Error(`This pattern is for ${this.pattern!.numerator}/${this.pattern!.denominator}, and not for bars ${other.map((bar) => bar + 1).join(", ")}`);
                }
                this.$emit("change", assign(this.book, this.track, bars, this.selected));
            } catch (error) {
                this.problem = (error as Error).message;
            }
        },
        release(assignment: StrumAssignment) {
            this.$emit("change", { ...this.book, assignments: this.book.assignments.filter((other) => other !== assignment) });
        },
        remove() {
            this.$emit("change", removePattern(this.book, this.selected));
        },
    },
});
</script>

<template>
    <div class="strum-editor" role="dialog" aria-label="Strumming patterns">
        <div class="header">
            <strong>Strumming patterns</strong>
            <button type="button" class="btn-close btn-close-white" aria-label="Close" @click='$emit("close")'></button>
        </div>

        <div class="new">
            <input class="form-control" aria-label="New pattern" placeholder="Name" maxlength="512" v-model="newName" />
            <span>For {{ meter.numerator }}/{{ meter.denominator }}, as bar {{ cursorBar + 1 }}:</span>
            <button type="button" class="btn btn-sm btn-primary" @click='create("empty")'>Empty</button>
            <button type="button" class="btn btn-sm btn-primary" @click='create("beats")'>From the beats</button>
            <button type="button" class="btn btn-sm btn-primary" :disabled="!isWritten" :title='isWritten ? "" : "This bar has no written strokes"' @click='create("score")'>From Guitar Pro</button>
        </div>

        <ul v-if="book.patterns.length">
            <li v-for="item in book.patterns" :key="item.id">
                <button type="button" class="btn" :class='item.id === selected ? "btn-primary" : "btn-secondary"' :aria-pressed="item.id === selected" @click="selected = item.id">{{ item.name }}</button>
                <span>{{ item.numerator }}/{{ item.denominator }} · {{ barsOf(item) }}</span>
            </li>
        </ul>
        <p v-else>There are no patterns yet. Go to a bar of the score and start one from it.</p>

        <div class="editor" role="group" :aria-label="`Edit ${pattern.name}`" v-if="pattern">
            <div class="fields">
                <label>Name<input class="form-control" maxlength="512" :value="pattern.name" @change="rename($event.target as HTMLInputElement)" /></label>
                <label>Steps<select class="form-select" aria-label="Steps of the pattern" :value="pattern.division" @change="setDivision(Number(($event.target as HTMLSelectElement).value))">
                    <option v-for="option in divisions" :key="option" :value="option">{{ divisionNames[option] }}</option>
                </select></label>
            </div>
            <p class="hint">Press a step to change it: down, up or nothing. It changes in every bar that uses the pattern.</p>
            <StrumRow :steps="steps" is-editable @toggle="toggle" />
            <form class="assign" @submit.prevent="assignTo()">
                <label>Bars of {{ trackName }}<input class="form-control" aria-label="Bars" placeholder="5, 7-9" v-model="barsText" /></label>
                <button class="btn btn-primary">Use in these bars</button>
                <button type="button" class="btn btn-secondary" @click="duplicate()">Duplicate</button>
                <button type="button" class="btn btn-secondary" @click="remove()">Delete</button>
            </form>
            <p class="problem" role="alert" v-if="problem">{{ problem }}</p>
            <div class="bars">
                <span v-for="(item, i) in assigned" :key="i">
                    Bar {{ item.bar + 1 }}<template v-if='item.status === "pending"'> of the previous score, without a place</template>
                    <button type="button" class="btn btn-sm btn-secondary" :aria-label="`Stop using it in bar ${item.bar + 1}`" @click="release(item)">Remove</button>
                </span>
            </div>
        </div>
        <p class="problem" role="alert" v-else-if="problem">{{ problem }}</p>
    </div>
</template>

<style scoped lang="scss">
.strum-editor {
    width: 680px;
    max-width: calc(100vw - 30px);
    padding: 0 16px 16px;
    color: #d6d6d6;
}

.header {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    justify-content: space-between;
    padding: 12px 0;
    background-color: #32393e;
}

.new,
.fields,
.assign,
.bars {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
    margin-bottom: 10px;
}

.new {
    align-items: center;

    input {
        flex-basis: 100%;
    }
}

ul {
    padding: 0;
    list-style: none;

    li {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 4px;

        .btn {
            max-width: 60%;
            overflow: hidden;
            text-overflow: ellipsis;
        }
    }
}

.editor {
    padding: 12px;
    border-radius: 3px;
    background: #262b2f;
}

.hint {
    color: #b4babf;
}

.assign {
    margin-top: 12px;
}

.bars span {
    padding: 2px 2px 2px 8px;
    border-radius: 3px;
    background: #32393e;
}

.problem {
    color: #ffc46b;
}
</style>
