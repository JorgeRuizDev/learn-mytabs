import { expect, test } from "./fixtures.ts";
import { AUDIO_FILENAME, findTabId, openTab, playbackRange, selectBars, tickPosition, waitForDemoTab } from "./helpers.ts";

test.describe("toolbar playback controls", () => {
    test("play/pause toggles playback", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.getByRole("button", { name: "Play" }).click();
        await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.api.playerState)).toBe(1);

        await page.getByRole("button", { name: "Pause" }).click();
        await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.api.playerState)).toBe(0);
    });

    test("loop toggles the loop range and persists", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.getByRole("button", { name: "Loop", exact: true }).click();
        await expect(page.getByRole("button", { name: "Loop", exact: true })).toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.api.isLooping)).toBe(true);
        await expect
            .poll(() => page.evaluate(() => localStorage.getItem("tab-1-isLooping")))
            .toBe("true");

        await page.getByRole("button", { name: "Loop", exact: true }).click();
        await expect.poll(() => page.evaluate(() => window.api.isLooping)).toBe(false);
        await expect
            .poll(() => page.evaluate(() => localStorage.getItem("tab-1-isLooping")))
            .toBe("false");
    });

    test("count in toggles, persists and leaves alphaTab's own count off", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.getByRole("button", { name: "Count in", exact: true }).click();
        await expect(page.getByRole("button", { name: "Count in", exact: true })).toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => localStorage.getItem("tab-1-enableCountIn"))).toBe("true");
        expect(await page.evaluate(() => window.api.countInVolume)).toBe(0);

        await page.getByRole("button", { name: "Count in", exact: true }).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem("tab-1-enableCountIn"))).toBe("false");
    });

    test("metronome toggles and is disabled on external audio", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.getByRole("button", { name: "Metronome", exact: true }).click();
        await expect(page.getByRole("button", { name: "Metronome", exact: true })).toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.api.metronomeVolume)).toBe(1);

        // Switching to an external audio source marks it disabled
        await page.click(".audio-selector .button");
        await page.locator(".audio-list .audio.item", { hasText: AUDIO_FILENAME }).click();
        await expect(page.getByRole("button", { name: "Metronome", exact: true })).toHaveClass(/disabled/);
    });

    test("the speed is typed in the bar, and a value out of range is not taken", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");
        const speed = page.locator("#speed");
        const type = async (value: string) => {
            await speed.fill(value);
            await speed.press("Enter");
        };
        await type("50");
        await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(0.5);
        await expect.poll(() => page.evaluate(() => localStorage.getItem("tab-1-speed"))).toBe("50");
        for (const wrong of ["0", "10000", "", "abc"]) {
            await type(wrong);
            await expect(speed).toHaveValue("50");
        }
        await type("62,5");
        await expect(speed).toHaveValue("62.5");
        await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(0.625);
        await speed.fill("90");
        await speed.press("Escape");
        await expect(speed).toHaveValue("62.5");
    });

    test("returning to the start and playing goes from the beginning of the highlighted range", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        const range = await selectBars(page, 1, 3);
        await page.getByRole("button", { name: "Return to the start", exact: true }).click();
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(() => page.evaluate(() => window.api.playerState)).toBe(1);
        await expect.poll(() => tickPosition(page)).toBeGreaterThanOrEqual(range.startTick);

        // The selected range is still locked (not cleared by playing)
        expect(await playbackRange(page)).toEqual(range);
    });
});

test("CA-R68 settings preserve the toggle and return focus to the control", async ({ page, request }) => {
    await waitForDemoTab(request);
    await openTab(page, "synth");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    for (const [name, key] of [["Count in", "c"], ["Metronome", "n"]]) {
        const toggle = button(name);
        const configure = button("Configure " + name);
        for (const pressed of ["false", "true"]) {
            await toggle.hover();
            await expect(configure).toBeVisible();
            await configure.click();
            await expect(toggle).toHaveAttribute("aria-pressed", pressed);
            await page.keyboard.press("Escape");
            await expect(toggle).toBeFocused();
            await toggle.click({ button: "right" });
            await expect(configure).toHaveAttribute("aria-expanded", "true");
            await page.keyboard.press("Escape");
            await page.keyboard.press("Shift+" + key);
            await expect(configure).toHaveAttribute("aria-expanded", "true");
            await page.keyboard.press("Escape");
            await expect(toggle).toHaveAttribute("aria-pressed", pressed);
            await toggle.click();
        }
    }
});

