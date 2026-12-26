<script lang="ts">
import { defineComponent, type PropType } from "vue";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { FULL_VOLUME, MAX_PAN, type Mixer, panLabel } from "../practice/mixer.ts";
import NumberField from "./NumberField.vue";

/** Track list and mixer. Changes the mixer it is given and says so: the player applies and saves it. */
export default defineComponent({
    components: { FontAwesomeIcon, NumberField },
    props: {
        tracks: { type: Array as PropType<{ id: number; name: string }[]>, required: true },
        selected: { type: Number, required: true },
        mixer: { type: Object as PropType<Mixer>, required: true },
        /** Why the tracks cannot be mixed with this source, empty when they can */
        blocked: { type: String, default: "" },
        master: { type: Number, required: true },
        masterMuted: { type: Boolean, required: true },
        /** Shows the row of the guide of cues */
        hasGuide: { type: Boolean, default: false },
        guideVisible: { type: Boolean, default: false },
        marksVisible: { type: Boolean, default: false },
    },
    emits: ["select", "change", "update:guideVisible", "update:marksVisible", "editCues", "exportMix", "importMix", "update:master", "toggleMasterMute", "close"],
    data() {
        return { FULL_VOLUME, MAX_PAN };
    },
    methods: {
        panLabel,
        setVolume(track: number, value: string | number) {
            this.mixer.setVolume(track, value);
            this.$emit("change");
        },
        setPan(track: number, value: string | number) {
            this.mixer.setPan(track, value);
            this.$emit("change");
        },
        setMetronome(value: string | number) {
            this.mixer.setMetronome(value);
            this.$emit("change");
        },
        setCues(value: string | number) {
            this.mixer.setCues(value);
            this.$emit("change");
        },
        toggleGuideMute() {
            this.mixer.toggleGuideMute();
            this.$emit("change");
        },
        toggleSolo(track: number) {
            this.mixer.toggleSolo(track);
            this.$emit("change");
        },
        toggleMute(track: number) {
            this.mixer.toggleMute(track);
            this.$emit("change");
        },
        reset() {
            this.mixer.reset();
            this.$emit("change");
        },
        valueOf(e: Event): string {
            return (e.target as HTMLInputElement).value;
        },
    },
});
</script>

