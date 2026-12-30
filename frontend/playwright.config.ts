import { defineConfig, devices } from "@playwright/test";

// The built app, served as a CDN would. Each test has its own browser, so its own library.
const e2ePort = process.env.E2E_PORT ?? "47779";
// Set by tools/verify.ts, which builds and serves the app itself
const hasServer = !!process.env.E2E_SERVED;

export default defineConfig({
    testDir: "./e2e",
    fullyParallel: false,
    workers: 1,
    timeout: process.env.CI ? 90_000 : 30_000,
    expect: { timeout: 15_000 },
    retries: 0,
    maxFailures: 1,
    reporter: [["list"]],
    use: {
        baseURL: `http://127.0.0.1:${e2ePort}`,
        viewport: { width: 1280, height: 720 },
        // Routes do not see what a service worker requests. catalog.spec.ts tests it.
        serviceWorkers: "block",
        trace: "on-first-retry",
        video: "retain-on-failure",
    },
    projects: [
        {
            name: "chromium",
            use: {
                ...devices["Desktop Chrome"],
                headless: true,
                launchOptions: {
                    // The count-in delays media playback by ~a bar after the play
                    // click, so allow the audio element to start without a fresh
                    // user gesture.
                    args: ["--autoplay-policy=no-user-gesture-required"],
                },
            },
        },
        {
            name: "firefox",
            // Headless Firefox occasionally fails to start the <audio> element
            // (intermittent media quirk), so retry once before declaring failure.
            retries: 1,
            use: {
                ...devices["Desktop Firefox"],
                // A headed Firefox window that is not focused gets throttled
                // (timers + Web Audio), making playback tests take minutes.
                // Headless avoids the throttling entirely.
                headless: true,
                launchOptions: {
                    // Allow audio playback without a user gesture (Firefox
                    // otherwise blocks autoplay for audible media).
                    firefoxUserPrefs: {
                        "media.autoplay.default": 0,
                        "media.autoplay.blocking_policy": 0,
                        "media.autoplay.ask-permission": false,
                        "media.autoplay.enabled.user-gestures-needed": false,
                        "media.autoplay.block-webaudio": false,
                        // Avoid background-tab throttling when debugging headed
                        // (an unfocused Firefox window throttles timers/audio).
                        "dom.min_background_timeout_value": 0,
                        "dom.min_background_timeout_value_without_budget_throttling": 0,
                    },
                },
            },
        },
        {
            name: "webkit",
            use: {
                ...devices["Desktop Safari"],
                headless: true,
            },
        },
    ],
    webServer: hasServer ? undefined : {
        // Build the app, write the fixture songs and serve the build
        command: `deno task build-frontend && deno run -A frontend/e2e/fixtures/make.ts && cd frontend && deno run -A npm:vite preview --strictPort --host 127.0.0.1 --port ${e2ePort}`,
        cwd: "..",
        url: `http://127.0.0.1:${e2ePort}`,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
    },
});
