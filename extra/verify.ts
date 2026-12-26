// Runs every test as fast as this computer allows: `deno task verify`.
// With names it runs only the browser tests of those files: `deno task verify mixer tracks`.
//
// The frontend is built first, then come the unit tests. Each browser worker has
// its own server, always started after the build, because a server keeps the
// index.html it had at startup. Tests that measure time go last, with less load.

const WORKERS = 4;
const TIMING_WORKERS = 2;
const FRONTEND = "frontend";

const started = performance.now();
const seconds = () => `${Math.round((performance.now() - started) / 1000)} s`;

const files = [...Deno.readDirSync(`${FRONTEND}/e2e`)].map(({ name }) => name).filter((name) => name.endsWith(".spec.ts"));
const filters = Deno.args;
for (const filter of filters) {
    if (!files.some((name) => name.includes(filter))) {
        console.error(`No browser test file matches "${filter}". There are: ${files.map((name) => name.replace(".spec.ts", "")).join(", ")}`);
        Deno.exit(1);
    }
}

function deno(args: string[], options: Deno.CommandOptions = {}): Deno.Command {
    return new Deno.Command(Deno.execPath(), { args, ...options });
}

/** Run quietly. The output is only shown if it fails. */
async function step(name: string, command: Deno.Command): Promise<boolean> {
    const { success, stdout, stderr } = await command.output();
    if (!success) {
        await Deno.stdout.write(stdout);
        await Deno.stderr.write(stderr);
    }
    console.log(`${success ? "ok    " : "FAILED"} ${name} (${seconds()})`);
    return success;
}

function freePorts(count: number): number[] {
    const listeners = Array.from({ length: count }, () => Deno.listen({ hostname: "127.0.0.1", port: 0 }));
    const ports = listeners.map((listener) => (listener.addr as Deno.NetAddr).port);
    listeners.forEach((listener) => listener.close());
    return ports;
}

if (!await step("build", deno(["run", "build"], { cwd: FRONTEND }))) {
    Deno.exit(1);
}
// Not at once: the build empties `dist`, and the tests that miss its index.html write one and delete it at the end
const unitOk = filters.length > 0 || await step("unit tests", deno(["task", "test"]));

// The servers put their data in the temporary folder. This one goes away at the end.
const temp = await Deno.makeTempDir({ prefix: "its-mytabs-verify-" });
const [noLoginPort, ...ports] = freePorts(WORKERS + 1);
const env = {
    MYTABS_E2E_PORTS: ports.join(","),
    MYTABS_E2E_NO_LOGIN_PORT: String(noLoginPort),
};
// Without the AI model the separation test is skipped, and each server would download its runtime for nothing
const hasModel = await Deno.stat("data/htdemucs_6s_fp16weights.onnx").then(() => true, () => false);
const servers: Deno.ChildProcess[] = [];

/** Resolves once the last fixture is in place. */
async function serve(script: string, port: string, readyText: string): Promise<void> {
    const server = deno(["run", "-A", "--config=deno.jsonc", `${FRONTEND}/e2e/${script}`], {
        env: { ...env, MYTABS_E2E_PORT: port, TMP: temp, TEMP: temp, TMPDIR: temp, MYTABS_E2E_SKIP_ORT: String(!hasModel) },
        stdout: "piped",
        stderr: "null",
    }).spawn();
    servers.push(server);
    let output = "";
    let markReady = () => {};
    const ready = new Promise<void>((resolve) => markReady = resolve);
    // Keep reading after that, or the server would block on a full pipe
    const ended = (async () => {
        for await (const text of server.stdout.pipeThrough(new TextDecoderStream())) {
            output = (output + text).slice(-5000);
            if (output.includes(readyText)) {
                markReady();
            }
        }
    })();
    await Promise.race([
        ready,
        ended.then(() => {
            throw new Error(`${script} stopped before it was ready:\n${output}`);
        }),
    ]);
}

async function browserTests(name: string, args: string[]): Promise<boolean> {
    console.log(`\n${name} (${seconds()})`);
    const { success } = await deno(
        ["run", "-A", "npm:@playwright/test", "test", "--project=chromium", "--fully-parallel", "--max-failures=5", "--pass-with-no-tests", ...args, ...filters],
        { cwd: FRONTEND, env, stdout: "inherit", stderr: "inherit" },
    ).spawn().status;
    return success;
}

let ok = false;
try {
    await Promise.all([
        ...ports.map((port) => serve("start-server.ts", String(port), "Created backing-track fixture")),
        serve("start-server-no-login.ts", String(noLoginPort), String(noLoginPort)),
    ]);
    console.log(`ok     ${servers.length} servers (${seconds()})`);
    // All of it runs, so one run shows everything that is wrong
    const main = await browserTests("Browser tests", ["--grep-invert=@timing", `--workers=${WORKERS}`]);
    const timing = await browserTests("Timing tests", ["--grep=@timing", `--workers=${TIMING_WORKERS}`]);
    ok = unitOk && main && timing;
} finally {
    for (const server of servers) {
        try {
            server.kill();
        } catch {
            // Already stopped
        }
    }
    await Promise.all(servers.map((server) => server.status));
    await Deno.remove(temp, { recursive: true }).catch((e) => console.warn(`Could not delete ${temp}: ${e.message}`));
}
console.log(`\n${ok ? "Everything passed" : "FAILED"} (${seconds()})`);
Deno.exit(ok ? 0 : 1);
