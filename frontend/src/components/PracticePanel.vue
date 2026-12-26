<script lang="ts">
import { defineComponent, type PropType } from "vue";
import { clampCountInBars, COUNT_IN_CLICKS, type CountInPlan, type CountInSettings, MAX_COUNT_IN_BARS, readCountInClicks } from "../count-in.ts";
import { MAX_LATENCY_MS } from "../practice/cursor-delay.ts";
import { formatNumber } from "../practice/speed.ts";
import { SHORTCUT_HELP } from "../practice/shortcuts.ts";
import NumberField from "./NumberField.vue";

export const MAX_TRANSPOSE = 12;

/** Practice options that do not fit in the toolbar. Holds no state: the player owns it. */
export default defineComponent({
    components: { NumberField },
    props: {
        section: { type: String, default: "practice" },
        countIn: { type: Object as PropType<CountInSettings>, required: true },
        /** The count-in the next start would play, null when it is off */
        plan: { type: Object as PropType<CountInPlan | null>, default: null },
        transpose: { type: Number, required: true },
        /** Why transposing is not possible with this source, empty when it is */
        transposeBlocked: { type: String, default: "" },
        latency: { type: Number, required: true },
    },
    emits: ["update:countIn", "update:transpose", "update:latency", "close"],
    data() {
        return { COUNT_IN_CLICKS, MAX_COUNT_IN_BARS, MAX_LATENCY_MS, MAX_TRANSPOSE, SHORTCUT_HELP };
    },
    computed: {
        preview(): string {
            if (!this.plan) {
                return "Off. Playback starts right away, also between laps.";
            }
            const { bars, beats, durationMs } = this.plan;
            const accents = beats.flatMap((beat, i) => (beat.accent ? [i + 1] : []));
            return `${bars} ${bars === 1 ? "bar" : "bars"} · ${beats.length} clicks · ${formatNumber(durationMs / 1000)} s · accent on ${accents.join(", ")}`;
        },
    },
    methods: {
        updateCountIn(change: Partial<CountInSettings>) {
            this.$emit("update:countIn", { ...this.countIn, ...change });
        },
        /** Zero turns it off and keeps the last value for the quick toggle */
        setBars(value: string) {
            this.updateCountIn(Number(value) <= 0 ? { enabled: false } : { enabled: true, bars: clampCountInBars(value) });
        },
        setClicks(event: Event) {
            this.updateCountIn({ clicks: readCountInClicks((event.target as HTMLSelectElement).value) });
        },
        setLapBars(value: string) {
            this.updateCountIn({ lapBars: clampCountInBars(value) });
        },
        setTranspose(value: number) {
            this.$emit("update:transpose", Math.max(-MAX_TRANSPOSE, Math.min(MAX_TRANSPOSE, value)));
        },
    },
});
</script>

