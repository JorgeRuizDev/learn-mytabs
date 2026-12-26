// Practice cases of specs/05 with score A ("Patio de sal"). Bars are one-based in the names.
import { expect, type Page, test } from "./fixtures.ts";
import { AUDIO_FILENAME, barStartTick, beatPosition, clicks, currentBarIndex, findTabId, logClicks, openTab, playerState, tickPosition, waitForDemoTab } from "./helpers.ts";

/** Measures time, so `deno task verify` runs it with less load. */
const TIMING = { tag: "@timing" };

/** Log the count-in clicks and what the player does, on one clock. */
async function openA(page: Page, request) {
    await logClicks(page);
    await waitForDemoTab(request);
    const id = await findTabId(request, "Patio de sal");
    await openTab(page, "synth", id);
    await page.evaluate(() => {
        window.events = [];
        window.api.playerStateChanged.on((e) => window.events.push({ at: performance.now(), state: e.state, stopped: e.stopped }));
        window.api.playerFinished.on(() => window.events.push({ at: performance.now(), finished: true }));
    });
    return id;
}

const range = (page: Page) =>
    page.evaluate(() => {
        const r = window.api.playbackRange;
        const bars = window.api.score.masterBars;
        return r && [bars.findIndex((b) => b.start === r.startTick) + 1, bars.findIndex((b) => b.start + b.calculateDuration() === r.endTick + 1) + 1];
    });
const goToBar = async (page: Page, bar: number) => {
    const pos = await beatPosition(page, bar - 1, 0);
    await page.mouse.click(pos.x, pos.y);
    await expect.poll(() => currentBarIndex(page)).toBe(bar - 1);
};
async function selectLoop(page: Page, from: number, to: number) {
    await goToBar(page, to);
    await page.getByRole("button", { name: "Loop", exact: true }).click();
    await page.keyboard.press("Shift+l");
    await page.getByLabel("First bar").fill(String(from));
    await page.getByLabel("First bar").press("Enter");
    await expect.poll(() => range(page)).toEqual([from, to]);
}
async function setLeadIn(page: Page, bars: number, lapMode?: string, lapBars?: number) {
    await page.keyboard.press("Shift+c");
    await page.locator("#countInBars").fill(String(bars));
    await page.locator("#countInBars").press("Enter");
    if (lapMode) await page.locator("#lapMode").selectOption(lapMode);
    if (lapBars) {
        await page.locator("#lapBars").fill(String(lapBars));
        await page.locator("#lapBars").press("Enter");
    }
}

test("CA-R11 click, double click, pause, resume, return and end", TIMING, async ({ page, request }) => {
    test.setTimeout(60_000);
    await openA(page, request);

    await goToBar(page, 2);
    await page.waitForTimeout(600);
    expect(await playerState(page)).toBe(0);

    const pos = await beatPosition(page, 1, 0);
    await page.mouse.dblclick(pos.x, pos.y);
    await expect.poll(() => playerState(page)).toBe(1);
    await expect.poll(() => currentBarIndex(page)).toBe(2);
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(0);
    await page.waitForTimeout(300);
    const paused = await tickPosition(page);
    await page.waitForTimeout(700);
    expect(await tickPosition(page)).toBe(paused);
    expect(await currentBarIndex(page)).toBe(2);

    await page.keyboard.press("Space");
    await expect.poll(() => tickPosition(page)).toBeGreaterThan(paused + 300);
    expect(await currentBarIndex(page)).toBe(2);

    await page.keyboard.press("Backspace");
    await expect.poll(() => playerState(page)).toBe(0);
    await expect.poll(() => currentBarIndex(page)).toBe(0);

    await page.getByLabel("Go to section").selectOption({ label: "Salida" });
    await expect.poll(() => currentBarIndex(page)).toBe(4);
    await page.evaluate(() => (window.events.length = 0));
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.events.some((e) => e.finished));
    const ms = await page.evaluate(() => window.events.find((e) => e.finished).at - window.events.find((e) => e.state === 1).at);
    console.log("Salida to the end:", Math.round(ms), "ms");
    expect(Math.abs(ms - 4000)).toBeLessThan(400);
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    await expect.poll(() => currentBarIndex(page)).toBe(0);
});

