<script setup lang="ts">
import { useRoute } from "vue-router";
import { Notifications } from "@kyvg/vue3-notification";
import { computed, ref } from "vue";
import TabDropZone from "../components/TabDropZone.vue";
const route = useRoute();

// @ts-ignore
const version = ref(appVersion);
const hideFooter = computed(() => route.meta?.hideFooter);
</script>

<template>
    <div>
        <!-- Add :key to disable vue router re-use the same component -->
        <router-view :key="route.fullPath" />

        <footer v-if="!hideFooter" class="my-5">
            It's MyTabs
            <span class="version me-3">{{ version }}</span>
            <a href="https://github.com/louislam/its-mytabs" target="_blank">GitHub</a>
        </footer>

        <TabDropZone />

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
