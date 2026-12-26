<script setup lang="ts">
import { computed } from "vue";
import type { Control } from "./controls.ts";

const props = defineProps<{ control: Control; expanded: boolean }>();
const emit = defineEmits<{ activate: []; configure: [] }>();
const toggle = computed(() => props.control.pressed !== undefined);
const configurable = computed(() => toggle.value && !!props.control.panel);
function contextMenu(event: MouseEvent) {
    if (!configurable.value) return;
    event.preventDefault();
    emit("configure");
}
const action = computed(() => {
    const { pressed, label, reason } = props.control;
    if (reason) return reason;
    if (!toggle.value) return props.control.detail ? label + " · " + props.control.detail : label;
    return (pressed ? "Turn off " : "Turn on ") + label.toLowerCase();
});
</script>

<template>
    <div class="control" :class="{ configurable }">
        <button
            type="button"
            class="button"
            :class="{ active: control.pressed, disabled: control.reason, expanded, primary: control.command === 'play' }"
            :aria-label="control.label"
            :aria-pressed="control.pressed"
            :aria-expanded="!toggle && control.panel ? expanded : undefined"
            :aria-disabled="control.reason ? true : undefined"
            :aria-description="action + ' · ' + (control.shortcut || 'No shortcut') + (control.settingsKey ? ' · Configure ' + control.label + ' · ' + control.settingsKey : '')"
            @click="$emit('activate')"
            @contextmenu="contextMenu"
        >
            <font-awesome-icon class="icon" :icon="control.icon" />
            <span class="caption">{{ control.caption || control.label }}</span>
            <span v-if="control.detail" class="detail">{{ control.detail }}</span>
            <span v-if="control.badge" class="badge-value">{{ control.badge }}</span>
            <font-awesome-icon v-else-if="control.pressed" class="check" icon="check" />
        </button>
        <button
            v-if="configurable"
            class="configure"
            type="button"
            :aria-label="'Configure ' + control.label"
            :aria-expanded="expanded"
            @click="$emit('configure')"
        ><font-awesome-icon icon="ellipsis" /></button>
        <div class="help" aria-hidden="true">
            <div>{{ action }} <kbd>{{ control.shortcut || "No shortcut" }}</kbd></div>
            <div v-if="toggle && control.detail"><span>{{ control.detail }}</span></div>
            <div v-if="configurable">Configure {{ control.label }} <kbd>{{ control.settingsKey }}</kbd></div>
        </div>
    </div>
</template>

<style scoped lang="scss">
.control {
    position: relative;
    display: flex;
    min-width: 0;
    align-items: center;
    justify-content: center;
}

button {
    border: 1px solid transparent;
    border-radius: 9px;
    background: transparent;
    color: var(--ink);
}

.button {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    width: var(--button-width);
    height: 56px;
    padding: 4px 0;
    font-size: .64rem;
    font-weight: 550;
    line-height: 1.2;
    white-space: nowrap;
    transition: background .15s, color .15s;

    &:hover,
    &.expanded {
        background: var(--raised);
        border-color: var(--edge);
    }
    &.active {
        color: var(--accent);
        background: var(--soft-accent);
        border-color: #785834;
    }
    &.disabled {
        color: var(--muted);
    }
    &.primary {
        background: var(--accent);
        color: #201608;
        width: 88px;
        font-size: .8rem;
        font-weight: 700;
    }
    &.primary:hover {
        background: #ffd48e;
    }
}

.icon {
    flex-shrink: 0;
    width: 28px;
    height: 25px;
}
.caption,
.detail {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
}
.detail {
    display: none;
    color: var(--muted);
    font-size: .73rem;
}
.check,
.badge-value {
    position: absolute;
    top: 4px;
    right: 4px;
    font-size: .6rem;
}
.badge-value {
    color: var(--accent);
    font-weight: 700;
}
.configure {
    position: absolute;
    top: -20px;
    right: 2px;
    display: grid;
    place-items: center;
    width: 32px;
    height: 24px;
    background: var(--raised);
    border-color: #515967;
    visibility: hidden;
    z-index: 1;

    &:hover,
    &:focus-visible {
        color: var(--accent);
    }
}

.help {
    display: none;
    position: absolute;
    bottom: calc(100% + 28px);
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: min(280px, 85vw);
    padding: 10px 12px;
    background: #272b35;
    border: 1px solid #494f5b;
    box-shadow: 0 8px 24px #0005;
    border-radius: 10px;
    pointer-events: none;
    font-size: .82rem;
    color: var(--ink);
    z-index: 2;

    div {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
    }
    div + div {
        margin-top: 6px;
    }
    kbd {
        white-space: nowrap;
        color: var(--accent);
        background: #16181d;
    }
}

.control:focus-within .configure,
.control:hover .configure {
    visibility: visible;
}
.control:has(:focus-visible) .help,
.control:hover .help {
    display: block;
}
.control:has(.expanded) .help {
    display: none;
}

@media (any-pointer: coarse) {
    .configure {
        position: static;
        visibility: visible;
        width: 36px;
        height: 40px;
    }
    .control:hover .help {
        display: none;
    }
}
</style>
