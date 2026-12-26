<script setup lang="ts">
import NumberField from "../../components/NumberField.vue";
import type { Panel } from "./controls.ts";

defineProps<{
    panel: Panel;
    speedText: string | number;
    speed: number;
    bpm: string;
    writtenBpm: string;
    loop: { from: number; to: number } | null;
    /** Beats where the loop starts and ends, empty at the edge of a bar */
    loopNotes: { from: string; to: string };
    barCount: number;
    currentBar: number;
    metronomeLevel: number;
    metronomeReason: string;
}>();

defineEmits<{
    close: [];
    "update:speedText": [value: string];
    tidySpeed: [];
    step: [delta: number];
    reset: [];
    edge: [edge: "from" | "to", bar: number];
    level: [value: string];
}>();
</script>

<template>
    <section class="settings-panel">
        <header>
            <strong>{{ panel === "speed" ? "Speed" : panel === "loop" ? "Loop" : "Metronome" }}</strong>
            <button type="button" class="btn-close" aria-label="Close" @click="$emit('close')"></button>
        </header>
        <template v-if="panel === 'speed'">
            <div class="select-percentage">
                <label for="speed">Speed</label>
                <input id="speed" type="number" class="form-control" min="20" max="1000" step="any" :value="speedText"
                    @input="$emit('update:speedText', ($event.target as HTMLInputElement).value)" @change="$emit('tidySpeed')" /> %
            </div>
            <div class="tempo" role="group" aria-label="Tempo">
                <button type="button" class="btn btn-secondary" aria-label="One BPM slower" title="−" @click="$emit('step', -1)">−</button>
                <span class="tempo-value"><strong>{{ bpm }}</strong> BPM <small>written {{ writtenBpm }}</small></span>
                <button type="button" class="btn btn-secondary" aria-label="One BPM faster" title="+" @click="$emit('step', 1)">+</button>
                <button type="button" class="btn btn-secondary" aria-label="Reset the tempo" title="Reset the tempo" :disabled="speed === 100" @click="$emit('reset')">
                    <font-awesome-icon icon="rotate-left" />
                </button>
            </div>
        </template>
        <template v-else-if="panel === 'loop'">
            <div class="loop-bars" v-if="loop" role="group" aria-label="Selected bars">
                <label>First bar
                    <NumberField class="form-control" min="1" :max="loop.to + 1" step="1" :value="loop.from + 1" @commit="$emit('edge', 'from', Number($event) - 1)" />
                    <small v-if="loopNotes.from">from beat {{ loopNotes.from }}</small>
                </label>
                <label>Last bar
                    <NumberField class="form-control" :min="loop.from + 1" :max="barCount" step="1" :value="loop.to + 1" @commit="$emit('edge', 'to', Number($event) - 1)" />
                    <small v-if="loopNotes.to">until beat {{ loopNotes.to }}</small>
                </label>
            </div>
            <p v-else>Select bars on the score or turn on Loop to start at bar {{ currentBar + 1 }}.</p>
            <p>Use Shift + ← or → to adjust the end, and Ctrl + Shift + ← or → to adjust the start.</p>
        </template>
        <template v-else>
            <p v-if="metronomeReason">{{ metronomeReason }}</p>
            <label for="clickLevel">Metronome and lead-in · {{ metronomeLevel }}%</label>
            <input id="clickLevel" type="range" min="0" max="100" :value="metronomeLevel" @input="$emit('level', ($event.target as HTMLInputElement).value)" />
        </template>
    </section>
</template>

<style scoped lang="scss">
.settings-panel {
    padding: 20px;
    header, .select-percentage, .tempo, .loop-bars {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        margin-bottom: 14px;
    }
    header { justify-content: space-between; font-size: 1.1rem; }
    p, small { color: var(--muted); font-size: .88rem; }
    p:last-child { margin-bottom: 0; }
    input[type="range"] { width: 100%; margin-top: 12px; }
    .select-percentage input { width: 100px; }
    .tempo, .loop-bars { flex-wrap: wrap; }
    .tempo-value { text-align: center; min-width: 104px; }
    small { display: block; }
    .loop-bars input { max-width: 95px; margin-top: 6px; }
}
</style>
