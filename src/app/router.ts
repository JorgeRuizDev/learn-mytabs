import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import Layout from "./layout/Layout.vue";
import Dashboard from "./layout/Dashboard.vue";
import { applyTheme } from "./app.ts";

// Each page is its own chunk, so the library opens without the player (N15)
const Library = () => import("../features/library/LibraryPage.vue");
const Song = () => import("../features/player/PlayerPage.vue");
const SongDetails = () => import("../features/library/SongDetails.vue");
const NewSong = () => import("../features/library/NewSong.vue");
const Settings = () => import("./SettingsPage.vue");

/** The views of the library share their page, which keeps its own scroll */
const libraryViews: RouteRecordRaw[] = [
    { name: "home", path: "/", meta: { library: "all" } },
    { path: "/recent", meta: { library: "recent" } },
    { path: "/favorites", meta: { library: "favorites" } },
    { path: "/created", meta: { library: "created" } },
    { path: "/trash", meta: { library: "trash" } },
    { name: "artist", path: "/artist/:artist", meta: { library: "artist" } },
    { name: "list", path: "/list/:id", meta: { library: "list" } },
].map((view) => ({ ...view, component: Library }) as RouteRecordRaw);

/** Pages of a song: the player takes the whole screen */
const songPages: RouteRecordRaw[] = [
    { name: "editor", path: "/tab/:id/edit", component: Song, meta: { hideFooter: true } },
    { name: "writer", path: "/tab/:id/write", component: Song, meta: { hideFooter: true } },
    ...["info", "audio", "tab-file"].map((part) => ({ path: `/tab/:id/edit/${part}`, component: SongDetails })),
    { name: "tab", path: "/tab/:id/:slug?", component: Song, meta: { hideFooter: true } },
];

const routes: RouteRecordRaw[] = [{
    path: "/empty",
    component: Layout,
    children: [{
        path: "",
        component: Dashboard,
        children: [
            ...libraryViews,
            ...songPages,
            { name: "tabNew", path: "/new-tab", component: NewSong },
            { name: "settings", path: "/settings", component: Settings },
        ],
    }],
}];

const songRoutes = new Set(["tab", "editor", "writer"]);

export const router = createRouter({
    linkActiveClass: "active",
    history: createWebHistory(),
    routes,
    scrollBehavior: (to) => to.meta.library ? false : { top: 0 },
});

router.afterEach((to) => {
    applyTheme(to.name === "tab" || to.name === "editor");
    // A song page names itself after the song
    if (!songRoutes.has(String(to.name))) document.title = "Learn MyTabs";
});
