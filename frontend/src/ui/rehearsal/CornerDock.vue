<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

/**
 * A corner over the bar for the strumming guide and the video: side by side, with the video at the edge,
 * or the video under the guide where both do not fit. Nothing goes over the video (N13).
 */
defineProps<{ side: "right" | "left"; empty: boolean; hasBoth: boolean }>();
const emit = defineEmits<{ height: [pixels: number]; move: [] }>();

const dock = ref<HTMLElement>();
const size = new ResizeObserver(() => emit("height", dock.value?.offsetHeight ?? 0));
onMounted(() => size.observe(dock.value!));
onBeforeUnmount(() => size.disconnect());
</script>

<template>
    <div ref="dock" class="corner-dock rehearsal-dark" :class="[side, { empty, both: hasBoth }]">
        <button v-if="!empty" type="button" class="move" :aria-label="side === 'right' ? 'Move to the left corner' : 'Move to the right corner'"
            :title="side === 'right' ? 'Move to the left corner' : 'Move to the right corner'" @click="$emit('move')"><font-awesome-icon icon="arrow-right-arrow-left" /></button>
        <slot />
    </div>
</template>

<style scoped lang="scss">
.corner-dock {
    position: fixed;
    bottom: var(--bar-height);
    z-index: 1002;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    max-width: 100vw;
    max-height: calc(100dvh - var(--bar-height));

    // Keep the video at its full size. On a short screen the guides share
    // the remaining space and scroll independently of the player.
    :deep(.guides:has(.pitch-guide)) {
        min-height: 0;
        overflow-y: auto;
        scrollbar-width: thin;
    }

    .move,
    :deep(.player-container) {
        flex: none;
    }

    &.right {
        right: 0;
    }
    &.left {
        left: 0;
        align-items: flex-start;
    }
}

// The guide is up to 640 pixels wide and the video 356. Tab.vue raises the notices from the same width.
@media (min-width: 1020px) {
    .corner-dock.both {
        flex-direction: row;
        align-items: flex-end;

        &.left {
            flex-direction: row-reverse;
        }

        .move {
            position: absolute;
            bottom: 100%;
        }
        &.right .move {
            right: 0;
        }
        &.left .move {
            left: 0;
        }
    }
}

.move {
    width: 40px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--edge);
    border-bottom: 0;
    background: var(--surface);
    color: var(--ink);

    &:hover {
        background: var(--raised);
    }
}
</style>
