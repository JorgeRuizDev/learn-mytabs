<script lang="ts">
import { defineComponent, type PropType } from "vue";
import type { GuideStep } from "../practice/strum.ts";

const ORIGINS = { pattern: "from the pattern", score: "written in the score", guess: "by alternation" };
const NAMES = { down: "down", up: "up", none: "no stroke" };

/** The strokes of a bar and where the music is (F28). */
export default defineComponent({
    props: {
        steps: { type: Array as PropType<GuideStep[]>, required: true },
        /** Tell the written strokes from the others */
        isMixed: { type: Boolean, default: false },
        isEditable: { type: Boolean, default: false },
    },
    emits: { toggle: (step: number) => step >= 0 },
    data() {
        return { active: -1 };
    },
    methods: {
        /** Move the cursor, in steps from the start of the bar. It does not render the row again. */
        place(step: number | null) {
            const cursor = this.$refs.cursor as HTMLElement;
            const active = step === null ? -1 : Math.min(Math.floor(step + 1e-6), this.steps.length - 1);
            cursor.hidden = step === null;
            if (step !== null) {
                cursor.style.left = `${Math.min(100, ((step + 0.5) / this.steps.length) * 100)}%`;
            }
            if (active !== this.active) {
                this.active = active;
                (this.$refs.steps as HTMLElement[])[active]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
            }
        },
        describe({ count, stroke, from }: GuideStep, i: number): string {
            return `${count || `Step ${i + 1}`}: ${NAMES[stroke]}${stroke === "none" ? "" : `, ${ORIGINS[from]}`}`;
        },
    },
});
</script>

<template>
    <div class="strum-row">
        <div class="track" :style="{ minWidth: `${steps.length * 34}px` }">
            <div class="cursor" ref="cursor" aria-hidden="true" hidden></div>
            <component
                :is='isEditable ? "button" : "div"'
                v-for="(step, i) in steps"
                :key="i"
                ref="steps"
                class="step"
                :class="[step.stroke, { active: i === active, beat: step.isBeat }]"
                :type='isEditable ? "button" : undefined'
                :role='isEditable ? undefined : "img"'
                :aria-label="describe(step, i)"
                :aria-current="i === active || undefined"
                :title="describe(step, i)"
                @click='isEditable && $emit("toggle", i)'
            >
                <span class="count">{{ step.count }}</span>
                <span class="box">
                    <svg viewBox="0 0 24 24" v-if='step.stroke !== "none"'><path :d='step.stroke === "down" ? "M12 4v16M5 13l7 7 7-7" : "M12 20V4M5 11l7-7 7 7"' /></svg>
                    <i v-else></i>
                    <small v-if='isMixed && step.from === "score" && step.stroke !== "none"'>GP</small>
                </span>
                <span class="pulse"></span>
            </component>
        </div>
    </div>
</template>

<style scoped lang="scss">
$down: #ffb800;
$up: #12d6f0;

.strum-row {
    overflow-x: auto;
    scrollbar-width: thin;
    background: linear-gradient(#0d1528, #050a1a);
}

.track {
    position: relative;
    display: flex;
    // Six strings behind the strokes
    background: repeating-linear-gradient(transparent 0 19px, rgba(150, 170, 200, 0.14) 19px 20px);
}

.step {
    position: relative;
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    align-items: center;
    min-width: 0;
    padding: 8px 0;
    border: 1px solid transparent;
    border-radius: 10px;
    background: none;
    color: white;

    &.active {
        border-color: rgba(255, 184, 0, 0.3);
        background: rgba(255, 184, 0, 0.07);
    }

    &:focus-visible {
        outline: 3px solid #7cb9ff;
        outline-offset: -3px;
    }
}

.count {
    position: relative;
    z-index: 2;
    height: 20px;
    color: #8492a8;
    font: 700 0.85rem/20px ui-monospace, Consolas, monospace;

    .beat & {
        color: white;
    }

    .active & {
        color: $down;
    }
}

.box {
    position: relative;
    display: grid;
    place-items: center;
    width: min(46px, calc(100% - 6px));
    height: 58px;
    border: 1px dashed #344057;
    border-radius: 10px;

    svg {
        // Over the cursor
        z-index: 2;
        width: min(28px, 90%);
        fill: none;
        stroke: currentColor;
        stroke-width: 3;
        stroke-linecap: round;
        stroke-linejoin: round;
    }

    i {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #46536b;
    }

    small {
        position: absolute;
        right: 3px;
        bottom: 1px;
        z-index: 2;
        font-size: 0.6rem;
    }

    .down & {
        border: 2px solid $down;
        background: rgba(255, 184, 0, 0.2);
        color: $down;
    }

    .up & {
        border: 2px solid $up;
        background: rgba(18, 214, 240, 0.18);
        color: $up;
    }
}

.pulse {
    height: 5px;
    margin-top: 6px;

    .beat & {
        width: 12px;
        border-radius: 3px;
        background: #55627a;
    }

    .beat.active & {
        width: 20px;
        background: $down;
    }
}

.cursor {
    position: absolute;
    top: 4px;
    bottom: 4px;
    z-index: 1;
    width: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: $up;
    box-shadow: 0 0 12px rgba(18, 214, 240, 0.7);
    pointer-events: none;

    &::before,
    &::after {
        content: "";
        position: absolute;
        left: -5px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #5cecff;
    }

    &::before {
        top: -3px;
    }

    &::after {
        bottom: -3px;
    }
}
</style>
