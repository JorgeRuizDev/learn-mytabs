<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { actionKeys, settingsKeys } from "../../practice/shortcuts.ts";
import ControlButton from "./ControlButton.vue";
import type { Command, Control, Panel, ToolbarState } from "./controls.ts";

const props = defineProps<{ state: ToolbarState; panel: Panel | null }>();
const emit = defineEmits<{
    command: [command: Command];
    section: [index: number];
    "update:panel": [panel: Panel | null];
}>();

const bar = ref<HTMLElement>();
const popup = ref<HTMLElement>();
const narrow = ref(false);
const touch = window.matchMedia("(any-pointer: coarse)");
const compact = computed(() => narrow.value || props.state.compact);
const transport = computed<Control[]>(() => [
    { label: props.state.track, detail: props.state.instrument, panel: "track", icon: "sliders" },
    { label: "Return to the start", command: "start", caption: "Start", icon: "backward-step", shortcut: actionKeys.start },
    ...(props.state.selected ? [{ label: "Restart", command: "restart" as const, icon: "rotate-left" }] : []),
    {
        label: props.state.counting ? "Cancel" : props.state.playing ? "Pause" : "Play",
        command: "play",
        icon: props.state.counting ? "xmark" : props.state.playing ? "pause" : "play",
        shortcut: actionKeys.play,
    },
]);

const tools = computed<Control[]>(() => {
    const s = props.state;
    const transposed = s.transpose ? (s.transpose > 0 ? "+" : "") + s.transpose : "";
    const controls: Control[] = [
        { label: "Audio", panel: "audio", icon: "headphones" },
        { label: "Speed", icon: "gauge", badge: s.speed === "100" ? "" : s.speed + "%", detail: s.speed + "% · " + s.bpm + " BPM", panel: "speed", shortcut: actionKeys.speed, settingsKey: settingsKeys.speed },
        { label: "Loop", icon: "repeat", command: "loop", panel: "loop", pressed: s.loop, shortcut: actionKeys.loop, settingsKey: settingsKeys.loop },
        { label: "Transpose", icon: "arrow-up-wide-short", panel: "transpose", badge: transposed, detail: transposed },
        { label: "Solo", icon: "volume-high", command: "solo", pressed: s.solo, reason: s.mixReason },
        { label: "Mute", icon: "volume-xmark", command: "mute", pressed: s.mute, reason: s.mixReason },
        { label: "Count in", icon: "stopwatch", detail: s.countInLaps, command: "countIn", panel: "countIn", pressed: s.countIn, shortcut: actionKeys.countIn, settingsKey: settingsKeys.countIn },
        { label: "Metronome", icon: "drum", command: "metronome", panel: "metronome", pressed: s.metronome, reason: s.metronomeReason, shortcut: actionKeys.metronome, settingsKey: settingsKeys.metronome },
        { label: "Options", panel: "practice", icon: "gear" },
    ];
    if (s.hasCues) {
        controls.push(
            { label: "Cues", panel: "cues", icon: "comment" },
            { label: "Strumming", command: "strumming", pressed: s.strumming, icon: "guitar" },
        );
    }
    if (s.ready) controls.push({ label: "View", panel: "view", icon: "eye" });
    if (s.canEdit) controls.push({ label: "Edit", command: "edit", icon: "pen" });
    return controls;
});

function activate(control: Control) {
    if (control.command) {
        if (props.panel === "more") emit("update:panel", null);
        emit("command", control.command);
    } else if (control.panel) open(control.panel);
}

function open(panel: Panel) {
    emit("update:panel", props.panel === panel ? null : panel);
}

function anchor(panel: Panel) {
    const key = panel === "sync" ? "audio" : panel;
    const button = bar.value?.querySelector<HTMLElement>('[data-control="' + key + '"] .button');
    if (button?.offsetWidth && !button.closest(".in-more")) return button;
    return bar.value?.querySelector<HTMLElement>(".more-button .button");
}