test("CA-R12 scrolling away keeps the music and the page until asked to follow", async ({ page, request }) => {
    await page.setViewportSize({ width: 1000, height: 420 });
    await page.addInitScript(() => localStorage.setItem("userSetting", JSON.stringify({ barsPerRow: 1 })));
    await openA(page, request);
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(1);

    await page.mouse.move(500, 150);
    await page.mouse.wheel(0, 5000);
    const follow = page.getByRole("button", { name: "Follow the cursor" });
    await expect(follow).toBeVisible();
    await page.waitForTimeout(500);
    const scrolled = await page.evaluate(() => scrollY);
    expect(scrolled).toBeGreaterThan(100);
    // Two systems go by
    await expect.poll(() => currentBarIndex(page)).toBe(2);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
    expect(await playerState(page)).toBe(1);

    await follow.click();
    await expect(follow).toBeHidden();
    const isCursorVisible = () =>
        page.evaluate(() => {
            const r = document.querySelector(".at-cursor-bar").getBoundingClientRect();
            return r.top >= 0 && r.bottom <= document.querySelector(".toolbar").getBoundingClientRect().top;
        });
    await expect.poll(isCursorVisible).toBe(true);
    const bar = await currentBarIndex(page);
    await expect.poll(() => currentBarIndex(page)).toBeGreaterThan(bar);
    await expect.poll(isCursorVisible).toBe(true);
    expect(await page.evaluate(() => window.events.slice(window.events.findIndex((e) => e.state === 1)).map((e) => e.state))).toEqual([1]);
});

test("CA-R13 loop of one bar, edges by keyboard and pointer, and leaving it", async ({ page, request }) => {
    await openA(page, request);
    await goToBar(page, 2);
    await page.keyboard.press("l");
    await expect.poll(() => range(page)).toEqual([2, 2]);

    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.events.filter((e) => e.finished).length >= 2);
    expect(await currentBarIndex(page)).toBe(1);

    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => range(page)).toEqual([2, 4]);
    await expect.poll(() => currentBarIndex(page)).toBe(3);
    await expect.poll(() => currentBarIndex(page)).toBe(1);

    // The bar of rests has a single beat
    const handle = await page.locator(".at-selection-handle-start").boundingBox();
    const target = await beatPosition(page, 2, 0);
    await page.mouse.move(handle!.x + 2, handle!.y + 10);
    await page.mouse.down();
    await page.mouse.move(target.x + 10, target.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => range(page)).toEqual([3, 4]);

    // Crossing the edges is not accepted
    await page.keyboard.press("Shift+l");
    await page.getByLabel("Last bar").fill("1");
    await page.getByLabel("Last bar").press("Enter");
    await expect.poll(() => range(page)).toEqual([3, 3]);
    await expect(page.getByLabel("Last bar")).toHaveValue("3");
    await expect(page.locator(".at-selection-handle-end")).toBeVisible();
    await expect(page.locator(".at-selection-single")).toBeVisible();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => range(page)).toEqual([3, 4]);

    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(0);
    await page.keyboard.press("Backspace");
    await expect.poll(() => currentBarIndex(page)).toBe(2);

    await page.keyboard.press("Space");
    await expect.poll(() => tickPosition(page)).toBeGreaterThan((await barStartTick(page, 2)) + 500);
    const before = await tickPosition(page);
    await page.keyboard.press("l");
    expect(await tickPosition(page)).toBeGreaterThanOrEqual(before);
    await expect.poll(() => currentBarIndex(page)).toBe(4);
    expect(await range(page)).toBeNull();
});

