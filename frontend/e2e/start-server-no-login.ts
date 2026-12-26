// Starts a second backend for the E2E tests with the server library enabled and no login.
// Run from the project root, with the frontend already built (dist/).

Deno.env.set("MYTABS_LAUNCH_BROWSER", "false");
Deno.env.delete("MYTABS_LOGIN");
Deno.env.set("MYTABS_SERVER_LIBRARY", "true");
Deno.env.set("MYTABS_PORT", Deno.env.get("MYTABS_E2E_NO_LOGIN_PORT") ?? "47781");
Deno.env.set("DATA_DIR", await Deno.makeTempDir({ prefix: "its-mytabs-e2e-" }));

// Import AFTER the env vars are set (they are read at module load).
const { main } = await import("../../backend/main.ts");
await main();
