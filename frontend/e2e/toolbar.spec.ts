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

    test("speed input changes, clamps and persists", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        await page.getByRole("button", { name: "Speed", exact: true }).click();
        const speedInput = page.locator(".select-percentage input");

        await speedInput.fill("50");
        await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(0.5);

        // Clamped to 20%
        await speedInput.fill("0");
        await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(0.2);

        // Clamped to 1000%
        await speedInput.fill("10000");
        await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(10);
        await expect
            .poll(() => page.evaluate(() => localStorage.getItem("tab-1-speed")))
            .toBe("1000");
    });

    test("restart plays from the beginning of the highlighted range", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");

        const range = await selectBars(page, 1, 3);
        const restart = page.getByRole("button", { name: "Restart" });
        await expect(restart).toBeVisible();

        await restart.click();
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
    for (const [name, key] of [["Loop", "l"], ["Count in", "c"], ["Metronome", "n"]]) {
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
    await button("Speed").click();
    await page.locator("#speed").fill("75");
    await page.locator("#speed").press("Enter");
    await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBe(.75);
    await button("One BPM faster").click();
    await button("Reset the tempo").click();
    await page.keyboard.press("Escape");
    await expect(button("Speed")).toBeFocused();
    await page.locator(".track-selector .button").click();
    expect(await checkWidth()).toEqual([left, right, width]);
    expect(await page.evaluate(() => window.api.playerState)).toBe(1);
    await page.setViewportSize({ width: 512, height: 384 });
    await expect(button("More")).toBeVisible();
    await expect(button("Pause")).toBeVisible();
    await page.keyboard.press("Escape");
    await button("More").click();
    await button("Configure Loop").click();
    const box = await page.getByRole("dialog", { name: "Loop" }).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(512);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(button("More")).toBeFocused();
    await button("Pause").click();
});

test("transport and section controls stay separate at desktop breakpoints", async ({ page, request }) => {
    await waitForDemoTab(request);
    await openTab(page, "synth", await findTabId(request, "Patio de sal"));
    await page.getByRole("button", { name: "Loop", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restart" })).toBeVisible();
    for (const width of [1180, 1280, 1301, 1401, 1440, 1551, 1920]) {
        await page.setViewportSize({ width, height: 720 });
        const bounds = await page.locator(".toolbar .button, .section-select").evaluateAll(controls =>
            controls.map(control => {
                const { left, right } = control.getBoundingClientRect();
                return { left, right };
            })
        );
        expect(bounds.length).toBeGreaterThan(10);
        await expect(page.locator(".toolbar .button:not(:has(svg))")).toHaveCount(0);
        let edge = 0;
        for (const { left, right } of bounds) {
            expect(left).toBeGreaterThanOrEqual(edge);
            expect(right).toBeLessThanOrEqual(width);
            edge = right;
        }
    }
});

test.describe("touch controls", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
    test("CA-N08 settings are reachable without hover", async ({ page, request }) => {
        await waitForDemoTab(request);
        await openTab(page, "synth");
        await page.getByRole("button", { name: "More", exact: true }).tap();
        await page.getByRole("button", { name: "Configure Count in" }).tap();
        await expect(page.locator("#countInBars")).toHaveValue("0");
        await page.getByRole("button", { name: "Close", exact: true }).tap();
        await page.getByRole("button", { name: "More", exact: true }).tap();
        await expect(page.getByRole("button", { name: "Count in", exact: true })).toHaveAttribute("aria-pressed", "false");
    });
});