/** Where a note of the displayed track starts and ends, in ticks. */
const noteTicks = (page: Page, bar: number, beat: number) =>
    page.evaluate(([bar, beat]) => {
        const found = window.api.tracks[0].staves[0].bars[bar].voices[0].beats[beat];
        return [found.absolutePlaybackStart, found.absolutePlaybackStart + found.playbackDuration];
    }, [bar, beat]);
const loopTicks = (page: Page) => page.evaluate(() => window.api.playbackRange && [window.api.playbackRange.startTick, window.api.playbackRange.endTick + 1]);
async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
}

test("CA-R13 loop between two notes, by pointer and keyboard", async ({ page, request }) => {
    await openA(page, request);
    const [from] = await noteTicks(page, 0, 2);
    const [, to] = await noteTicks(page, 1, 1);
    expect(from % 3840).toBeGreaterThan(0);
    await dragTo(page, await beatPosition(page, 0, 2), await beatPosition(page, 1, 1));
    await expect.poll(() => loopTicks(page)).toEqual([from, to]);
    await page.keyboard.press("Shift+l");
    await expect(page.locator(".loop-bars")).toContainText("from beat");
    await expect(page.locator(".loop-bars")).toContainText("until beat");

    // It repeats from the note, without the start of its bar
    await page.keyboard.press("l");
    await expect.poll(() => loopTicks(page)).toEqual([from, to]);
    await page.keyboard.press("Space");
    let lowest = Infinity;
    const until = Date.now() + 6000;
    while (Date.now() < until && (await page.evaluate(() => window.events.filter((e) => e.finished).length)) < 2) {
        lowest = Math.min(lowest, await tickPosition(page));
    }
    expect(await page.evaluate(() => window.events.filter((e) => e.finished).length)).toBeGreaterThanOrEqual(2);
    expect(lowest).toBeGreaterThanOrEqual(from - 1);
    await page.keyboard.press("Space");

    // One note at a time, and never empty
    await page.keyboard.press("Alt+Shift+ArrowLeft");
    await expect.poll(() => loopTicks(page)).toEqual([from, (await noteTicks(page, 1, 0))[1]]);
    await page.keyboard.press("Control+Alt+Shift+ArrowLeft");
    await expect.poll(() => loopTicks(page)).toEqual([(await noteTicks(page, 0, 1))[0], (await noteTicks(page, 1, 0))[1]]);
    for (let i = 0; i < 8; i++) await page.keyboard.press("Alt+Shift+ArrowLeft");
    await expect.poll(() => loopTicks(page)).toEqual(await noteTicks(page, 0, 1));
    await expect(page.locator(".at-selection-single")).toBeVisible();

    // The handles go to notes, and holding one still does not move it
    const handle = async (name: string) => {
        const box = (await page.locator(".at-selection-handle-" + name).boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const end = await handle("end");
    await dragTo(page, end, { x: end.x + 3, y: end.y });
    expect(await loopTicks(page)).toEqual(await noteTicks(page, 0, 1));
    await dragTo(page, await handle("end"), await beatPosition(page, 1, 2));
    await expect.poll(() => loopTicks(page)).toEqual([(await noteTicks(page, 0, 1))[0], (await noteTicks(page, 1, 2))[1]]);

    // The number fields still take whole bars
    await page.keyboard.press("Shift+l");
    await page.getByLabel("Last bar").fill("3");
    await page.getByLabel("Last bar").press("Enter");
    await expect.poll(async () => (await loopTicks(page))![1]).toBe(await barStartTick(page, 3));
});

test("R14 returning to the start while playing counts and plays again, with the chosen clicks", async ({ page, request }) => {
    await openA(page, request);
    await goToBar(page, 2);
    await page.keyboard.press("l");
    await page.getByRole("button", { name: "Count in", exact: true }).click();
    await expect(page.locator(".help").getByText("every lap", { exact: true })).toBeVisible();
    await page.locator(".practice-button").click();
    await page.getByLabel("Clicks per bar").selectOption("2");
    await expect(page.locator(".count-in-preview")).toContainText("2 clicks · 2 s");
    // Escape would give the focus to the button, and Space would press it
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.keyboard.press("Space");
    await expect.poll(() => tickPosition(page)).toBeGreaterThan(3840 + 700);
    await page.keyboard.press("Backspace");
    await page.waitForFunction(() => window.clicks.length === 4);
    const all = await clicks(page);
    expect(Math.abs(all[3].at - all[2].at - 1000)).toBeLessThan(15);
    expect(all.map((c) => c.accent)).toEqual([true, false, true, false]);
    await expect.poll(() => playerState(page)).toBe(1);
    expect(await currentBarIndex(page)).toBe(1);
    // And the next lap counts too
    await expect.poll(async () => (await clicks(page)).length).toBe(6);

    // Stopped, it only goes back
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(0);
    const before = (await clicks(page)).length;
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(500);
    expect((await clicks(page)).length).toBe(before);
});

for (
    const { name, lapMode, lapBars, expected } of [
        { name: "same", lapMode: "same", lapBars: undefined, expected: 6 },
        { name: "one bar", lapMode: "custom", lapBars: 1, expected: 3 },
        { name: "none", lapMode: "none", lapBars: undefined, expected: 0 },
    ]
) {
    test(`CA-R14 two bars of lead-in, laps: ${name}`, TIMING, async ({ page, request }) => {
        test.setTimeout(60_000);
        await openA(page, request);
        await selectLoop(page, 5, 6);
        await setLeadIn(page, 2, lapMode, lapBars);
        await expect(page.locator(".count-in-preview")).toContainText("6 clicks · 4 s · accent on 1, 4");
        await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await page.keyboard.press("Space");
        await expect(page.locator(".count-in-display")).toContainText("Bar 2 of 2");
        await page.waitForFunction(() => window.events.some((e) => e.state === 1));

        const first = await clicks(page);
        expect(first.map((c) => c.accent)).toEqual([true, false, false, true, false, false]);
        expect(Math.abs(first[5].at - first[0].at - 5 * 666.67)).toBeLessThan(15);
        const startedAt = await page.evaluate(() => window.events.find((e) => e.state === 1).at);
        console.log(name, "- first click to playing:", Math.round(startedAt - first[0].at), "ms");
        expect(Math.abs(startedAt - first[0].at - 4000)).toBeLessThan(150);

        await page.waitForFunction(() => window.events.some((e) => e.finished), undefined, { timeout: 15000 });
        await page.waitForTimeout(expected * 667 + 700);
        expect((await clicks(page)).length - 6).toBe(expected);
        expect(await playerState(page)).toBe(1);
        expect(await currentBarIndex(page)).toBe(4);
    });
}

test("CA-R14 zero turns both off, cancel leaves nothing and resume does not count", async ({ page, request }) => {
    await openA(page, request);
    await selectLoop(page, 5, 6);
    await setLeadIn(page, 2);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());

    // Cancel on the second click
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.clicks.length === 6 && performance.now() > window.clicks[1].at + 100);
    await page.getByRole("button", { name: "Cancel" }).click();
    expect((await clicks(page)).length).toBe(2);
    await page.waitForTimeout(3500);
    expect(await playerState(page)).toBe(0);
    expect(await currentBarIndex(page)).toBe(4);

    await setLeadIn(page, 0);
    await expect(page.locator("#lapMode")).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.evaluate(() => (window.clicks.length = 0));
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(1);

    // The quick toggle brings the two bars back
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(0);
    await page.keyboard.press("c");
    await page.waitForTimeout(300);
    const paused = await tickPosition(page);
    await page.keyboard.press("Space");
    await expect.poll(() => tickPosition(page)).toBeGreaterThan(paused + 200);
    expect(await clicks(page)).toEqual([]);
    await expect.poll(() => page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith("-countIn"))))).toContain('"bars":2');
});

