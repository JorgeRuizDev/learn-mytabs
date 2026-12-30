<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { useRoute } from "vue-router";
import { Notifications } from "@kyvg/vue3-notification";
import TabDropZone from "../../features/library/components/TabDropZone.vue";
import { tuner } from "../../features/tuner/state.ts";

const Tuner = defineAsyncComponent(() => import("../../features/tuner/Tuner.vue"));
const route = useRoute();

declare const appVersion: string;
const version = appVersion;
const hideFooter = computed(() => route.meta?.hideFooter);
/** The player stays when only the readable part of its address changes, the name of the song */
const viewKey = computed(() => {
    if (route.name === "editor") return route.path;
    if (route.name === "tab") return route.fullPath.replace(route.path, `/tab/${route.params.id}`);
    return route.fullPath;
});
</script>

<template>
    <div>
        <router-view :key="viewKey" />

        <footer v-if="!hideFooter" class="my-5">Learn MyTabs <span class="version">{{ version }}</span></footer>

        <TabDropZone />
        <Tuner v-if="tuner.isOpen" />

        <!-- The rehearsal bar is at the bottom, and nothing goes over it -->
        <Notifications :position="route.path.startsWith('/tab/') ? 'top center' : 'bottom right'" />
    </div>
</template>

<style lang="scss" scoped>
footer {
    text-align: center;
    opacity: 0.8;
    font-size: 0.9rem;
    color: var(--muted);
}
</style>
