<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { BarMap, LoopRange } from "../../practice/bar-map.ts";

const props = defineProps<{
    sections: { name: string; index: number }[];
    /** Written bar of the cursor, zero-based */
    bar: number;
    barCount: number;
    loop: LoopRange | null;
    compact: boolean;
    getMap: () => BarMap;
    getTick: () => number;
}>();
defineEmits<{ section: [index: number]; resize: [] }>();

const place = ref<HTMLElement>();
const mark = ref<HTMLElement>();

/** The song from left to right, in written bars */
const parts = computed(() => {
    const starts = props.sections.filter(({ index }, i, all) => index < props.barCount && all.findIndex((other) => other.index === index) === i);
    const names = (index: number) => props.sections.filter((section) => section.index === index).map(({ name }) => name).join(" · ");
    const list = starts[0]?.index === 0 ? starts : [{ name: "", index: 0 }, ...starts];
    return list.map(({ index }, i) => ({ index, name: names(index), bars: (list[i + 1]?.index ?? props.barCount) - index }));
});
/** By its bars, as the mark. In a row, their margins moved the ones that follow. */
const placeOf = ({ index, bars }: { index: number; bars: number }) => ({ left: `${(index / props.barCount) * 100}%`, width: `${(bars / props.barCount) * 100}%` });
const current = computed(() => parts.value.findLast(({ index }) => index <= props.bar)?.index);

const looped = computed(() => {
    if (!props.loop || !props.barCount) return null;
    const { from, to, start = 0, end } = props.loop;
    const map = props.getMap();
    const inside = (index: number, ticks: number) => {
        const bar = map.first(index);
        return bar ? ticks / (bar.end - bar.start) : 0;
    };
    const left = from + inside(from, start);
    const right = to + (end === undefined ? 1 : inside(to, end));
    return { left: `${(left / props.barCount) * 100}%`, width: `${((right - left) / props.barCount) * 100}%` };
});

let frame = 0;
let last = "";
function follow() {
    frame = requestAnimationFrame(follow);
    const tick = props.getTick();
    const bar = props.getMap().at(tick);
    if (!bar || !props.barCount) return;
    const inside = Math.max(0, Math.min(1, (tick - bar.start) / (bar.end - bar.start)));
    const text = `${bar.index + 1}.${Math.min(bar.numerator, Math.floor(inside * bar.numerator + 0.001) + 1)}`;
    if (text !== last) place.value!.textContent = last = text;
    mark.value!.style.left = `${((bar.index + inside) / props.barCount) * 100}%`;
}
onMounted(follow);
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template>
    <div class="strip">
        <output ref="place" class="place" aria-label="Bar and beat" aria-live="off">1.1</output>
        <div class="song" role="group" aria-label="Sections">
            <template v-for="part in parts" :key="part.index">
                <button v-if="part.name" type="button" :style="placeOf(part)" :class="{ current: part.index === current }" :aria-current="part.index === current || undefined" :title="part.name"
                    @click="$emit('section', part.index)">{{ part.name }}</button>
                <span v-else :style="placeOf(part)"></span>
            </template>
            <i v-if="looped" class="looped" :style="looped"></i>
            <i ref="mark" class="mark"></i>
        </div>
        <button type="button" class="resize" :aria-label="compact ? 'Larger bar' : 'Smaller bar'" :title="compact ? 'Larger bar' : 'Smaller bar'" @click="$emit('resize')">
            <font-awesome-icon :icon="compact ? 'chevron-up' : 'chevron-down'" />
        </button>
    </div>
</template>

<style scoped lang="scss">
.strip {
    display: flex;
    height: var(--strip-height);
    border-bottom: 1px solid var(--line);
}

.place {
    display: grid;
    place-items: center;
    min-width: 70px;
    padding: 0 10px;
    font-size: 1.1rem;
    font-weight: 750;
}

.song {
    position: relative;
    flex: 1;
    min-width: 0;

    > button,
    > span {
        position: absolute;
        top: 0;
        bottom: 0;
        border-left: 1px solid var(--line);
    }
}

button {
    overflow: hidden;
    padding: 0 0 0 min(9px, 20%);
    border: 0;
    background: none;
    color: var(--muted);
    font-size: .8rem;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;

    &:hover,
    &.current {
        color: var(--ink);
    }
    &.current {
        font-weight: 700;
    }
    &:focus-visible {
        outline: 3px solid #8cc9ff;
        outline-offset: -3px;
    }
}

i {
    position: absolute;
    bottom: 0;
    pointer-events: none;
}

.looped {
    height: 5px;
    background: var(--accent);
}

.mark {
    width: 3px;
    height: 13px;
    margin-left: -1px;
    background: #f0563f;
}

.resize {
    flex: none;
    width: 44px;
    padding: 0;
    border-left: 1px solid var(--line);
    color: var(--ink);
    text-align: center;
}
</style>
