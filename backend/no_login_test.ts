import { assertEquals } from "jsr:@std/assert@^1.0.17";
import * as fs from "@std/fs";
import * as path from "@std/path";

// The optional server library with MYTABS_LOGIN unset
const tempDir = await Deno.makeTempDir();
Deno.env.set("DATA_DIR", tempDir);
Deno.env.set("MYTABS_PORT", "47780");
Deno.env.delete("MYTABS_LOGIN");
Deno.env.set("MYTABS_SERVER_LIBRARY", "true");

// main() needs a frontend build. Keep the real one if there is one.
const distDir = "./dist";
const indexPath = path.join(distDir, "index.html");
await fs.ensureDir(distDir);
const isFakeIndex = !await fs.exists(indexPath);
if (isFakeIndex) {
    await Deno.writeTextFile(indexPath, "<html><head></head><body>test</body></html>");
}

const { main, closeServer } = await import("./main.ts");
await main();

const baseURL = "http://127.0.0.1:47780";

function newTabForm() {
    const form = new FormData();
    form.append("file", new File([Deno.readFileSync(new URL("../extra/e2e-test.gp", import.meta.url))], "dropped.gp"));
    form.append("title", "Dropped");
    return form;
}

Deno.test("without a login a new tab can be added, opened, listed and edited", async () => {
    const status = await (await fetch(`${baseURL}/api/login-status`)).json();
    assertEquals(status, { loginEnabled: false, loggedIn: true });

    const created = await (await fetch(`${baseURL}/api/new-tab`, { method: "POST", body: newTabForm() })).json();
    assertEquals(created.ok, true);

    const opened = await (await fetch(`${baseURL}/api/tab/${created.id}`)).json();
    assertEquals(opened.tab.title, "Dropped");

    const list = await (await fetch(`${baseURL}/api/tabs`)).json();
    assertEquals(list.tabs.some((t: { id: string }) => t.id === created.id), true);

    const fav = await fetch(`${baseURL}/api/tab/${created.id}/fav`, { method: "POST", body: JSON.stringify({ fav: true }) });
    assertEquals((await fav.json()).ok, true);
});

Deno.test("without a login the settings are still saved on the server", async () => {
    const saved = await fetch(`${baseURL}/api/settings`, { method: "POST", body: JSON.stringify({ scale: 2 }) });
    assertEquals((await saved.json()).ok, true);
    const loaded = await (await fetch(`${baseURL}/api/settings`)).json();
    assertEquals(loaded.setting, { scale: 2 });
});

Deno.test("without a login other websites cannot write and nobody can register", async () => {
    const crossSite = await fetch(`${baseURL}/api/new-tab`, {
        method: "POST",
        headers: { "Sec-Fetch-Site": "cross-site" },
        body: newTabForm(),
    });
    assertEquals(crossSite.status, 403);
    await crossSite.body?.cancel();

    const account = JSON.stringify({ name: "Someone", email: "someone@example.com", password: "password123" });
    for (const url of ["/api/auth/sign-up/email", "/register"]) {
        const res = await fetch(baseURL + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: account });
        assertEquals(res.status, 404);
        await res.body?.cancel();
    }
});

Deno.test.afterAll(async () => {
    closeServer();
    if (isFakeIndex) {
        await Deno.remove(indexPath);
        await Deno.remove(distDir).catch(() => {});
    }
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
});
