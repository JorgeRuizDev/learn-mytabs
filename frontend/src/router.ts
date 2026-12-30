import { createRouter, createWebHistory, RouteRecordRaw } from "vue-router";

import Layout from "./layouts/Layout.vue";
import Dashboard from "./pages/Dashboard.vue";
import { getLoginStatus } from "./auth-client.ts";
import { applyTheme } from "./app.ts";
import { serverMode } from "./library/store.ts";

// Each page loads on its own, so the library stays light (N15)
const Home = () => import("./pages/Home.vue");
const Library = () => import("./pages/Library.vue");
const Register = () => import("./pages/Register.vue");
const Login = () => import("./pages/Login.vue");
const TabConfig = () => import("./pages/TabConfig.vue");
const Settings = () => import("./pages/Settings.vue");
const TabNew = () => import("./pages/TabNew.vue");

const Tab = () => import("./pages/Tab.vue");
// Writing the score is apart from the project editor (sync, cues, pitch, strumming)

const libraryRoutes: RouteRecordRaw[] = [
    { name: "home", path: "/", component: Library, meta: { library: "all" } },
    { path: "/recent", component: Library, meta: { library: "recent" } },
    { path: "/favorites", component: Library, meta: { library: "favorites" } },
    { path: "/created", component: Library, meta: { library: "created" } },
    { path: "/trash", component: Library, meta: { library: "trash" } },
    { name: "artist", path: "/artist/:artist", component: Library, meta: { library: "artist" } },
    { name: "list", path: "/list/:id", component: Library, meta: { library: "list" } },
];

const routes: RouteRecordRaw[] = [
    {
        path: "/empty",
        component: Layout,
        children: [
            {
                path: "",
                component: Dashboard,
                children: [
                    ...(serverMode ? [{ name: "home", path: "/", component: Home }] : libraryRoutes),
                    {
                        path: "/tab/:id/edit/info",
                        component: TabConfig,
                    },
                    {
                        path: "/tab/:id/edit/audio",
                        component: TabConfig,
                    },
                    {
                        path: "/tab/:id/edit/tab-file",
                        component: TabConfig,
                    },
                    {
                        name: "tabNew",
                        path: "/new-tab",
                        component: TabNew,
                    },
                    ...(!serverMode
                        ? [{
                            name: "editor",
                            path: "/tab/:id/edit",
                            component: Tab,
                            meta: { hideFooter: true },
                        }, {
                            name: "writer",
                            path: "/tab/:id/write",
                            component: Tab,
                            meta: { hideFooter: true },
                        }]
                        : []),
                    {
                        name: "tab",
                        path: "/tab/:id/:slug?",
                        component: Tab,
                        meta: { hideFooter: true },
                    },
                    {
                        name: "settings",
                        path: "/settings",
                        component: Settings,
                    },
                ],
            },
            {
                name: "register",
                path: "/register",
                component: Register,
            },
            {
                name: "login",
                path: "/login",
                component: Login,
            },
        ],
    },
];

export const router = createRouter({
    linkActiveClass: "active",
    history: createWebHistory(),
    routes,
    // The library recovers its own position
    scrollBehavior: (to) => to.meta.library ? false : { top: 0 },
});

router.afterEach((to) => {
    applyTheme(to.name === "tab" || to.name === "editor");
    if (to.name !== "tab" && to.name !== "editor" && to.name !== "writer") document.title = "Learn MyTabs";
});

// The login pages lead nowhere when the login is disabled
router.beforeEach(async (to) => {
    if ((to.name === "login" || to.name === "register") && !(await getLoginStatus()).loginEnabled) {
        return "/";
    }
});

// Demo mode navigation guard
router.beforeEach((to, from, next) => {
    if (window.isDemo === true) {
        // Allow access to Settings, Tab pages, and Register (setup) page only
        const isTabPage = to.path.startsWith("/tab/");
        const isSettingsPage = to.path === "/settings";
        const isRegisterPage = to.path === "/register";

        if (!isTabPage && !isSettingsPage && !isRegisterPage) {
            // Redirect to demo tab
            next("/tab/1?audio=youtube-VuKSlOT__9s&track=2");
        } else {
            next();
        }
    } else {
        next();
    }
});
