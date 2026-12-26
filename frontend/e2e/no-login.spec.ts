import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";
import type { Page } from "./fixtures.ts";

const port = process.env.MYTABS_E2E_NO_LOGIN_PORT ?? "47781";
test.use({ baseURL: `http://127.0.0.1:${port}` });

const TAB_FILE = readFileSync(new URL("../../extra/e2e-test.gp", import.meta.url)).toString("base64");

/** Drag a file over the page, and drop it unless told otherwise. */
async function dragFile(page: Page, name: string, base64: string, events = ["dragover", "drop"]) {
    await page.evaluate(({ name, base64, events }) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([bytes], name));
        for (const type of events) {
            document.querySelector("#app")!.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
        }
    }, { name, base64, events });
}

test.describe("without a login", () => {
    test("goes straight to the tab list, also from the login page", async ({ page }) => {
        for (const url of ["/", "/login", "/register"]) {
            await page.goto(url);
            await expect(page.locator(".home-col-tablist")).toBeVisible();
            await expect(page).toHaveURL("/");
        }
        await expect(page.getByText("Log in")).toHaveCount(0);
        await expect(page.getByText("Log out")).toHaveCount(0);
    });

    for (const from of ["/", "/new-tab", "/tab/1"]) {
        test(`dropping a file on ${from} opens it`, async ({ page }) => {
            await page.goto(from);
            await expect(page.locator(from === "/tab/1" ? ".library-link" : ".my-navbar")).toBeVisible();

            await dragFile(page, "dropped.gp", TAB_FILE, ["dragover"]);
            await expect(page.locator(".tab-drop-zone")).toBeVisible();

            await dragFile(page, "dropped.gp", TAB_FILE);
            await page.getByRole("button", { name: "Add to library" }).click();
            await page.waitForURL((url) => /^\/tab\/\d+$/.test(url.pathname) && url.pathname !== "/tab/1");
            await page.waitForFunction(() => window.api?.score?.masterBars?.length > 0);
            await expect(page.locator(".tab-drop-zone")).toHaveCount(0);
        });
    }

    test("dropping something else explains why it was not opened", async ({ page }) => {
        await page.goto("/");
        await expect(page.locator(".home-col-tablist")).toBeVisible();
        await dragFile(page, "notes.txt", btoa("hello"));
        await expect(page.locator(".notification-content", { hasText: "Unsupported file" })).toBeVisible();
        await expect(page).toHaveURL("/");
    });
});
