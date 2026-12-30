// Build of Tabula: a static site with no server behind it. The CDN that serves it compresses it.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { alphaTab } from "@coderline/alphatab-vite";
import vue from "@vitejs/plugin-vue";
import { visualizer } from "rollup-plugin-visualizer";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import pkg from "./package.json" with { type: "json" };

export default defineConfig({
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    build: { outDir: "dist", emptyOutDir: true },
    plugins: [
        vue(),
        // Its workers, worklet, font and soundfont
        alphaTab(),
        // What each chunk carries, for tools/bundle-report.ts
        visualizer({ filename: "data/stats.html" }),
    ],
    // Only the voice worker needs them, and late: found then, Vite would reload the page in the middle of a download
    optimizeDeps: { include: ["onnxruntime-web/wasm", "@piper-plus/g2p/es"] },
    server: {
        host: "0.0.0.0",
        // In a git worktree node_modules is a link to the main checkout, and the fonts come from there
        fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync("node_modules")] },
        // Under Deno, watching this file after a build removes it ends the server
        watch: { ignored: ["**/vite.config.ts.timestamp-*"] },
    },
});
