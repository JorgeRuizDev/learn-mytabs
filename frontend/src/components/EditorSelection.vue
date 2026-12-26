<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { AlphaTabApi, model } from "@coderline/alphatab";
import type { StrumBook } from "../practice/strum.ts";
import type { Section } from "../practice/gpc-editor.ts";

const props = defineProps<{ api: AlphaTabApi; section: Section; count: number; track: number; book: StrumBook }>();
const emit = defineEmits<{
    select: [bar: number, bars: number[]];
    note: [bar: number, position: number];
    play: [bar: number];
}>();

const layer = ref<HTMLDivElement>();
const current = ref(0);
const anchor = ref(0);
const selected = ref([0]);
const multi = ref(false);
const note = shallowRef<model.Beat>();
let clickTimer: ReturnType<typeof setTimeout>;
const render = ref(0);
const redraw = () => render.value++;
onMounted(() => props.api.postRenderFinished.on(redraw));
onBeforeUnmount(() => {
    clearTimeout(clickTimer);
    props.api.postRenderFinished.off(redraw);
});

const highlights = computed(() => {
    void render.value;
    const lookup = props.api.boundsLookup;
    if (!lookup) return [];
    if (props.section === "youtube") {
        const bounds = note.value && lookup.findBeat(note.value);
        return bounds ? [bounds.visualBounds] : [];
    }
    return selected.value.flatMap((bar) => {
        const bounds = lookup.findMasterBarByIndex(bar);
        return bounds ? [bounds.realBounds] : [];
    });
});

const aliases = computed(() => {
    void render.value;
    if (props.section !== "strumming") return [];
    const names = new Map(props.book.patterns.map(({ id, name }) => [id, name]));
    return props.book.assignments.flatMap(({ bar, track, status, pattern }) => {
        if (track !== props.track || status !== "ok") return [];
        const bounds = props.api.boundsLookup?.findMasterBarByIndex(bar)?.realBounds;
        return bounds ? [{ bar, bounds, name: names.get(pattern) }] : [];
    });
});

const beats = computed(() => props.api.score.tracks[props.track].staves[0].bars.flatMap((bar) =>
    bar.voices.flatMap((voice) => voice.beats.filter((beat) => beat.notes.length > 0))
).sort((a, b) => a.voice.bar.index - b.voice.bar.index || a.displayStart - b.displayStart));

function chooseBeat(beat: model.Beat) {
    note.value = beat;
    const bar = beat.voice.bar;
    const length = bar.masterBar.calculateDuration();
    emit("note", bar.index, length ? Math.max(0, Math.min(1, beat.playbackStart / length)) : 0);
}

function choose(bar: number, extend: boolean, toggle: boolean) {
    if (props.section === "youtube") {
        extend = false;
        toggle = false;
    }
    if (extend) {
        const start = Math.min(anchor.value, bar);
        const end = Math.max(anchor.value, bar);
        const range = Array.from({ length: end - start + 1 }, (_, i) => start + i);
        selected.value = toggle ? [...new Set([...selected.value, ...range])] : range;
    } else {
        anchor.value = bar;
        selected.value = !toggle ? [bar] : selected.value.includes(bar) ? selected.value.filter((i) => i !== bar) : [...selected.value, bar];
    }
    current.value = bar;
    emit("select", bar, selected.value);
}

watch(() => props.section, () => {
    clearTimeout(clickTimer);
    multi.value = false;
    note.value = undefined;
    choose(current.value, false, false);
});

function pick(event: MouseEvent) {
    const rect = layer.value!.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const lookup = props.api.boundsLookup;
    const beat = lookup?.getBeatAtPos(x, y);
    const bar = beat?.voice.bar.index ?? lookup?.staffSystems.flatMap((system) => system.bars).find(({ realBounds: b }) =>
        x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
    )?.index;
    if (props.section === "youtube") {
        clearTimeout(clickTimer);
        if (event.detail === 2 && bar !== undefined) {
            emit("play", bar);
        } else if (beat?.notes.length) {
            // A double-click must not replace the note selected for the next mark.
            clickTimer = setTimeout(() => chooseBeat(beat), 300);
        }
        return;
    }
    if (bar !== undefined) choose(bar, event.shiftKey, event.ctrlKey || event.metaKey || multi.value);
}

function key(event: KeyboardEvent) {
    clearTimeout(clickTimer);
    const { key, shiftKey, ctrlKey, metaKey } = event;
    const toggle = ctrlKey || metaKey;
    if (key === "Escape") {
        note.value = undefined;
        selected.value = [];
        emit("select", current.value, []);
    } else if (props.section !== "youtube" && toggle && key.toLowerCase() === "a") {
        anchor.value = 0;
        choose(props.count - 1, true, false);
    } else if (key === " " && props.section !== "youtube") {
        choose(current.value, false, true);
    } else if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
        const forward = key === "ArrowRight" || key === "ArrowDown";
        const length = props.section === "youtube" ? beats.value.length : props.count;
        if (!length) return;
        const index = props.section === "youtube" ? beats.value.indexOf(note.value!) : current.value;
        const next = key === "Home" ? 0 : key === "End" ? length - 1 : Math.max(0, Math.min(length - 1, index + (forward ? 1 : -1)));
        if (props.section === "youtube") chooseBeat(beats.value[next]);
        else choose(next, shiftKey, toggle);
        const bounds = highlights.value.at(-1);
        if (bounds) {
            const viewport = layer.value!.closest(".score-area")!;
            viewport.scrollTop = Math.max(0, bounds.y - 48);
        }
    } else return;
    event.preventDefault();
}

function toggleMulti() {
    multi.value = !multi.value;
    if (multi.value) {
        selected.value = [];
        emit("select", current.value, []);
    }
}
</script>

<template>
    <div class="selection-tools" v-if="section !== 'youtube'">
        <button class="btn btn-sm" :class="multi ? 'btn-primary' : 'btn-secondary'" :aria-pressed="multi" @click="toggleMulti">Select multiple</button>
        <span>{{ selected.length }} selected</span>
        <button class="btn btn-sm btn-secondary" @click="anchor = 0; choose(count - 1, true, false)">All</button>
        <button class="btn btn-sm btn-secondary" @click="selected = []; emit('select', current, [])">Clear</button>
    </div>
    <div ref="layer" class="selection-layer" tabindex="0" role="group" :aria-label="section === 'youtube' ? 'Select a note' : 'Select bars'" @click="pick" @keydown="key">
        <span v-for="item in aliases" :key="item.bar" class="alias" :title="item.name"
            :style="{ left: item.bounds.x + 'px', top: item.bounds.y + 'px', maxWidth: item.bounds.w + 'px' }">{{ item.name }}</span>
        <i v-for="(bounds, index) in highlights" :key="index" :style="{ left: bounds.x + 'px', top: bounds.y + 'px', width: bounds.w + 'px', height: bounds.h + 'px' }"></i>
    </div>
</template>

<style scoped>
.selection-layer { position: absolute; inset: 0; cursor: pointer; z-index: 4; }
.alias { position: absolute; pointer-events: none; padding: 1px 5px; background: var(--surface); color: var(--ink); font-size: .75rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.selection-layer i { position: absolute; pointer-events: none; background: #3697eb38; outline: 2px solid #3697eb; border-radius: 4px; }
.selection-layer:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.selection-tools { position: sticky; bottom: 0; z-index: 6; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; background: var(--surface); color: var(--ink); }
</style>