test("CA-R16 tempo through the change, one BPM step, reset and reload", TIMING, async ({ page, request }) => {
    test.setTimeout(60_000);
    const id = await openA(page, request);
    const tempo = page.locator(".tempo-value");
    await page.keyboard.press("v");
    await page.locator("#speed").fill("75");
    await page.locator("#speed").press("Enter");
    await expect(tempo).toContainText("90 BPM");
    await expect(tempo).toContainText("written 120");
    await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBe(0.75);

    await page.keyboard.press("Space");
    await expect(tempo).toContainText("67.5 BPM", { timeout: 15000 });
    await expect(tempo).toContainText("written 90");
    await page.waitForFunction(() => window.events.some((e) => e.finished));
    const ms = await page.evaluate(() => window.events.find((e) => e.finished).at - window.events.find((e) => e.state === 1).at);
    console.log("Score at 75 %:", Math.round(ms), "ms");
    expect(Math.abs(ms - 16000)).toBeLessThan(400);

    await expect(tempo).toContainText("written 120");
    await page.getByRole("button", { name: "One BPM faster" }).click();
    await expect(tempo).toContainText("91 BPM");
    await expect.poll(() => page.evaluate(() => window.api.playbackSpeed)).toBeCloseTo(91 / 120, 5);

    await openTab(page, undefined, id);
    await page.keyboard.press("v");
    await expect(tempo).toContainText("91 BPM");
    await page.getByRole("button", { name: "Reset the tempo" }).click();
    await expect(tempo).toContainText("120 BPM");
    expect(await page.evaluate(() => [0, 4].map((i) => window.api.score.masterBars[i].tempoAutomations[0].value))).toEqual([120, 90]);
});

