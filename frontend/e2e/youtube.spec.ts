import { expect, test } from "./fixtures.ts";
import { TAB_ID, waitForDemoTab } from "./helpers.ts";

// "Me at the zoo" - the official, reliably embeddable YouTube test video added
// to the demo tab by the e2e server helper. The demo tab's original video
// (VuKSlOT__9s) is not embeddable and silently fails to cue, so it cannot be
// used to exercise playback.
const YOUTUBE_VIDEO_ID = "M7lc1UVf-VE";

// YouTube tests depend on external network + YouTube's player. Set
// MYTABS_SKIP_YOUTUBE=1 to skip them (e.g. CI without internet). They are NOT
// skipped by default.
const skipYoutube = ["1", "true"].includes(process.env.MYTABS_SKIP_YOUTUBE ?? "");

test.describe("youtube source", () => {
    test.skip(skipYoutube, "YouTube tests skipped via MYTABS_SKIP_YOUTUBE=1");

    test("loads the embed, is selectable and plays", async ({ page, request }) => {
        test.setTimeout(90_000);
        await waitForDemoTab(request);
        await page.goto(`/tab/${TAB_ID}?audio=youtube-${YOUTUBE_VIDEO_ID}`);

        // Wait until the embed is created and the video is actually cued (the
        // iframe src carries the video id once cueVideoById took effect) with
        // the player switched to external media mode.
        await page.waitForFunction(
            (id) => {
                const api = window.api;
                const iframe = document.querySelector(".player iframe");
                return (
                    !!iframe &&
                    (iframe.getAttribute("src") ?? "").includes(id) &&
                    api?.settings?.player?.playerMode === 4
                );
            },
            YOUTUBE_VIDEO_ID,
            { timeout: 60_000 },
        );

        // The youtube source is the active one in the audio list
        await page.click(".audio-selector .button");
        await expect(
            page.locator(".audio-list .audio.item", { hasText: `Youtube: ${YOUTUBE_VIDEO_ID}` }),
        ).toHaveClass(/active/);
        await page.click(".audio-selector .button");

        // Playback actually starts and advances through the video
        await page.getByRole("button", { name: "Play" }).click();
        await expect
            .poll(() => page.evaluate(() => window.api.playerState), { timeout: 30_000 })
            .toBe(1);
        await expect
            .poll(() => page.evaluate(() => window.api.timePosition ?? 0), { timeout: 30_000 })
            .toBeGreaterThan(200);
    });

    test("R55 N13 the real player: position, speed, pause, seek, and it stops when leaving", async ({ page, request }) => {
        test.setTimeout(90_000);
        await waitForDemoTab(request);
        await page.goto(`/tab/${TAB_ID}?audio=youtube-${YOUTUBE_VIDEO_ID}`);
        await page.waitForFunction(() => window.mediaClick && window.api?.settings?.player?.playerMode === 4, undefined, { timeout: 60_000 });
        const state = () => page.evaluate(() => window.mediaClick.state);
        const position = () => page.evaluate(() => window.mediaClick.position ?? 0);

        // Without marks there is no click, but the position is followed
        await page.getByRole("button", { name: "Play" }).click();
        await expect.poll(position, { timeout: 30_000 }).toBeGreaterThan(1500);
        const samples = await page.evaluate(async () => {
            const list = [];
            for (let i = 0; i < 40; i++) {
                // Null while the video stops to load
                const { position } = window.mediaClick;
                list.push(position === null ? NaN : position - performance.now());
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            return list.filter(Number.isFinite);
        });
        const spread = Math.max(...samples) - Math.min(...samples);
        console.log(`Projected position over 4 s: spread ${Math.round(spread)} ms, ${samples.length} of 40 steady`);
        // If the video stopped to load, the positions before and after are not comparable
        if (samples.length === 40) {
            expect(spread).toBeLessThan(100);
        }
        console.log("Suspensions:", JSON.stringify(await page.evaluate(() => window.mediaClick.suspensions)));

        await page.keyboard.press("v");
        await page.locator("#speed").fill("75");
        await page.locator("#speed").blur();
        await expect.poll(() => page.evaluate(() => window.api.player.output.handler.playbackRate)).toBe(0.75);
        await page.locator("#speed").fill("250");
        await page.locator("#speed").blur();
        await expect(page.locator("#speed")).not.toHaveValue("250");

        await page.getByRole("button", { name: "Pause" }).click();
        await expect.poll(() => page.evaluate(() => window.api.playerState)).toBe(0);
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowRight");
        await page.getByRole("button", { name: "Play" }).click();
        await expect.poll(position, { timeout: 20_000 }).toBeGreaterThan(0);

        await page.click(".audio-selector .button");
        await page.locator(".audio-list .audio.item", { hasText: "Synth" }).click();
        await expect(page.locator(".player iframe")).toBeHidden();
        expect(await state()).toBe("none");
    });
});
