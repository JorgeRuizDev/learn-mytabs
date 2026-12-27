<script setup lang="ts">
import { computed } from "vue";
import { MAX_DELAY_MS } from "../practice/listen-delay.ts";
import type { ListenState, Measure } from "../practice/listen-guide.ts";
import LapSummary from "./LapSummary.vue";
import NumberField from "./NumberField.vue";

/** Input, delay, margins and results of the listening (F20, F22). Holds no state: the listener owns it. */
const props = defineProps<{
    state: ListenState;
    track: string;
    /** The app plays the same track: it cannot be told from the musician without headphones */
    canMute: boolean;
}>();
defineEmits<{
    close: [];
    toggle: [];
    input: [id: string];
    channel: [channel: number];
    measure: [what: Measure];
    cancel: [];
    delay: [ms: number];
    leaks: [leaks: boolean];
    margin: [margins: { ms?: number; cents?: number }];
    mute: [];
    go: [bar: number];
    loop: [bar: number];
}>();

const isOn = computed(() => props.state.status === "on");
const valueOf = (event: Event) => (event.target as HTMLSelectElement).value;
/** From -60 dB to full scale */
const shown = computed(() => Math.max(0, Math.min(100, 100 + (100 / 60) * 20 * Math.log10(Math.max(props.state.level, 1e-6)))));
const signal = computed(() => ({
    silent: "No signal. Play a note, and check the input and its cable.",
    good: "The signal is good.",
    clipping: "Too loud: turn the input down, or notes will be read wrong.",
}[props.state.signal]));
</script>

<template>
    <section class="listen-panel">
        <header>
            <strong>Listen</strong>
            <button type="button" class="btn-close" aria-label="Close" @click="$emit('close')"></button>
        </header>

        <button type="button" class="switch" :aria-pressed="state.status !== 'off'"
            @click="$emit('toggle')">Listen to my instrument <span>{{ state.status === "opening" ? "Opening…" : isOn ? "On" : "Off" }}</span></button>
        <p class="problem" role="alert" v-if="state.problem">{{ state.problem }}</p>
        <p v-if="state.status === 'off'">It compares what you play on “{{ track }}” with the score. The sound stays in this browser: it is not recorded or sent.</p>

        <div class="field" v-if="state.inputs.length">
            <label for="listenInput">Input</label>
            <select id="listenInput" class="form-select" :value="state.inputId" @change="$emit('input', valueOf($event))">
                <option value="">Usual one of the browser</option>
                <option v-for="input in state.inputs" :key="input.id" :value="input.id">{{ input.name }}</option>
            </select>
        </div>

        <template v-if="isOn">
            <div class="field" v-if="state.channels > 1">
                <label for="listenChannel">Channel</label>
                <select id="listenChannel" class="form-select" :value="state.channel" @change="$emit('channel', Number(valueOf($event)))">
                    <option :value="0">1 · left</option>
                    <option :value="1">2 · right</option>
                </select>
            </div>
            <div class="meter" :class="state.signal" role="meter" aria-label="Level of the input" aria-valuemin="0" aria-valuemax="100"
                :aria-valuenow="Math.round(shown)"><i :style="{ width: shown + '%' }"></i></div>
            <p class="signal" role="status">{{ signal }}</p>

            <div class="delay" role="group" aria-label="Delay of the equipment">
                <p class="needed"
                    v-if="!state.equipment">Before judging, the delay of this input and output has to be known. Turn the volume up, or put the headphones on the microphone, and measure it. With a guitar on a cable, which hears no clicks, play along with them.</p>
                <button type="button" class="btn w-100" :class="state.equipment ? 'btn-secondary' : 'btn-primary'" :disabled="!!state.measuring" @click="$emit('measure', 'delay')">
                    {{ state.measuring === "delay" ? "Listening to the clicks…" : state.equipment ? "Measure the delay again" : "Measure the delay" }}
                </button>
                <button type="button" class="btn btn-secondary w-100 by-playing" :disabled="!!state.measuring && state.measuring !== 'play'"
                    @click="state.measuring === 'play' ? $emit('cancel') : $emit('measure', 'play')">
                    {{ state.measuring === "play" ? "Stop" : "Measure it playing" }}
                </button>
                <p v-if="state.measuring === 'play'" class="prompt" role="status">{{ state.prompt }}</p>
                <p v-else>After 4 clicks, play one open string with each of the next 12.</p>
                <div class="field">
                    <label for="listenDelay">Delay (ms)</label>
                    <NumberField id="listenDelay" class="form-control" min="0" :max="MAX_DELAY_MS" step="1" :value="state.equipment?.delayMs ?? 0" @commit="$emit('delay', Number($event))" />
                </div>
            </div>
            <template v-if="state.equipment">
                <button type="button" class="switch" :aria-pressed="state.equipment.leaks"
                    @click="$emit('leaks', !state.equipment.leaks)">The input hears the app <span>{{ state.equipment.leaks ? "Yes" : "No" }}</span></button>
                <p v-if="state.equipment.leaks">With speakers, a note is only judged when the app is not playing the same one. Headphones let everything be judged.</p>
                <div class="actions">
                    <button type="button" class="btn btn-sm btn-secondary" :disabled="!!state.measuring"
                        @click="$emit('measure', 'leak')">{{ state.measuring === "leak" ? "Checking…" : "Check with headphones on" }}</button>
                    <button type="button" class="btn btn-sm btn-secondary" v-if="canMute" @click="$emit('mute')">Mute “{{ track }}”</button>
                </div>
            </template>
            <p role="status" v-if="state.notice">{{ state.notice }}</p>
        </template>

        <details>
            <summary>Margins</summary>
            <div class="field">
                <label for="listenMs">In time up to (± ms)</label>
                <NumberField id="listenMs" class="form-control" min="10" max="120" step="5" :value="state.margins.ms" @commit="$emit('margin', { ms: Number($event) })" />
            </div>
            <div class="field">
                <label for="listenCents">In tune up to (± cents)</label>
                <NumberField id="listenCents" class="form-control" min="5" max="50" step="5" :value="state.margins.cents" @commit="$emit('margin', { cents: Number($event) })" />
            </div>
        </details>

        <LapSummary :laps="state.laps" @go="$emit('go', $event)" @loop="$emit('loop', $event)" />
    </section>
</template>

<style scoped lang="scss">
@use "../ui/rehearsal/panel";

.problem,
.needed {
    color: #f0c36d;
}

.field {
    margin-top: 12px;
}

.meter {
    height: 12px;
    border-radius: 2px;
    background: var(--raised);
    overflow: hidden;

    i {
        display: block;
        height: 100%;
        background: var(--accent);
    }
    &.clipping i {
        background: #e4432f;
    }
}

.signal {
    margin: 6px 0 12px;
}

.needed {
    margin: 0 0 10px;
}

.by-playing {
    margin: 8px 0 6px;
}

.prompt {
    color: var(--ink);
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
}

details {
    margin-top: 14px;

    summary {
        min-height: 32px;
    }
}
</style>
