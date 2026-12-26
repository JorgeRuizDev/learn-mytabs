<script>
import { defineComponent } from "vue";
import { BButton, BButtonGroup, BFormInput, BSpinner } from "bootstrap-vue-next";
import { authClient, getLoginStatus } from "../auth-client.ts";
import { notify } from "@kyvg/vue3-notification";
import { cloud, signIn, signOut, sync } from "../library/cloud.ts";
import Logo from "../components/Logo.vue";

export default defineComponent({
    components: {
        BButton,
        BButtonGroup,
        BFormInput,
        BSpinner,
        Logo,
    },
    data() {
        return {
            isLoggedIn: false,
            loginEnabled: false,
            ready: false,
            fixedNavbar: false, cloud, showProviders: false,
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
            this.fixedNavbar = false;
            this.showProviders = false;
        },
    },
    methods: {
        signIn, sync,
        async signOut() {
            if (cloud.connected) return signOut();
            const res = await authClient.signOut();
            this.$router.push("/login");
        },
        onSetFixedHeader(val) {
            this.fixedNavbar = val;
        },
    },
});
</script>

<template>
    <div
        :class='{
            "fixed-navbar": fixedNavbar,
        }'
    >
        <div class="my-navbar">
            <Logo />

            <div class="toolbar">
                <div class="left" v-show="ready">
                    <router-link to="/" v-if="isLoggedIn">
                        <font-awesome-icon :icon='["fas", "folder"]' />
                        Tabs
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
        </div>

        <div v-if="cloud.error" class="alert alert-warning" role="alert">{{ cloud.error }}</div>
        <router-view v-slot="{ Component }">
            <component :is="Component" @setFixedHeader="onSetFixedHeader" />
        </router-view>
    </div>
</template>

<style lang="scss" scoped>
@import "../styles/vars.scss";

$navHeight: 100px;

.fixed-navbar {
    .my-navbar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 1000;
        width: 100vw;
        margin-bottom: 0;
        background-color: #212529;
    }
}

.my-navbar {
    height: $navHeight;
    border-bottom: 1px solid #3c3b40;
    display: flex;
    justify-content: center;
    align-items: center;
    margin-bottom: 20px;

    [data-bs-theme="light"] & {
        border-bottom-color: #dadada;
    }

    .toolbar {
        padding: 0 30px 0 40px;
        flex: 1;
        display: flex;
        justify-content: space-between;

        & > div {
            flex-grow: 4;
            display: flex;
            column-gap: 50px;

            &.left {
                justify-content: flex-start;
            }

            &.right {
                justify-content: flex-end;
            }

            & > a {
                display: flex;
                align-items: center;
                justify-content: center;

                // item from top to bottom
                flex-direction: column;
            }
        }

        svg {
            font-size: 20px;
        }
    }
}

.fixed-navbar {
    padding-top: $navHeight + 20px;
}

.mobile {
    $navHeightMobile: 75px;

    .my-navbar {
        height: $navHeightMobile;
        .toolbar .right .dropdown-toggle {
            font-size: 0.85rem;
            padding: 5px;
        }

        .navbar-brand {
            width: $navHeightMobile;
            height: $navHeightMobile;
            font-size: 15px;
        }

        .toolbar {
            padding: 0 0 0 10px;

            & > div {
                column-gap: 10px;
            }
        }
    }

    .fixed-navbar {
        padding-top: $navHeightMobile + 20px;
    }
}
</style>
