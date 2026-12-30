import type { Dialog, Locator, Page } from "@playwright/test";
import { FIXTURE_TITLES, FIXTURES } from "./fixtures/ids.ts";
import { seedLibrary } from "./fixtures/seed.ts";

export { AUDIO_FILENAME, AUDIO_FILENAME2, FIXTURES, SIMULATED_VIDEO, STEM_EXAMPLE_FILENAME } from "./fixtures/ids.ts";
export { editStoredSong, readStoredScore, readStoredSong, seedLibrary, setStoredMedia, setStoredSync, storeSong } from "./fixtures/seed.ts";

/** The demo song: a bass tab with two recordings and two videos */
export const TAB_ID = FIXTURES.demo;

/**
 * Open a song and wait until the score is rendered and the player can play
 * back. Pass an `audio` param to force a specific audio source (e.g. `synth`
 * or `audio-e2e-silence.ogg`). The fixture songs are added to the library first if they are missing.
 */
export async function openTab(page: Page, audio?: string, tabId: string = TAB_ID): Promise<void> {
    const query = audio ? `?audio=${audio}` : "";
    if (Object.values(FIXTURES).includes(tabId as typeof FIXTURES.demo)) await seedLibrary(page);
    await page.goto(`/tab/${tabId}${query}`);
    await page.waitForFunction(() => {
        const api = window.api;
        return (
            api &&
            api.score &&
            api.score.masterBars &&
            api.score.masterBars.length > 0 &&
            api.player?.isReadyForPlayback &&
            api.boundsLookup &&
            api.boundsLookup.isFinished
        );
    });
}

/** The id of a fixture song, by its title */
export function findTabId(title: string): string {
    const id = FIXTURE_TITLES[title];
    if (!id) throw new Error(`No fixture song is called ${title}`);
    return id;
}

export async function tickPosition(page: Page): Promise<number> {
    return page.evaluate(() => window.api?.tickPosition ?? 0);
}

export async function playerState(page: Page): Promise<number> {
    return page.evaluate(() => window.api?.playerState ?? -1);
}

export async function barStartTick(page: Page, bar: number): Promise<number> {
    return page.evaluate((b) => window.api.score.masterBars[b].start, bar);
}

/** Index of the bar containing the current cursor position. */
export async function currentBarIndex(page: Page): Promise<number> {
    return page.evaluate(() => {
        const api = window.api;
        const starts = api.score.masterBars.map((m) => m.start);
        const cur = api.tickPosition ?? 0;
        let idx = 0;
        for (let i = 0; i < starts.length; i++) {
            if (starts[i] <= cur) {
                idx = i;
            } else {
                break;
            }
        }
        return idx;
    });
}

/** Select a full-bar range (first beat of startBar .. last beat of endBar). */
/** Make the loop end with a bar, a note at a time from the keyboard. */
export async function extendLoopTo(page: Page, bar: number): Promise<void> {
    await page.waitForFunction(() => window.api.playbackRange);
    const read = () =>
        page.evaluate((bar) => {
            const { start } = window.api.score.masterBars[bar - 1];
            return { end: window.api.playbackRange.endTick + 1, target: start + window.api.score.masterBars[bar - 1].calculateDuration() };
        }, bar);
    // Without the repeats the bars change their place, and the loop follows them a moment later
    await page.waitForFunction((target) => window.api.playbackRange.endTick < target, (await read()).target);
    let { end, target } = await read();
    while (end < target) {
        await page.keyboard.press("Shift+ArrowRight");
        await page.waitForFunction((end) => window.api.playbackRange.endTick + 1 > end, end);
        ({ end, target } = await read());
    }
    if (end !== target) {
        throw new Error(`The loop went past bar ${bar}: ${end} and not ${target}`);
    }
}

/** The editor keeps a draft: it is saved before leaving, or nothing changes */
export async function saveEditor(page: Page) {
    const save = page.getByRole("button", { name: "Save", exact: true });
    // Some changes are kept at once: then there is nothing to save, and the button turns off by itself
    // (this file is also read by the server, without expect)
    for (let tries = 0; tries < 50 && !await save.isDisabled(); tries++) {
        await save.click({ timeout: 500 }).catch(() => {});
        await page.waitForTimeout(100);
    }
}

/** In the editor, a bar of the score is chosen as with the keyboard: from the first one. Bars from 1. */
export async function chooseBar(page: Page, bar: number) {
    const layer = page.getByRole("group", { name: "Select bars" });
    await layer.focus();
    await page.keyboard.press("Home");
    for (let i = 1; i < bar; i++) await page.keyboard.press("ArrowRight");
}

