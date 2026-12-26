<script>
import { defineComponent } from "vue";
import { getAuthClient, getLoginStatus } from "../auth-client.ts";
import { notify } from "@kyvg/vue3-notification";
import { cloud, signIn, signOut, sync } from "../library/cloud.ts";
import TopBar from "../ui/rehearsal/TopBar.vue";

export default defineComponent({
    components: {
        TopBar,
    },
    data() {
        return {
            isLoggedIn: false,
            loginEnabled: false,
            ready: false,
            cloud,
            showProviders: false,
        };
    },
    async mounted() {
        const status = await getLoginStatus();
        this.isLoggedIn = status.loggedIn;
        this.loginEnabled = status.loginEnabled;
        this.ready = true;
    },
    watch: {
        $route() {
            this.showProviders = false;
        },
    },
    methods: {
        signIn,
        sync,
        async signOut() {
            if (cloud.connected) return signOut();
            await (await getAuthClient()).signOut();
            this.$router.push("/login");
        },
    },
});
</script>

<template>
    <div>
        <TopBar v-if="$route.name !== 'tab' && $route.name !== 'editor'" :can-add="!ready || isLoggedIn">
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
            <div v-show="ready" v-if="loginEnabled" class="account">
                <a class="link" href="#" @click.prevent="signOut()" v-if="isLoggedIn">Log out</a>
                <router-link class="link" to="/login" v-else>Log in</router-link>
            </div>
        </TopBar>

        <div v-if="cloud.error && $route.name !== 'tab' && $route.name !== 'editor'" class="alert alert-warning" role="alert">{{ cloud.error }}</div>
        <router-view v-slot="{ Component }">
            <component :is="Component" />
        </router-view>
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
