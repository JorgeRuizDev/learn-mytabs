import { expect, test } from "./fixtures.ts";
import { findTabId, openTab, playbackRange, selectBars, waitForDemoTab } from "./helpers.ts";

test.describe("track controls", () => {
    test("track list opens, lists the tracks and closes", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        await expect(page.locator(".track-list")).toBeVisible();
        // The first row is the volume of all of them
        await expect(page.locator(".track-list .track")).toHaveCount(5);

        const names = await page.locator(".track-list .track .name").allTextContents();
        expect(names.length).toBe(5);
        expect(names[0]).toBe("All instruments");
        expect(names.every((n) => n.trim().length > 0)).toBe(true);

        // Close by clicking outside
        await page.click("h1");
        await expect(page.locator(".track-list")).toBeHidden();
    });

    test("switching track updates the selected track", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.click(".track-selector .button");
        await page.locator(".track-list .track .name").nth(2).click();
        await page.click(".track-selector .button");
        await expect(page.locator(".track-list .track").nth(1)).not.toHaveClass(/active/);
        await expect(page.locator(".track-list .track").nth(2)).toHaveClass(/active/);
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
        await expect(page.locator(".at-selection-handle-start")).toBeVisible();
        await expect(page.locator(".at-selection-handle-start")).toBeVisible();

        await page.click(".track-selector .button");
        await page.locator(".track-list .track .name").nth(2).click();

        await expect(page.locator(".track-selector .button")).toContainText(await page.evaluate(() => window.api.score.tracks[1].name));
        expect(await playbackRange(page)).toEqual(range);
        await expect(page.locator(".at-selection-handle-start")).toBeVisible();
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
            await page.locator(".track-list .track .name").nth(index + 1).click();
            await expect.poll(displayed).toBe(index);
            await expect.poll(isRendered).toBe(true);
        }
        expect(await page.evaluate(() => window.api.tickPosition)).toBeGreaterThan(before);
        expect(await page.evaluate(() => [window.api === window.firstApi, window.states])).toEqual([true, [1]]);
    });
});

test("CA-R19 several tracks share the position, and showing them does not change what is heard", async ({ page, request }) => {
    await waitForDemoTab(request);
    await openTab(page, "synth", await findTabId(request, "Estudio multipista"));
    await page.locator(".track-selector .button").click();
    const row = (name: string) => page.locator(".track-list").getByRole("group", { name, exact: true });
    const shown = () => page.evaluate(() => window.api.tracks.map((track) => track.name.trim()));
    await page.getByRole("switch", { name: "Multitrack" }).click();
    expect(await shown()).toEqual(["Limpia"]);
    // Anywhere on the row
    await row("Bajo").locator("small").click();
    await expect(row("Bajo")).toHaveClass(/active/);
    await expect.poll(shown).toEqual(["Limpia", "Bajo"]);

    // The bass is seen and not heard, and the guitar is heard and not seen
    await row("Bajo").getByRole("button", { name: "Mute" }).click();
    await row("Limpia").locator(".name").click();
    await expect.poll(shown).toEqual(["Bajo"]);
    await expect(row("Limpia")).not.toHaveClass(/active/);
    await expect(row("Limpia").getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
    await expect(row("Bajo").getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
    // The last one stays
    await row("Bajo").locator(".name").click();
    expect(await shown()).toEqual(["Bajo"]);

    await row("Limpia").locator(".name").click();
    await row("Batería").locator(".name").click();
    await expect.poll(shown).toEqual(["Bajo", "Limpia", "Batería"]);
    await page.waitForFunction(() => window.api.boundsLookup?.isFinished);
    await page.evaluate(() => window.api.tickPosition = 4 * 3840 + 2 * 960);
    // The same place for all of them, under a single cursor
    const places = await page.evaluate(() => {
        const bar = window.api.boundsLookup!.findMasterBarByIndex(4)!;
        return bar.bars.map(({ beats }) => Math.round(beats[2].onNotesX));
    });
    expect(places.length).toBe(3);
    expect(Math.max(...places) - Math.min(...places)).toBeLessThanOrEqual(1);
    await expect(row("Bajo").getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await page.waitForFunction(() => window.api?.boundsLookup?.isFinished);
    expect(await shown()).toEqual(["Bajo", "Limpia", "Batería"]);
});
