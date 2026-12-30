<script setup lang="ts">
import { useRoute } from "vue-router";
import { Notifications } from "@kyvg/vue3-notification";
import { computed, defineAsyncComponent, ref } from "vue";
import TabDropZone from "../components/TabDropZone.vue";
import { tuner } from "../tuner/state.ts";

const Tuner = defineAsyncComponent(() => import("../components/Tuner.vue"));
const route = useRoute();

// @ts-ignore
const version = ref(appVersion);
const hideFooter = computed(() => route.meta?.hideFooter);
// Updating the descriptive song slug must not reload the player.
const viewKey = computed(() => route.name === "editor" ? route.path : route.name === "tab"
    ? route.fullPath.replace(route.path, `/tab/${route.params.id}`) : route.fullPath);
</script>

<template>
    <div>
        <!-- Add :key to disable vue router re-use the same component -->
        <router-view :key="viewKey" />

        <footer v-if="!hideFooter" class="my-5">
            Learn MyTabs · fork of It's MyTabs
            <span class="version me-3">{{ version }}</span>
            <a href="https://github.com/louislam/its-mytabs" target="_blank">GitHub</a>
        </footer>

        <TabDropZone />

        <Tuner v-if="tuner.isOpen" />

        <!-- The rehearsal bar is at the bottom, and nothing goes over it -->
        <notifications :position="route.path.startsWith('/tab/') ? 'top center' : 'bottom right'" />
    </div>
</template>

<style lang="scss" scoped>
@import "../styles/vars.scss";

footer {
    text-align: center;
    opacity: .8;
    font-size: 0.9rem;
    color: var(--muted);

    a {
        color: var(--muted);
    }
}
</style>