test("CA-R68 and N08 full-width score, anchored speed and compact controls", async ({ page, request }) => {
    await waitForDemoTab(request);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTab(page, "synth");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const checkWidth = () =>
        page.evaluate(() => {
            const score = document.querySelector(".at-surface")!.parentElement!.getBoundingClientRect();
            return [score.left, score.right, document.documentElement.clientWidth];
        });
    const [left, right, width] = await checkWidth();
    expect(left).toBe(0);
    expect(right).toBe(width);
    await button("Play").click();
    await expect.poll(() => page.evaluate(() => window.api.playerState)).toBe(1);
    const speed = page.locator("#speed");
    await button("Configure Speed").click();
    // Right over its control, inside the window
    const over = async () => {
        const popup = (await page.getByRole("dialog", { name: "Speed" }).boundingBox())!;
        const control = (await page.locator('[data-control="speed"]').boundingBox())!;
        return [popup.x < control.x + control.width && popup.x + popup.width > control.x, Math.round(control.y - popup.y - popup.height)];
    };
    expect(await over()).toEqual([true, 10]);
    await button("70%").click();
    await expect(speed).toHaveValue("70");
    await expect(page.locator(".tempo-value")).toContainText("70% of the written");
    // The slider and the number are the same value
    await page.getByLabel("Speed in percent, slider").fill("60");
    await expect(speed).toHaveValue("60");
    await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBe(.6);
    await page.locator("#speed").fill("75");
    await page.locator("#speed").press("Enter");
    await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBe(.75);
    await button("One BPM faster").click();
    await button("Reset the tempo").click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Speed" })).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.closest("[data-control]")?.getAttribute("data-control"))).toBe("speed");
    await page.locator(".track-selector .button").click();
    expect(await checkWidth()).toEqual([left, right, width]);
    expect(await page.evaluate(() => window.api.playerState)).toBe(1);
    await page.setViewportSize({ width: 512, height: 384 });
    await expect(button("All controls")).toBeVisible();
    await expect(button("Pause")).toBeVisible();
    await page.keyboard.press("Escape");
    // What fits stays in the line, and the rest is in "All controls"
    await expect(button("Metronome")).toBeVisible();
    await expect(button("Configure Transpose")).toBeHidden();
    await button("All controls").click();
    await button("Configure Transpose").click();
    const box = await page.getByRole("dialog", { name: "Transpose" }).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(512);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(button("All controls")).toBeFocused();
    await button("Pause").click();
});

test("CA-R68 every control is in the bar without overlaps, also when it is small", async ({ page, request }) => {
    await waitForDemoTab(request);
    await openTab(page, "synth", await findTabId(request, "Patio de sal"));
    await page.getByRole("button", { name: "Loop", exact: true }).click();
    const check = async (width: number, maxHeight: number) => {
        await page.setViewportSize({ width, height: 720 });
        await expect(page.getByRole("button", { name: "All controls", exact: true })).toBeHidden();
        const bounds = await page.locator(".controls .control").evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
        // Without cues nor strumming, which are for the songs of the browser
        expect(bounds).toHaveLength(12);
        let edge = 0;
        for (const { left, right } of bounds) {
            expect(left).toBeGreaterThanOrEqual(edge - 0.1);
            expect(right).toBeLessThanOrEqual(width + 0.1);
            edge = right;
        }
        expect((await page.locator(".toolbar").boundingBox())!.height).toBeLessThanOrEqual(maxHeight);
    };
    for (const width of [1080, 1180, 1280, 1440, 1680, 1920]) await check(width, 122);
    await page.getByRole("button", { name: "Smaller bar" }).click();
    for (const width of [1080, 1440]) await check(width, 86);
    await page.reload();
    await expect(page.getByRole("button", { name: "Larger bar" })).toBeVisible();
});

test.describe("touch controls", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
    test("CA-N08 settings are reachable without hover", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");
        await page.getByRole("button", { name: "Configure Count in" }).tap();
        await expect(page.locator("#countInBars")).toHaveValue("0");
        await page.getByRole("button", { name: "Close", exact: true }).tap();
        await expect(page.getByRole("button", { name: "Count in", exact: true })).toHaveAttribute("aria-pressed", "false");
        // The rest is a tap away, without another menu inside
        await page.getByRole("button", { name: "All controls", exact: true }).tap();
        await page.getByRole("button", { name: "Metronome", exact: true }).tap();
        await expect(page.getByRole("button", { name: "Metronome", exact: true })).toHaveAttribute("aria-pressed", "true");
    });
});
