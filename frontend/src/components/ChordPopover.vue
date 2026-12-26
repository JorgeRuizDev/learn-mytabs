<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { type Fingering, ORIGINS } from "../practice/strum-score.ts";
import ChordDiagram from "./ChordDiagram.vue";

/** Fingering of a chord of the score, next to its name (R75). */
const props = defineProps<{ name: string; fingering: Fingering; button: HTMLElement }>();
const emit = defineEmits<{ close: [] }>();

const box = ref<HTMLElement>();

function place() {
    const rect = props.button.getBoundingClientRect();
    const parent = (box.value!.offsetParent ?? document.body).getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - box.value!.offsetWidth / 2, document.documentElement.clientWidth - box.value!.offsetWidth - 8));
    box.value!.style.left = `${left - parent.left}px`;
    // Over the name, it does not cover the notes or the lyrics
    const height = box.value!.offsetHeight + 4;
    box.value!.style.top = `${(rect.top > height + 8 ? rect.top - height : rect.bottom + 4) - parent.top}px`;
}

function closeOutside({ target }: PointerEvent) {
    // Its own name closes it by itself, and another one replaces it
    if (target instanceof Element && !box.value?.contains(target) && !target.closest(".chord-marks, .toolbar, .corner-dock")) emit("close");
}

onMounted(() => {
    place();
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("resize", place);
});
onBeforeUnmount(() => {
    document.removeEventListener("pointerdown", closeOutside, true);
    window.removeEventListener("resize", place);
});
</script>

<template>
    <div ref="box" class="chord-popover rehearsal-dark" role="region" :aria-label="`Fingering of ${name}`">
        <strong>{{ name }}</strong>
        <template v-if="fingering.origin !== 'none'">
            <ChordDiagram :fingering="fingering" />
            <small>{{ ORIGINS[fingering.origin] }}</small>
        </template>
        <p v-else role="status">Fingering not available</p>
    </div>
</template>

<style scoped lang="scss">
.chord-popover {
    position: absolute;
    z-index: 1002;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 12px 10px;
    border: 1px solid var(--edge);
    border-radius: 3px;
    background: var(--surface);
    color: var(--ink);

    p {
        margin: 6px 0 0;
    }
}
</style>
