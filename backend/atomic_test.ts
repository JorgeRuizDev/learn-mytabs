// CA-N02: an interrupted save keeps the last confirmed state, never a mix.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@^1.0.17";
import * as path from "@std/path";
import { removePartialWrites, writeFileAtomic, writeTextFileAtomic } from "./atomic.ts";

Deno.test("CA-N02 writeTextFileAtomic creates and replaces without leftovers", async () => {
    const dir = await Deno.makeTempDir();
    const file = path.join(dir, "config.json");
    await writeTextFileAtomic(file, "one");
    await writeTextFileAtomic(file, "two");
    assertEquals(await Deno.readTextFile(file), "two");
    assertEquals([...Deno.readDirSync(dir)].map((e) => e.name), ["config.json"]);
});

Deno.test("CA-N02 a failed write keeps the previous content", async () => {
    const dir = await Deno.makeTempDir();
    const file = path.join(dir, "config.json");
    await writeTextFileAtomic(file, "confirmed");

    // A disk error halfway through the data
    const realOpen = Deno.open;
    Deno.open = async (...args: Parameters<typeof Deno.open>) => {
        const handle = await realOpen(...args);
        let calls = 0;
        const realWrite = handle.write.bind(handle);
        handle.write = (data: Uint8Array) => calls++ === 0 ? realWrite(data.subarray(0, 3)) : Promise.reject(new Error("disk full"));
        return handle;
    };
    try {
        await assertRejects(() => writeTextFileAtomic(file, "never confirmed"), Error, "disk full");
    } finally {
        Deno.open = realOpen;
    }

    assertEquals(await Deno.readTextFile(file), "confirmed");
    assertEquals([...Deno.readDirSync(dir)].length, 1);
});

Deno.test("CA-N02 killing the process while it saves never damages the file", async () => {
    const dir = await Deno.makeTempDir();
    const file = path.join(dir, "config.json");
    const script = path.join(dir, "writer.ts");
    const moduleURL = new URL("./atomic.ts", import.meta.url).href;
    const size = 400_000;
    // Each version is a run of one digit, so a mix or a truncated file is obvious
    await Deno.writeTextFile(
        script,
        `import { writeTextFileAtomic } from ${JSON.stringify(moduleURL)};
for (let i = 0; ; i++) {
    await writeTextFileAtomic(${JSON.stringify(file)}, JSON.stringify({ body: String(i % 10).repeat(${size}) }));
    if (i === 0) console.log("ready");
}`,
    );

    for (let round = 0; round < 6; round++) {
        const child = new Deno.Command(Deno.execPath(), {
            args: ["run", "--allow-all", "--config", path.join(import.meta.dirname!, "..", "deno.jsonc"), script],
            stdout: "piped",
            stderr: "inherit",
        }).spawn();
        const reader = child.stdout.getReader();
        await reader.read();
        await new Promise((r) => setTimeout(r, 15 + round * 23));
        child.kill("SIGKILL");
        await child.status;
        await reader.cancel();

        const { body } = JSON.parse(await Deno.readTextFile(file));
        assertEquals(body.length, size);
        assert(body === body[0].repeat(size), "the file mixes two saves");
    }

    await removePartialWrites(dir);
    assertEquals([...Deno.readDirSync(dir)].map((e) => e.name).sort(), ["config.json", "writer.ts"]);
});

Deno.test("CA-N02 replacing a binary file is all or nothing", async () => {
    const dir = await Deno.makeTempDir();
    const file = path.join(dir, "tab.gp");
    await writeFileAtomic(file, new Uint8Array([1, 2, 3]));
    await writeFileAtomic(file, new Uint8Array([4, 5]));
    assertEquals(await Deno.readFile(file), new Uint8Array([4, 5]));
});
