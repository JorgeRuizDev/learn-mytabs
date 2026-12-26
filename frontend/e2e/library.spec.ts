import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures.ts";
import { browserLibrary } from "./helpers.ts";

const score = readFileSync(new URL("../../extra/e2e-test.gp", import.meta.url));

async function importFile(page: Page, name: string, buffer: Buffer) {
    await page.goto("/new-tab");
    await page.locator('input[type="file"]').setInputFiles({ name, buffer, mimeType: "application/octet-stream" });
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("button", { name: "Add to library", exact: true }).click();
    await page.waitForFunction(() => window.api?.player?.isReadyForPlayback);
}

test("local library plays and round-trips a song without a backend", async ({ page }) => {
    await browserLibrary(page);
    const apiRequests: string[] = [];
    page.on("request", request => {
        if (/\/(api|socket\.io)\//.test(request.url())) apiRequests.push(request.url());
    });
    await importFile(page, "song.gp", score);
    const song = page.url();
    await page.getByRole("button", { name: "Loop", exact: true }).click();
    await page.keyboard.press("Shift+l");
    await page.getByLabel("Last bar").fill("3");
    await page.getByLabel("Last bar").blur();
    await page.getByRole("button", { name: "Count in", exact: true }).click();
    await page.getByRole("button", { name: "Cues", exact: true }).click();
    await page.getByLabel("New cue").fill("Verse");
    await page.getByRole("button", { name: /Add at bar/ }).click();
    await expect(page.getByRole("group", { name: "Edit Verse" })).toBeVisible();
    await page.reload();
    await page.waitForFunction(() => window.api?.player?.isReadyForPlayback);
    await page.keyboard.press("Shift+l");
    await expect(page.getByLabel("Last bar")).toHaveValue("3");
    await expect(page.getByRole("button", { name: "Count in", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Folder", { exact: true }).fill("Practice");
    await page.getByLabel("Subfolder").fill("Warmups");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Tab info updated successfully")).toBeVisible();
    await page.getByRole("link", { name: "Media" }).click();
    await page.route("https://www.youtube.com/**", route => route.fulfill({ body: "" }));
    await page.locator("#basic-url").fill("https://youtu.be/M7lc1UVf-VE");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.locator(".youtube-item input").fill("1.2");
    await page.locator(".youtube-item").getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Sync saved")).toBeVisible();
    await page.goto("/");
    await expect(page.getByText("Practice / Warmups")).toBeVisible();
    const download = async (name: string) => {
        const pending = page.waitForEvent("download");
        await page.locator(".home-col-tablist").getByRole("button", { name, exact: true }).click();
        return readFileSync(await (await pending).path());
    };
    expect(await download("GP")).toEqual(score);
    const gpc = await download("GPC");
    expect(gpc.subarray(0, 2).toString()).toBe("PK");
    await importFile(page, "song.gpc", gpc);
    expect(page.url()).not.toBe(song);
    await page.keyboard.press("Shift+l");
    await expect(page.getByLabel("Last bar")).toHaveValue("3");
    await expect(page.getByRole("option", { name: "Verse" })).toHaveCount(1);
    await page.getByRole("button", { name: "Count in", exact: true }).click();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForFunction(() => window.api.tickPosition > 0);
    await page.goto(song);
    await expect(page.getByRole("button", { name: "Count in", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("link", { name: "Media" }).click();
    await expect(page.locator(".youtube-item input")).toHaveValue("1.2");
    expect(apiRequests).toEqual([]);
});

test("selective account sync and playback while Supabase is unavailable", async ({ page }) => {
    await browserLibrary(page, true);
    await importFile(page, "first.gp", score);
    await importFile(page, "second.gp", score);
    await page.goto("/");
    await page.getByLabel("New list name").fill("Gira");
    await page.getByRole("button", { name: "Create", exact: true }).first().click();
    for (const index of [0, 1]) {
        await page.getByRole("button", { name: "Lists…" }).nth(index).click();
        await page.getByRole("dialog", { name: /Lists with/ }).getByLabel("Gira").check();
        await page.getByRole("button", { name: "Done" }).click();
    }
    await expect(page.getByRole("link", { name: "Gira 2" })).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("button", { name: "Continue with Microsoft" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();

    const owner = "82086e87-c05e-4023-adec-723107c1834d";
    const session = {
        user: { id: owner, email: "test@example.com" },
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        access_token: "mock-token",
        refresh_token: "mock-refresh",
    };
    let row: { owner: string; id: string; manifest: { fav: boolean } | null } | undefined;
    let uploads = 0;
    let available = true;
    await page.route("**/rest/v1/songs**", async route => {
        if (!available) return route.fulfill({ status: 503, json: { message: "Cloud unavailable" } });
        const request = route.request();
        if (request.method() === "GET") return route.fulfill({ json: row ? [row] : [] });
        row = request.postDataJSON();
        await route.fulfill({ json: [{ id: row.id }] });
    });
    await page.route("**/storage/v1/object/song-files/**", route => {
        uploads++;
        return route.fulfill({ json: { Key: route.request().url() } });
    });
    await page.evaluate(session => localStorage.setItem("sb-127-auth-token", JSON.stringify(session)), session);
    await page.reload();
    await page.getByRole("button", { name: "Upload local songs (2)" }).click();
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: "Move and sync (1)" }).click();
    await expect.poll(() => uploads).toBe(1);
    await expect.poll(() => row?.owner).toBe(owner);
    await expect(page.getByRole("button", { name: "Upload local songs (1)" })).toBeVisible();
    await page.locator(".home-col-tablist .fav-btn").click();
    await expect.poll(() => row?.manifest?.fav).toBe(true);
    expect(uploads).toBe(1);

    // R05 R06: the song takes its place in the list, and the trash works with the account
    await expect(page.getByRole("link", { name: "Gira 1" })).toBeVisible();
    await page.route("**/storage/v1/object/song-files", route => route.fulfill({ json: [] }));
    await page.getByLabel("Delete", { exact: true }).click();
    await expect.poll(() => row?.manifest).toBe(null);
    await page.getByRole("link", { name: "Trash 1" }).click();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect.poll(() => row?.manifest?.fav).toBe(true);
    await expect.poll(() => uploads).toBe(2);
    await page.getByRole("link", { name: "Gira 1" }).click();
    await expect(page.locator(".song-row")).toHaveCount(1);

    // A second browser profile starts with an empty IndexedDB.
    const other = await page.context().browser()!.newPage();
    await browserLibrary(other, true);
    await other.addInitScript(session => localStorage.setItem("sb-127-auth-token", JSON.stringify(session)), session);
    await other.route("**/rest/v1/songs**", route => route.fulfill({ json: [row] }));
    await other.route("**/storage/v1/object/**", route => route.fulfill({ body: score, contentType: "application/octet-stream" }));
    await other.goto("/");
    await expect(other.locator(".home-col-tablist .fav-active")).toBeVisible();
    await other.locator(".home-col-tablist .info").click();
    await other.waitForFunction(() => window.api?.player?.isReadyForPlayback);
    await other.close();

    // The test deliberately returns HTTP 503 to exercise the cached library.
    test.info().annotations.push({ type: "expect-errors" });
    available = false;
    await page.reload();
    await expect(page.getByText("Cloud unavailable")).toBeVisible();
    await page.locator(".home-col-tablist .info").click();
    await page.waitForFunction(() => window.api?.player?.isReadyForPlayback);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForFunction(() => window.api.tickPosition > 0);
});

test("R13 a loop between notes and the clicks per bar are kept, and travel with the song", async ({ page }) => {
    await browserLibrary(page);
    await page.goto("/new-tab");
    await page.locator('input[type="file"]').setInputFiles({ name: "demo.gp", mimeType: "application/octet-stream", buffer: readFileSync("../extra/demo-tab.gp") });
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("button", { name: "Add to library", exact: true }).click();
    await page.waitForURL(/\/tab\/[\w-]+$/);
    const ready = () => page.waitForFunction(() => window.api?.isReadyForPlayback && window.api.boundsLookup?.isFinished);
    await ready();
    const loop = { startTick: 3840 + 960, endTick: 2 * 3840 + 1919 };
    await page.evaluate((loop) => (window.api.playbackRange = loop), loop);
    await page.keyboard.press("l");
    await page.locator(".practice-button").click();
    await page.getByLabel("Clicks per bar").selectOption("8");
    await page.waitForTimeout(500);
    await page.reload();
    await ready();
    await expect.poll(() => page.evaluate(() => window.api.playbackRange && { startTick: window.api.playbackRange.startTick, endTick: window.api.playbackRange.endTick })).toEqual(loop);
    await page.keyboard.press("Shift+l");
    await expect(page.locator(".loop-bars")).toContainText("from beat 2");
    await expect(page.locator(".loop-bars")).toContainText("until beat 3");
    await page.locator(".toolbar, .bottom-bar, .player-toolbar").first().screenshot({ path: test.info().outputPath("toolbar.png") }).catch(() => {});
    await page.locator(".practice-button").click();
    await expect(page.getByLabel("Clicks per bar")).toHaveValue("8");
    await page.screenshot({ path: test.info().outputPath("page.png") });
});
