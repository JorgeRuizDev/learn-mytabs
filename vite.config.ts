import { defineConfig, searchForWorkspaceRoot } from "vite";
import { realpathSync } from "node:fs";
import vue from "@vitejs/plugin-vue";
import { alphaTab } from "@coderline/alphatab-vite";
import viteCompression from "vite-plugin-compression";
import { visualizer } from "rollup-plugin-visualizer";

import { fileURLToPath } from "node:url";
import packageJSON from "./package.json" with { type: "json" };

const viteCompressionFilter = /\.(js|mjs|json|css|html|svg)$/i;
const appVersion: string = packageJSON.version;

// https://vite.dev/config/
export default defineConfig({
    define: {
        appVersion: JSON.stringify(appVersion),
    },
    resolve: {
        alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    build: {
        outDir: "dist",
        emptyOutDir: true,
    },
    plugins: [
        vue(),
        alphaTab(),
        viteCompression({
            algorithm: "gzip",
            filter: viteCompressionFilter,
        }),
        // https://github.com/denoland/deno/issues/30430
        // Deno 2.4.4 issue, temporarily disable brotli
        /* viteCompression({
            algorithm: "brotliCompress",
            filter: viteCompressionFilter,
        }),*/
        visualizer({
            filename: "data/stats.html",
        }),
    ],

    // Only the voice worker uses them, late: found then, Vite would reload the page in the middle of the download
    optimizeDeps: {
        include: ["onnxruntime-web/wasm", "@piper-plus/g2p/es"],
    },

    server: {
        host: "0.0.0.0",
        // In a worktree node_modules links to the main checkout: its fonts are served from there
        fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync("node_modules")] },
        // A build leaves this file for a moment: under Deno, watching it after it is gone ends the server
        watch: { ignored: ["**/vite.config.ts.timestamp-*"] },
    },
});