<template>
    <div class="practice-panel" role="dialog" aria-label="Practice options">
        <div class="header">
            <strong>{{ section === "countIn" ? "Count in" : section === "transpose" ? "Transpose" : "Practice options" }}</strong>
            <button type="button" class="btn-close" aria-label="Close" @click='$emit("close")'></button>
        </div>

        <fieldset v-if="section !== 'transpose'">
            <legend>Lead-in</legend>
            <div class="field">
                <label for="countInBars">Bars before starting</label>
                <NumberField id="countInBars" class="form-control" min="0" :max="MAX_COUNT_IN_BARS" step="1" :value="countIn.enabled ? countIn.bars : 0" @commit="setBars" />
            </div>
            <div class="field">
                <label for="countInClicks">Clicks per bar</label>
                <select id="countInClicks" class="form-select" :value="countIn.clicks" @change="setClicks">
                    <option :value="0">One per beat</option>
                    <option v-for="n in COUNT_IN_CLICKS" :key="n" :value="n">{{ n }}</option>
                </select>
            </div>
            <div class="field">
                <label for="lapMode">On every lap of the loop</label>
                <select id="lapMode" class="form-select" :value="countIn.lapMode" :disabled="!countIn.enabled"
                    @change="updateCountIn({ lapMode: ($event.target as HTMLSelectElement).value as CountInSettings['lapMode'] })">
                    <option value="none">Do not count again</option>
                    <option value="same">Same as the start</option>
                    <option value="custom">Count other bars</option>
                </select>
            </div>
            <div class="field" v-if='countIn.lapMode === "custom"'>
                <label for="lapBars">Bars before each lap</label>
                <NumberField id="lapBars" class="form-control" min="1" :max="MAX_COUNT_IN_BARS" step="1" :value="countIn.lapBars" :disabled="!countIn.enabled" @commit="setLapBars" />
            </div>
            <div class="form-check">
                <input id="countInSubdivide" type="checkbox" class="form-check-input" :checked="countIn.subdivide" :disabled="countIn.clicks > 0"
                    @change="updateCountIn({ subdivide: ($event.target as HTMLInputElement).checked })" />
                <label for="countInSubdivide" class="form-check-label">Count every eighth in 6/8, 9/8 and 12/8</label>
            </div>
            <p class="hint count-in-preview">{{ preview }}</p>
        </fieldset>

        <fieldset v-if="section !== 'countIn'">
            <legend>Sound</legend>
            <div class="field">
                <span id="transposeLabel">Transpose what you hear</span>
                <div class="stepper" role="group" aria-labelledby="transposeLabel">
                    <button type="button" class="btn btn-secondary" aria-label="One semitone down" :disabled="!!transposeBlocked || transpose <= -MAX_TRANSPOSE"
                        @click="setTranspose(transpose - 1)">−</button>
                    <output class="transpose-value">{{ transpose > 0 ? "+" : "" }}{{ transpose }}</output>
                    <button type="button" class="btn btn-secondary" aria-label="One semitone up" :disabled="!!transposeBlocked || transpose >= MAX_TRANSPOSE"
                        @click="setTranspose(transpose + 1)">+</button>
                    <button type="button" class="btn btn-secondary" :disabled="transpose === 0" @click="setTranspose(0)">Reset</button>
                </div>
            </div>
            <p class="hint">{{ transposeBlocked || "In semitones. The tab stays as written and drums do not change." }}</p>
            <template v-if="section === 'practice'">
                <div class="field">
                    <label for="audioLatency">Audio delay (ms)</label>
                    <NumberField
                        id="audioLatency"
                        class="form-control"
                        min="0"
                        :max="MAX_LATENCY_MS"
                        step="5"
                        :value="latency"
                        @commit='$emit("update:latency", $event)'
                    />
                </div>
                <p class="hint">Raise it if the cursor runs ahead of the sound, as with wireless headphones. Only for this device.</p>
            </template>
        </fieldset>

        <details v-if="section === 'practice'">
            <summary>Keyboard shortcuts</summary>
            <dl>
                <template v-for="item in SHORTCUT_HELP" :key="item.keys">
                    <dt>{{ item.keys }}</dt>
                    <dd>{{ item.label }}</dd>
                </template>
            </dl>
        </details>
    </div>
</template>

<style scoped lang="scss">
.practice-panel {
    padding: 20px;
}

.header {
    display: flex;
    justify-content: space-between;
    margin-bottom: 12px;
}

fieldset {
    margin-bottom: 14px;
}

legend {
    font-size: 1rem;
    font-weight: bold;
}

.field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 8px;

    .form-control {
        width: 90px;
    }

    .form-select {
        width: 190px;
    }
}

.stepper {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;

    output {
        min-width: 32px;
        text-align: center;
    }
}

.hint {
    font-size: 0.85rem;
    color: #b4babf;
    margin: 6px 0 12px;
}

dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 14px;
    margin: 10px 0 0;
}

dt {
    white-space: nowrap;
}

dd {
    margin: 0;
}
</style>
