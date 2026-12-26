<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

/** A corner over the bar for the strumming guide and, under it, the video. Nothing goes over the video (N13). */
defineProps<{ side: "right" | "left"; empty: boolean }>();
const emit = defineEmits<{ height: [pixels: number]; move: [] }>();

const dock = ref<HTMLElement>();
const size = new ResizeObserver(() => emit("height", dock.value?.offsetHeight ?? 0));
onMounted(() => size.observe(dock.value!));
onBeforeUnmount(() => size.disconnect());
</script>

<template>
    <div ref="dock" class="corner-dock rehearsal-dark" :class="[side, { empty }]">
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

    &.right {
        right: 0;
    }
    &.left {
        left: 0;
        align-items: flex-start;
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
