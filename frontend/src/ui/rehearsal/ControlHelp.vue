<script setup lang="ts">
/** What a control does and its keys. The same is in its description for screen readers. */
defineProps<{ action: string; detail?: string; label: string; shortcut?: string; settingsKey?: string; configurable: boolean }>();
</script>

<template>
    <div class="help" aria-hidden="true">
        <div>{{ action }} <kbd>{{ shortcut || "No shortcut" }}</kbd></div>
        <div v-if="detail"><span>{{ detail }}</span></div>
        <div v-if="configurable">Configure {{ label }} <kbd>{{ settingsKey || "Right-click" }}</kbd></div>
    </div>
</template>

<style scoped lang="scss">
.help {
    display: none;
    position: absolute;
    bottom: calc(100% + var(--help-gap, 8px));
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: min(280px, 85vw);
    padding: 10px 12px;
    background: var(--raised);
    border: 1px solid var(--edge);
    border-radius: 3px;
    pointer-events: none;
    font-size: .82rem;
    line-height: 1.35;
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
        background: var(--surface);
    }
}
</style>