function place() {
    const box = popup.value;
    if (!box || !props.panel) return;
    const button = anchor(props.panel);
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const available = document.documentElement.clientWidth;
    const left = rect.left + (rect.width - box.offsetWidth) / 2;
    box.style.left = Math.max(8, Math.min(left, available - box.offsetWidth - 8)) + "px";
}

function resize() {
    narrow.value = window.innerWidth < (touch.matches ? 1550 : props.state.hasCues ? 1280 : 1180);
    nextTick(place);
}

function closeOutside(event: PointerEvent) {
    if (!props.panel || !(event.target instanceof Element)) return;
    // Their bar is chosen on the score, so they stay until closed
    if (props.panel === "cues" || props.panel === "strum") return;
    if (popup.value?.contains(event.target) || bar.value?.contains(event.target) && event.target.closest(".control, .in-more")) return;
    emit("update:panel", null);
}

function closeWithFocus() {
    if (!props.panel) return;
    const trigger = anchor(props.panel);
    emit("update:panel", null);
    nextTick(() => trigger?.focus({ preventScroll: true }));
}

watch(() => props.panel, async (panel) => {
    if (!panel) return;
    await nextTick();
    if (props.panel !== panel) return;
    place();
    if (panel === "more") bar.value?.querySelector<HTMLElement>(".in-more .button")?.focus({ preventScroll: true });
    else popup.value?.focus({ preventScroll: true });
});

watch(() => props.state.hasCues, resize);
watch([compact, () => props.state.video], () => {
    if (!compact.value && props.panel === "more") emit("update:panel", null);
    nextTick(place);
});
onMounted(() => {
    resize();
    window.addEventListener("resize", resize);
    document.addEventListener("pointerdown", closeOutside, true);
});
onBeforeUnmount(() => {
    window.removeEventListener("resize", resize);
    document.removeEventListener("pointerdown", closeOutside, true);
});
defineExpose({ closeWithFocus });
</script>

<template>
    <div ref="bar" class="toolbar" :class="{ compact, video: state.video }" aria-label="Rehearsal controls" role="group">
        <div class="transport">
            <ControlButton
                v-for="control in transport" :key="control.command || control.panel"
                :data-control="control.command || control.panel"
                :class="{ 'track-selector': control.panel === 'track' }"
                :control="control" :expanded="panel === control.panel && !!panel"
                @activate="activate(control)"
            />
        </div>

        <div class="tools" v-if="!compact || panel === 'more'" :role="compact ? 'dialog' : undefined" :aria-label="compact ? 'More controls' : undefined" :class="{ 'in-more': compact }">
            <ControlButton
                v-for="control in tools" :key="control.command || control.panel"
                :data-control="control.panel || control.command"
                :control="control"
                :class="{ 'audio-selector': control.panel === 'audio', 'practice-button': control.panel === 'practice', metronome: control.panel === 'metronome' }"
                :expanded="!!panel && panel === control.panel"
                @activate="activate(control)" @configure="open(control.panel!)"
            />
            <select v-if="state.sections.length" class="form-select section-select" aria-label="Go to section" :value="state.section"
                @change="emit('section', Number(($event.target as HTMLSelectElement).value)); ($event.target as HTMLSelectElement).blur()">
                <option value="" disabled>Section</option>
                <option v-for="section in state.sections" :key="section.index + section.name" :value="section.index">{{ section.name }}</option>
            </select>
        </div>
        <ControlButton v-if="compact" class="more-button" data-control="more" :control="{ label: 'More', panel: 'more', icon: 'ellipsis' }"
            :expanded="panel === 'more'" @activate="open('more')" />

        <div v-if="panel && panel !== 'more'" ref="popup" class="popup" :class="panel" tabindex="-1" role="dialog"
            :aria-label="tools.find(c => c.panel === panel)?.label || (panel === 'track' ? 'Tracks and mix' : panel === 'strum' ? 'Strumming patterns' : 'Sync marks')">
            <slot />
        </div>
        <slot name="media" />
    </div>
</template>

<style scoped lang="scss">
.toolbar {
    // Every button but the track and Play has this width
    --button-width: 59px;
    position: fixed;
    bottom: 0;
    left: 0;
    width: 100%;
    height: var(--bar-height);
    padding: 0 14px;
    display: flex;
    gap: 12px;
    align-items: center;
    background: #191c23;
    color: var(--ink);
    border-top: 1px solid var(--edge);
    box-shadow: 0 -4px 20px #0002;
    z-index: 1003;
}