test("Integrated: bars 5 and 6 at 75 % with a bar of count each lap take 8 s per lap", TIMING, async ({ page, request }) => {
    test.setTimeout(60_000);
    await openA(page, request);
    await selectLoop(page, 5, 6);
    await setLeadIn(page, 1);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press("v");
    await page.locator("#speed").fill("75");
    await page.locator("#speed").press("Enter");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.clicks.length === 9, undefined, { timeout: 30000 });
    const at = (await clicks(page)).map((c) => c.at);
    console.log("Laps:", Math.round(at[3] - at[0]), "and", Math.round(at[6] - at[3]), "ms");
    expect(Math.abs(at[2] - at[0] - 2 * 888.9)).toBeLessThan(15);
    expect(Math.abs(at[6] - at[0] - 16000)).toBeLessThan(500);
});

test("R15 R17 say why they are not available with a recording", async ({ page, request }) => {
    await waitForDemoTab(request);
    await openTab(page, `audio-${AUDIO_FILENAME}`);
    const metronome = page.getByRole("button", { name: "Metronome", exact: true });
    await expect(metronome).toHaveAttribute("aria-disabled", "true");
    await metronome.click({ force: true });
    await expect(page.locator(".vue-notification")).toContainText("confirm them to use the metronome");
    await expect(metronome).toHaveAttribute("aria-pressed", "false");
    await page.locator(".practice-button").click();
    await expect(page.getByLabel("One semitone up")).toBeDisabled();
});

test("R17 transposes the sound only, and is kept", async ({ page, request }) => {
    const id = await openA(page, request);
    await page.evaluate(() => {
        window.pitches = [];
        const original = window.api.changeTrackTranspositionPitch.bind(window.api);
        window.api.changeTrackTranspositionPitch = (tracks, n) => (window.pitches.push([tracks.length, n]), original(tracks, n));
    });
    await page.locator(".practice-button").click();
    await page.getByLabel("One semitone up").click();
    await page.getByLabel("One semitone up").click();
    await expect(page.locator(".transpose-value")).toHaveText("+2");
    expect(await page.evaluate(() => window.pitches.at(-1))).toEqual([2, 2]);
    expect(await page.evaluate(() => window.api.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret)).toBe(5);
    await openTab(page, undefined, id);
    await page.locator(".practice-button").click();
    await expect(page.locator(".transpose-value")).toHaveText("+2");
});

