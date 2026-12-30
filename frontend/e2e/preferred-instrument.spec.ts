import { expect, test } from "./fixtures.ts";
import { editStoredSong, openTab, readStoredSong, seedLibrary, TAB_ID } from "./helpers.ts";

/** The track the song keeps, as text, or null */
async function savedTrackID(page): Promise<string | null> {
    // The page saves it a moment after it shows the track
    await page.waitForTimeout(200);
    const id = (await readStoredSong(page, TAB_ID)).practice.trackID;
    return id === undefined ? null : String(id);
}

async function preferredTrackIndex(page, min: number, max: number): Promise<number> {
    return page.evaluate(
        ({ min, max }) => {
            const tracks = (window as any).api.score.tracks;
            return tracks.findIndex((t) => t.playbackInfo.program >= min && t.playbackInfo.program <= max);
        },
        { min, max },
    );
}

test.describe("preferred instrument", () => {
    test("bass preference selects the first bass track when nothing is saved", async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem("userSetting", JSON.stringify({ preferredInstrument: "bass" }));
        });
        await openTab(page, "synth");

        const bassIndex = await preferredTrackIndex(page, 32, 39);
        expect(bassIndex).toBeGreaterThan(-1);
        expect(await savedTrackID(page)).toBe(String(bassIndex));
        expect((await page.locator(".track-selector .button").innerText()).trim().length).toBeGreaterThan(0);
    });

    test("guitar preference selects the first guitar track when nothing is saved", async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem("userSetting", JSON.stringify({ preferredInstrument: "guitar" }));
        });
        await openTab(page, "synth");

        const guitarIndex = await preferredTrackIndex(page, 24, 31);
        expect(guitarIndex).toBeGreaterThan(-1);
        expect(await savedTrackID(page)).toBe(String(guitarIndex));
        expect((await page.locator(".track-selector .button").innerText()).trim().length).toBeGreaterThan(0);
    });

    test("a saved track is respected even with a bass preference", async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem("userSetting", JSON.stringify({ preferredInstrument: "bass" }));
        });
        await seedLibrary(page);
        await editStoredSong(page, TAB_ID, (data) => (data.practice.trackID = 0));
        await openTab(page, "synth");

        expect(await savedTrackID(page)).toBe("0");
        expect((await page.locator(".track-selector .button").innerText()).trim().length).toBeGreaterThan(0);
    });

    test("default (none) keeps the first track", async ({ page }) => {
        await openTab(page, "synth");

        expect(await savedTrackID(page)).toBe("0");
        expect((await page.locator(".track-selector .button").innerText()).trim().length).toBeGreaterThan(0);
    });
});
