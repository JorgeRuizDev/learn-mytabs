/// <reference types="vite/client" />

import type { AlphaTabApi } from "@coderline/alphatab";

declare global {
    interface Window {
        /** Where the optional sync lives. Read from a <script id="app-config"> in index.html, if a host adds one. */
        supabase?: { url: string; publishableKey: string };
        /** The player of the song page, for the console and the e2e tests */
        api: AlphaTabApi;
    }
}