export async function selectBars(page: Page, startBar: number, endBar: number) {
    return page.evaluate(
        ({ startBar, endBar }) => {
            const api = window.api;
            const bars = api.score.tracks[0].staves[0].bars;
            const firstBar = bars[startBar];
            const lastBar = bars[Math.min(endBar, bars.length - 1)];
            const firstBeat = firstBar.voices[0].beats[0];
            const lastBeat = lastBar.voices[0].beats[lastBar.voices[0].beats.length - 1];
            const startTick = firstBeat.absolutePlaybackStart;
            // Selections are whole bars and end one tick short of the next one
            const endTick = lastBeat.absolutePlaybackStart + lastBeat.playbackDuration - 1;
            api.playbackRange = { startTick, endTick };
            return { startTick, endTick };
        },
        { startBar, endBar },
    );
}

/** Screen coordinates of a beat (for real mouse events on the score). */
export async function beatPosition(page: Page, bar: number, beat: number) {
    return page.evaluate(
        ({ bar, beat }) => {
            const api = window.api;
            const beats = api.score.tracks[0].staves[0].bars[bar].voices[0].beats;
            const target = beats[Math.min(beat, beats.length - 1)];
            const bounds = api.boundsLookup.findBeat(target);
            const element = (api.canvasElement as unknown as { element: HTMLElement }).element;
            const rect = element.getBoundingClientRect();
            return {
                x: rect.left + bounds.realBounds.x + bounds.realBounds.w / 2,
                y: rect.top + bounds.realBounds.y + bounds.realBounds.h / 2,
            };
        },
        { bar, beat },
    );
}

/** Current playback range, or null. */
export async function playbackRange(page: Page) {
    return page.evaluate(() => {
        const r = window.api?.playbackRange;
        if (!r) {
            return null;
        }
        return { startTick: r.startTick, endTick: r.endTick };
    });
}

/**
 * Wait until the external audio element is actually playable. `playerReady`
 * (and thus `openTab`) resolves before the element finishes loading, and
 * clicking Play on an unloaded element is racy (especially on Firefox).
 * HAVE_FUTURE_DATA (readyState 3) means there is enough data to start playing.
 */
export async function waitForAudioReady(page: Page): Promise<void> {
    await page.waitForFunction(() => {
        const a = document.querySelector("audio");
        return !!a && a.readyState >= 3 && a.duration > 0;
    });
}

/** Log every click of the count-in and of the metronome over recordings. Call it before opening the page. */
export async function logClicks(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const log = (window.clicks = []);
        const node = AudioBufferSourceNode.prototype;
        const { start, stop } = node;
        node.start = function (when = 0, ...more) {
            // The clicks are short. alphaTab plays through a loop, and the voices are longer.
            if (!this.loop && this.buffer?.duration < 0.2) {
                this.click = { at: performance.now() + (when - this.context.currentTime) * 1000, accent: this.playbackRate.value > 1, cancelled: false };
                log.push(this.click);
            }
            return start.call(this, when, ...more);
        };
        node.stop = function (when) {
            if (this.click && when === undefined && performance.now() < this.click.at) {
                this.click.cancelled = true;
            }
            return stop.call(this, when);
        };
    });
}

/** The logged clicks that sounded or are about to. */
export const clicks = (page: Page) => page.evaluate(() => window.clicks.filter((c) => !c.cancelled));

/** Time between each click and the next one. */
export const gaps = (list: { at: number }[]) => list.slice(1).map(({ at }, i) => at - list[i].at);

/** Open the browser library on a test server, which also hosts the server one. */
export async function browserLibrary(page: Page, cloud = false, onDialog = (dialog: Dialog) => dialog.accept()) {
    // The test server also hosts the legacy API. Serve the static app without its injected configuration.
    await page.route("**/*", async (route) => {
        const request = route.request();
        if (request.resourceType() !== "document") return route.continue();
        const response = await route.fetch();
        const body = (await response.text()).replace(/<script id="app-config"[^>]*>.*?<\/script>/, "");
        const config = cloud ? { supabase: { url: new URL(request.url()).origin, publishableKey: "test-key" } } : {};
        await route.fulfill({ response, body: body.replace("<head>", `<head><script id="app-config" type="application/json">${JSON.stringify(config)}</script>`) });
    });
    page.on("dialog", onDialog);
}

/** An action of the menu of a song of the library */
export async function chooseAction(song: Locator, action: string) {
    await song.getByRole("button", { name: /^More actions/ }).click();
    await song.locator(".menu").getByText(action, { exact: true }).click();
}
