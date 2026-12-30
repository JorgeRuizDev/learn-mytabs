// Starts Tabula: the router, the icons and the styles. The library opens without the player.
import "@fontsource-variable/archivo/wdth.css";
import "../shared/styles/main.scss";
import { createApp } from "vue";
import App from "./App.vue";
import { FontAwesomeIcon } from "./icon.ts";
import { router } from "./router.ts";
import { cloud, connect } from "../features/library/cloud.ts";
import { moveLegacyData } from "./legacy.ts";

// Before anything opens the library under its new name
await moveLegacyData();
await connect().catch((error) => (cloud.error = String(error)));

createApp(App).use(router).component("FontAwesomeIcon", FontAwesomeIcon).mount("#app");

// alphaTab keeps its workers and audio across a hot update: the player starts again from a clean page
if (import.meta.hot) {
    import.meta.hot.on("vite:afterUpdate", () => {
        if (router.currentRoute.value.name === "tab") location.reload();
    });
}