<template>
    <div class="track-list" role="group" aria-label="Tracks and mix">
        <div class="header">
            <button type="button" class="btn btn-sm btn-secondary reset-mix" @click="reset()">Reset mix</button>
            <template v-if="hasGuide">
                <button type="button" class="btn btn-sm btn-secondary" @click='$emit("exportMix")'>Export mix</button>
                <button type="button" class="btn btn-sm btn-secondary" @click='$emit("importMix")'>Import mix…</button>
            </template>
            <button type="button" class="btn-close btn-close-white close" aria-label="Close" @click='$emit("close")'></button>
        </div>
        <p class="hint blocked" v-if="blocked">Track levels: {{ blocked }}</p>

        <div class="track" v-for="track in tracks" :key="track.id" :class="{ active: selected === track.id }" role="group" :aria-label="track.name">
            <div class="top">
                <button type="button" class="name" :aria-pressed="selected === track.id" @click='$emit("select", track.id)'>{{ track.name }}</button>
                <span class="silent">{{ blocked ? "" : mixer.silentReason(track.id) }}</span>
                <button type="button" class="toggle solo" :disabled="!!blocked" :aria-pressed="mixer.isSolo(track.id)" :class="{ active: mixer.isSolo(track.id) }" @click="toggleSolo(track.id)">
                    Solo
                </button>
                <button type="button" class="toggle mute" :disabled="!!blocked" :aria-pressed="mixer.isMuted(track.id)" :class="{ active: mixer.isMuted(track.id) }" @click="toggleMute(track.id)">
                    Mute
                </button>
            </div>
            <div class="controls">
                <div class="control volume">
                    <span class="label" aria-hidden="true">Volume</span>
                    <input type="range" min="0" :max="FULL_VOLUME" step="1" :aria-label="`Volume slider, ${track.name}`" :disabled="!!blocked" :value="mixer.volumeOf(track.id)"
                        @input="setVolume(track.id, valueOf($event))" />
                    <NumberField
                        class="form-control value"
                        min="0"
                        :max="FULL_VOLUME"
                        step="1"
                        :aria-label="`Volume of ${track.name}`"
                        :disabled="!!blocked"
                        :value="mixer.volumeOf(track.id)"
                        @commit="setVolume(track.id, $event)"
                    />
                    <button type="button" class="btn btn-sm btn-secondary" title="Back to 100 %" :aria-label="`Back to 100 %, ${track.name}`"
                        :disabled="!!blocked || mixer.volumeOf(track.id) === FULL_VOLUME" @click="setVolume(track.id, FULL_VOLUME)">
                        <font-awesome-icon :icon='["fas", "rotate-left"]' />
                    </button>
                </div>
                <div class="control pan">
                    <span class="label" aria-hidden="true">Pan</span>
                    <input
                        type="range"
                        :min="-MAX_PAN"
                        :max="MAX_PAN"
                        step="1"
                        :aria-label="`Pan of ${track.name}`"
                        :aria-valuetext="panLabel(mixer.panOf(track.id))"
                        :disabled="!!blocked"
                        :value="mixer.panOf(track.id)"
                        @input="setPan(track.id, valueOf($event))"
                    />
                    <span class="value">{{ panLabel(mixer.panOf(track.id)) }}</span>
                    <button type="button" class="btn btn-sm btn-secondary" title="Back to the center" :aria-label="`Back to the center, ${track.name}`"
                        :disabled="!!blocked || mixer.panOf(track.id) === 0" @click="setPan(track.id, 0)">
                        <font-awesome-icon :icon='["fas", "rotate-left"]' />
                    </button>
                </div>
            </div>
        </div>

        <div class="track guide" v-if="hasGuide" role="group" aria-label="Guide">
            <div class="top">
                <button type="button" class="name" @click='$emit("editCues")'>Guide of cues</button>
                <button type="button" class="toggle" :aria-pressed="guideVisible" :class="{ active: guideVisible }" @click='$emit("update:guideVisible", !guideVisible)'>Show</button>
                <button type="button" class="toggle" :aria-pressed="marksVisible" :class="{ active: marksVisible }" @click='$emit("update:marksVisible", !marksVisible)'>Marks on the tab</button>
                <button type="button" class="toggle mute" :aria-pressed="mixer.isGuideMuted" :class="{ active: mixer.isGuideMuted }" @click="toggleGuideMute()">Mute</button>
            </div>
            <div class="control">
                <span class="label" aria-hidden="true">Volume</span>
                <input type="range" min="0" :max="FULL_VOLUME" step="1" aria-label="Volume of the cues" :value="mixer.cues" @input="setCues(valueOf($event))" />
                <span class="value">{{ mixer.cues }} %</span>
            </div>
        </div>

        <div class="levels">
            <div class="control">
                <label for="metronomeLevel">Metronome and lead-in</label>
                <input id="metronomeLevel" type="range" min="0" :max="FULL_VOLUME" step="1" :value="mixer.metronome" @input="setMetronome(valueOf($event))" />
                <span class="value">{{ mixer.metronome }} %</span>
            </div>
            <div class="control">
                <label for="masterLevel">Master volume</label>
                <input id="masterLevel" type="range" min="0" :max="FULL_VOLUME" step="1" :value="master" @input='$emit("update:master", valueOf($event))' />
                <span class="value">{{ master }} %</span>
                <button type="button" class="toggle mute-all" :aria-pressed="masterMuted" :class="{ active: masterMuted }" @click='$emit("toggleMasterMute")'>Mute all</button>
            </div>
            <p class="hint">The master volume is for this device. YouTube videos use the volume of their own player.</p>
        </div>
    </div>
</template>

<style scoped lang="scss">
@import "../styles/vars.scss";

$color: #32393e;
$line: 1px solid darken($color, 5%);

.track-list {
    width: 660px;
    max-width: calc(100vw - 30px);
}

.header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;

    .close {
        margin-left: auto;
    }

    background-color: $color;
    border-bottom: $line;
}

.track {
    padding: 8px 14px 10px;
    border-bottom: $line;

    &.active {
        background-color: lighten($color, 8%);
    }
}

.top,
.controls,
.control {
    display: flex;
    align-items: center;
    gap: 8px;
}

.controls {
    flex-wrap: wrap;
    column-gap: 24px;
}

.name {
    flex-grow: 1;
    padding: 8px 0;
    border: 0;
    background: none;
    color: inherit;
    font-weight: bold;
    text-align: left;

    &:hover {
        text-decoration: underline;
    }
}

.silent,
.hint {
    font-size: 0.85rem;
    color: #b4babf;
}

.hint {
    margin: 8px 14px;
}

.toggle {
    padding: 6px 14px;
    white-space: nowrap;
    border: 0;
    border-radius: 3px;
    background-color: lighten($color, 12%);
    color: inherit;

    &:hover:not(:disabled) {
        background-color: lighten($primary, 5%);
    }

    &.active {
        background-color: lighten($primary, 8%);
        color: white;
    }

    &:disabled {
        opacity: 0.5;
    }
}

.control {
    flex: 1 1 280px;

    input[type="range"] {
        flex: 1 1 80px;
        min-width: 80px;
        accent-color: #7cb9ff;
    }

    .value {
        width: 72px;
        flex-shrink: 0;
        text-align: right;
        white-space: nowrap;
    }
}

.label {
    width: 52px;
}

.levels {
    padding: 10px 0;

    .control {
        flex-wrap: wrap;
        padding: 6px 14px;
    }

    label {
        width: 170px;
    }
}

button:focus-visible,
input:focus-visible {
    outline: 3px solid #7cb9ff;
    outline-offset: 1px;
}
</style>
