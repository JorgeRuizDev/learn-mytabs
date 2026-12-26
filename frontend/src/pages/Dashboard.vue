<script>
import { defineComponent } from "vue";
import { getAuthClient, getLoginStatus } from "../auth-client.ts";
import { notify } from "@kyvg/vue3-notification";
import { cloud, signIn, signOut, sync } from "../library/cloud.ts";
import Logo from "../components/Logo.vue";

export default defineComponent({
    components: {
        Logo,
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
        <header class="my-navbar" v-if="$route.name !== 'tab'">
            <Logo />

            <div class="toolbar">
                <div class="left" v-show="ready">
                    <router-link to="/" v-if="isLoggedIn">
                        <font-awesome-icon :icon='["fas", "folder"]' />
                        Library
                    </router-link>

                    <router-link to="/new-tab" v-if="isLoggedIn">
                        <font-awesome-icon :icon='["fas", "plus"]' />
                        New Tab
                    </router-link>

                    <router-link to="/settings">
                        <font-awesome-icon :icon='["fas", "gear"]' />
                        Settings
                    </router-link>
                </div>

                <div class="right" v-if="cloud.enabled">
                    <div v-if="!cloud.connected" class="dropdown">
                        <button class="btn btn-outline-secondary dropdown-toggle" @click="showProviders = !showProviders" :aria-expanded="showProviders">Sign in</button>
                        <div class="dropdown-menu dropdown-menu-end" :class="{ show: showProviders }">
                            <button class="dropdown-item" @click="signIn('google')">Continue with Google</button>
                            <button class="dropdown-item" @click="signIn('azure')">Continue with Microsoft</button>
                        </div>
                    </div>
                    <template v-else>
                        <a href="#" @click.prevent="sync" :title="cloud.email">{{ cloud.syncing ? "Syncing…" : "Sync now" }}</a>
                        <a href="#" @click.prevent="signOut">Sign out</a>
                    </template>
                </div>
                <div class="right" v-show="ready" v-if="loginEnabled">
                    <a href="#" @click.prevent="signOut()" v-if="isLoggedIn">
                        <font-awesome-icon :icon='["fas", "arrow-right-from-bracket"]' />
                        Log out
                    </a>

                    <router-link to="/login" v-else>
                        <font-awesome-icon :icon='["fas", "arrow-right-to-bracket"]' />
                        Log in
                    </router-link>
                </div>
            </div>
        </header>

        <div v-if="cloud.error && $route.name !== 'tab'" class="alert alert-warning" role="alert">{{ cloud.error }}</div>
        <router-view v-slot="{ Component }">
            <component :is="Component" />
        </router-view>
    </div>
</template>

<style scoped lang="scss">
.my-navbar {
    display: flex;
    align-items: center;
    gap: clamp(22px, 4vw, 56px);
    padding: 16px max(24px, calc((100% - 1320px) / 2));
    border-bottom: 1px solid var(--edge);
    margin-bottom: clamp(22px, 3vw, 40px);
    background: var(--surface);
}

.toolbar,
.left,
.right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}

.toolbar {
    flex: 1;
}
.right {
    margin-left: auto;
}

.toolbar a {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 14px;
    border-radius: 9px;
    font-weight: 550;
    color: var(--muted);

    &:hover,
    &.router-link-exact-active {
        color: var(--ink);
        background: var(--raised);
    }
}

.left a[href="/new-tab"] {
    color: var(--accent);
    background: var(--soft-accent);
    &:hover,
    &.active {
        color: var(--canvas);
        background: var(--accent);
    }
}

@media (max-width: 690px) {
    .my-navbar {
        flex-wrap: wrap;
        gap: 12px;
        padding: 14px 16px;
    }
    .toolbar {
        flex-basis: 100%;
    }
    .toolbar a {
        padding: 8px;
        font-size: .85rem;
    }
}
</style>
