import { expect, test } from "./fixtures.ts";
import { openTab, playbackRange, selectBars, waitForDemoTab } from "./helpers.ts";

test.describe("track controls", () => {
    test("track list opens, lists the tracks and closes", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        await expect(page.locator(".track-list")).toBeVisible();
        await expect(page.locator(".track-list .track")).toHaveCount(4);

        const names = await page.locator(".track-list .track .name").allTextContents();
        expect(names.length).toBe(4);
        expect(names.every((n) => n.trim().length > 0)).toBe(true);

        // Close by clicking outside
        await page.click("h1");
        await expect(page.locator(".track-list")).toBeHidden();
    });

    test("switching track updates the selected track", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        await page.locator(".track-list .track .name").nth(1).click();
        await page.click(".track-selector .button");
        await expect(page.locator(".track-list .track").nth(0)).not.toHaveClass(/active/);
        await expect(page.locator(".track-list .track").nth(1)).toHaveClass(/active/);
    });

    test("solo silences the other tracks and can be undone", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        const soloButtons = page.locator(".track-list .track .solo");

        await soloButtons.nth(0).click();
        await expect(soloButtons.nth(0)).toHaveClass(/active/);
        // The others say why they are silent, without counting as muted
        await expect(page.getByText("Another track is solo")).toHaveCount(3);
        await expect(page.locator(".track-list .mute.active")).toHaveCount(0);

        // Un-solo restores everything
        await soloButtons.nth(0).click();
        await expect(soloButtons.nth(0)).not.toHaveClass(/active/);
        await expect(page.getByText("Another track is solo")).toHaveCount(0);
    });

    test("mute toggles the track and can be undone", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        const muteButtons = page.locator(".track-list .track .mute");

        await muteButtons.nth(0).click();
        await expect(muteButtons.nth(0)).toHaveClass(/active/);

        await muteButtons.nth(0).click();
        await expect(muteButtons.nth(0)).not.toHaveClass(/active/);
    });

    test("track volume input is accepted", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        const volumeInput = page.locator(".track-list .track input[type=number]").nth(0);

        await volumeInput.fill("60");
        await volumeInput.press("Tab");
        await expect(volumeInput).toHaveValue("60");
    });

    test("switching track keeps the highlighted range", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        const range = await selectBars(page, 1, 3);
        await expect(page.getByRole("button", { name: "Restart" })).toBeVisible();
        await expect(page.locator(".at-selection-handle-start")).toBeVisible();

        await page.click(".track-selector .button");
        await page.locator(".track-list .track .name").nth(1).click();

        await expect(page.locator(".track-selector .button")).toContainText(await page.evaluate(() => window.api.score.tracks[1].name));
        expect(await playbackRange(page)).toEqual(range);
        await expect(page.getByRole("button", { name: "Restart" })).toBeVisible();
        await expect(page.locator(".at-selection-handle-start")).toBeVisible();
    });

    test("switching to the drums track while playing keeps the position", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        // Drums have MIDI program 0 and force a full reload on switch
        const drumsIndex = await page.evaluate(
            () => window.api.score.tracks.findIndex((t) => t.playbackInfo.program === 0),
        );
        expect(drumsIndex).toBeGreaterThan(-1);

        await page.evaluate(() => {
            window.firstApi = window.api;
            window.states = [];
            window.api.tickPosition = window.api.score.masterBars[2].start;
            window.api.playerStateChanged.on((e) => window.states.push(e.state));
            window.states.length = 0;
        });
        await page.keyboard.press("Space");
        await expect.poll(() => page.evaluate(() => window.api.tickPosition > window.api.score.masterBars[2].start + 500)).toBe(true);
        const before = await page.evaluate(() => window.api.tickPosition);

        const displayed = () => page.evaluate(() => window.api.tracks[0].index);
        const isRendered = () => page.evaluate(() => window.api.boundsLookup?.isFinished === true);
        for (const index of [drumsIndex, 0]) {
            await page.click(".track-selector .button");
            await page.locator(".track-list .track .name").nth(index).click();
            await expect.poll(displayed).toBe(index);
            await expect.poll(isRendered).toBe(true);
        }
        expect(await page.evaluate(() => window.api.tickPosition)).toBeGreaterThan(before);
        expect(await page.evaluate(() => [window.api === window.firstApi, window.states])).toEqual([true, [1]]);
    });
});