.transport,
.tools {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
}

.transport {
    flex: 1 1 0;
}
.tools {
    flex: none;
}
.track-selector {
    flex: 1;
    min-width: 115px;
    max-width: 320px;
    :deep(.button) {
        justify-content: flex-start;
        background: var(--raised);
        width: 100%;
        padding: 4px 12px;
        font-size: .85rem;
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        grid-template-rows: auto auto;
        gap: 0 12px;
        align-content: center;
        justify-items: start;
        text-align: left;
        line-height: 1.24;
    }
    :deep(svg) {
        grid-row: 1 / -1;
    }
    :deep(.detail) {
        display: block;
        grid-column: 2;
        font-weight: 400;
        font-size: .73rem;
    }
    :deep(.help) {
        left: 0;
        transform: none;
    }
}

[data-control="edit"] :deep(.help),
[data-control="view"] :deep(.help),
.more-button :deep(.help) {
    left: auto;
    right: 0;
    transform: none;
}

.section-select {
    width: 100px;
    margin-left: 4px;
    font-size: .8rem;
}
.popup,
.in-more {
    position: absolute;
    bottom: calc(100% + 8px);
    width: min(410px, calc(100vw - 16px));
    max-height: calc(100dvh - var(--bar-height) - 16px);
    overflow: auto;
    overscroll-behavior: contain;
    border: 1px solid #424751;
    background: var(--surface);
    border-radius: 15px;
    box-shadow: 0 12px 50px #0007;
    outline: none;
    z-index: 3;
}

.popup.speed {
    width: min(340px, calc(100vw - 16px));
}
.popup.track,
.popup.strum {
    width: min(660px, calc(100vw - 16px));
}
.popup.sync,
.popup.cues {
    width: min(480px, calc(100vw - 16px));
}

.in-more {
    right: 8px;
    padding: 12px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    .section-select {
        width: 100%;
        margin-left: 0;
        grid-column: 1 / -1;
    }
    :deep(.control) {
        justify-content: flex-start;
    }
    :deep(.button) {
        flex: 1;
        min-width: 0;
        height: 48px;
        padding: 4px 12px;
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        align-content: center;
        justify-items: start;
        gap: 0 10px;
        font-size: .85rem;
        background: var(--raised);
    }
    :deep(.configure) {
        position: static;
        visibility: visible;
        width: 34px;
        height: 42px;
    }
    :deep(.icon) { grid-row: 1 / span 2; }
    :deep(.caption:nth-last-child(1)),
    :deep(.caption:has(+ .check)) { grid-row: 1 / span 2; }
    :deep(.detail) { display: block; grid-column: 2; }
    :deep(.badge-value) { display: none; }
    :deep(.help) { display: none; }
}

@media (min-width: 1440px) {
    .toolbar { --button-width: 66px; }
    .control:not([data-control="track"], [data-control="play"]) :deep(.button) { font-size: .69rem; }
}

@media (min-width: 1680px) {
    .toolbar { --button-width: 72px; }
}

@media (max-width: 650px) {
    .toolbar {
        --button-width: 52px;
        padding: 0 8px;
        gap: 4px;
    }
    .track-selector { min-width: 72px; }
    [data-control="play"] :deep(.button) { width: 70px; }
    .in-more { gap: 6px; padding: 10px; }
}

@media (max-width: 380px) {
    .toolbar { --button-width: 44px; }
    .track-selector { min-width: 50px; }
    .track-selector :deep(.button) { padding-inline: 6px; gap: 0 4px; }
    .in-more { grid-template-columns: 1fr; }
}

.video {
    .popup,
    .in-more {
        bottom: calc(100% + var(--video-height) + 8px);
        max-height: calc(100dvh - var(--bar-height) - var(--video-height) - 16px);
    }
    :deep(.help) {
        bottom: calc(100% + var(--video-height) + 28px);
    }
}
</style>
