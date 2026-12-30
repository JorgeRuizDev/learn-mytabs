<script setup lang="ts">
import { ref, watch } from "vue";
import { useRoute } from "vue-router";
import { cloud, signIn, signOut, sync } from "../library/cloud.ts";
import TopBar from "../ui/rehearsal/TopBar.vue";

const route = useRoute();
const showProviders = ref(false);
// The player has its own bar
const isSongPage = () => route.name === "tab" || route.name === "editor";

watch(() => route.fullPath, () => (showProviders.value = false));
</script>

<template>
    <div>
        <TopBar v-if="!isSongPage()">
            <div v-if="cloud.enabled" class="account">
                <div v-if="!cloud.connected" class="dropdown">
                    <button class="link dropdown-toggle" @click="showProviders = !showProviders" :aria-expanded="showProviders">Sign in</button>
                    <div class="dropdown-menu dropdown-menu-end" :class="{ show: showProviders }">
                        <button class="dropdown-item" @click="signIn('google')">Continue with Google</button>
                        <button class="dropdown-item" @click="signIn('azure')">Continue with Microsoft</button>
                    </div>
                </div>
                <template v-else>
                    <a class="link" href="#" @click.prevent="sync" :title="cloud.email">{{ cloud.syncing ? "Syncing…" : "Sync now" }}</a>
                    <a class="link" href="#" @click.prevent="signOut">Sign out</a>
                </template>
            </div>
        </TopBar>

        <div v-if="cloud.error && !isSongPage()" class="alert alert-warning" role="alert">{{ cloud.error }}</div>
        <router-view />
    </div>
</template>

<style scoped lang="scss">
.account {
    display: flex;
}

.link {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0 10px;
    border: 0;
    background: none;
    color: var(--ink);
    font-weight: 500;
    white-space: nowrap;

    &:hover {
        text-decoration: underline;
        text-underline-offset: 5px;
    }
}

.dropdown-menu {
    --bs-dropdown-border-radius: 3px;
    right: 0;
}
</style>