test("R22 bars per line and audio delay are remembered, the delay outside the shared settings", async ({ page, request }) => {
    await page.goto("/settings");
    await page.locator("#barsPerRow").selectOption("3");
    await openA(page, request);
    expect(await page.evaluate(() => window.api.boundsLookup.staffSystems.map((s) => s.bars.length))).toEqual([3, 3]);
    await page.locator(".practice-button").click();
    await page.locator("#audioLatency").fill("40");
    await page.locator("#audioLatency").press("Enter");
    expect(await page.evaluate(() => [localStorage.getItem("audioLatencyMs"), localStorage.getItem("userSetting").includes("atency")])).toEqual(["40", false]);
    await page.keyboard.press("Space");
    await expect.poll(() => currentBarIndex(page)).toBe(1);
    await expect.poll(() => playerState(page)).toBe(1);
});

test("B4 N04 fields keep their keys, controls work with the keyboard and a click does not steal Space", async ({ page, request }) => {
    await openA(page, request);
    await page.keyboard.press("v");
    await page.locator("#speed").focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("l");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(300);
    expect(await playerState(page)).toBe(0);
    expect(await range(page)).toBeNull();
    await page.keyboard.press("Escape");

    const countIn = page.getByRole("button", { name: "Count in", exact: true });
    await countIn.focus();
    await page.keyboard.press("Space");
    await expect(countIn).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => window.clicks.length)).toBe(0);
    await countIn.press("Space");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());

    await page.getByRole("button", { name: "Metronome", exact: true }).click();
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(1);
    await expect(page.getByRole("button", { name: "Metronome", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("B3 the track list shows the applied volume when opened again", async ({ page, request }) => {
    await openA(page, request);
    // While playing, the page is drawn again and must not wipe out what is typed
    await page.keyboard.press("Space");
    await expect.poll(() => playerState(page)).toBe(1);
    await page.click(".track-selector .button");
    await page.getByLabel("Volume of Bajo").fill("25");
    await page.waitForTimeout(2500);
    await page.getByLabel("Volume of Bajo").press("Enter");
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(page.locator(".track-list")).toBeHidden();
    await page.click(".track-selector .button");
    await expect(page.getByLabel("Volume of Bajo")).toHaveValue("25");
});

test("R14 a lap counts with a recording too", async ({ page, request }) => {
    await openA(page, request);
    await openTab(page, `audio-${AUDIO_FILENAME}`);
    await page.evaluate(() => {
        const bars = window.api.score.masterBars;
        window.api.playbackRange = { startTick: bars[1].start, endTick: bars[2].start - 1 };
    });
    await page.getByRole("button", { name: "Count in", exact: true }).click();
    await page.evaluate(() => (window.clicks.length = 0));
    if (!(await page.evaluate(() => localStorage.getItem("tab-1-isLooping") === "true"))) {
        await page.getByRole("button", { name: "Loop", exact: true }).click();
    }
    await page.keyboard.press("Space");
    const beats = await page.evaluate(() => window.api.score.masterBars[1].timeSignatureNumerator);
    await expect.poll(() => page.evaluate(() => !document.querySelector("audio").paused), { timeout: 15000 }).toBe(true);
    expect((await clicks(page)).length).toBe(beats);
    await expect.poll(async () => (await clicks(page)).length, { timeout: 20000 }).toBe(beats * 2);
    await expect.poll(() => page.evaluate(() => !document.querySelector("audio").paused), { timeout: 15000 }).toBe(true);
    expect(await currentBarIndex(page)).toBe(1);
});
