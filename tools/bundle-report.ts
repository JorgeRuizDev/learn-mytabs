/**
 * Measures what the browser downloads to open each page of a built app.
 * Usage: deno run -A tools/bundle-report.ts [dist] [--budget]
 *
 * It follows the static imports of the entry chunk (what blocks the first paint) and,
 * for each lazy page, its own static imports. Sizes are gzip, as a CDN would serve them.
 */
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const dist = Deno.args.find((arg) => !arg.startsWith("--")) ?? "dist";
const checkBudget = Deno.args.includes("--budget");

/** Gzip KB that the library page may load before it shows anything. */
const BUDGET = { libraryJs: 120, libraryCss: 40 };

const cache = new Map<string, string>();
function read(file: string): string {
    let text = cache.get(file);
    if (text === undefined) {
        text = Deno.readTextFileSync(join(dist, file));
        cache.set(file, text);
    }
    return text;
}

function gz(file: string): number {
    return gzipSync(Deno.readFileSync(join(dist, file))).length / 1024;
}

/** Static imports only: `import(...)` is left out because it loads later. */
function staticImports(file: string): string[] {
    const code = read(file);
    const found = new Set<string>();
    for (const match of code.matchAll(/(?:^|[;\s}])import\s*(?:[\w${}\s,*]+from\s*)?["']\.\/([^"']+)["']/g)) {
        found.add("assets/" + match[1]);
    }
    return [...found];
}

function closure(entries: string[]): Set<string> {
    const seen = new Set<string>();
    const queue = [...entries];
    while (queue.length > 0) {
        const file = queue.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        if (file.endsWith(".js")) queue.push(...staticImports(file));
    }
    return seen;
}

function total(files: Iterable<string>, ext: string): number {
    let sum = 0;
    for (const file of files) if (file.endsWith(ext)) sum += gz(file);
    return sum;
}

const html = read("index.html");
const entry = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((match) => match[1]);
const initial = closure(entry);

const rows: { page: string; js: number; css: number }[] = [];
rows.push({ page: "entry (first paint)", js: total(initial, ".js"), css: total(initial, ".css") });

// Lazy pages: every chunk whose name starts with a capital letter is a Vue page or panel
for (const { name } of Deno.readDirSync(join(dist, "assets"))) {
    if (!/^[A-Z][A-Za-z]+-[\w-]+\.js$/.test(name)) continue;
    const own = closure(["assets/" + name]);
    for (const file of initial) own.delete(file);
    // Vite names a page's stylesheet with its own hash: match it by the page name
    const page = name.replace(/-[\w-]+\.js$/, "");
    for (const { name: other } of Deno.readDirSync(join(dist, "assets"))) {
        if (other.startsWith(page + "-") && other.endsWith(".css")) own.add("assets/" + other);
    }
    rows.push({ page, js: total(own, ".js"), css: total(own, ".css") });
}

let distSize = 0;
for (const file of walk(dist)) distSize += Deno.statSync(file).size;

function* walk(dir: string): Generator<string> {
    for (const item of Deno.readDirSync(dir)) {
        const path = join(dir, item.name);
        if (item.isDirectory) yield* walk(path);
        else if (!item.name.endsWith(".gz") && !item.name.endsWith(".br")) yield path;
    }
}

console.log(`dist: ${(distSize / 1024 / 1024).toFixed(1)} MB (no .gz/.br)\n`);
console.log("page".padEnd(28), "JS gz KB".padStart(10), "CSS gz KB".padStart(10));
for (const row of rows) {
    console.log(row.page.padEnd(28), row.js.toFixed(1).padStart(10), row.css.toFixed(1).padStart(10));
}

const big = [...walk(join(dist, "assets"))].map((file) => ({ file, size: Deno.statSync(file).size })).sort((a, b) => b.size - a.size).slice(0, 10);
console.log("\nlargest files:");
for (const { file, size } of big) console.log(`  ${(size / 1024).toFixed(0).padStart(7)} KB  ${file.slice(dist.length + 1)}`);

if (checkBudget) {
    const first = rows[0];
    const library = rows.find((row) => row.page === "Library");
    const js = first.js + (library?.js ?? 0);
    const css = first.css + (library?.css ?? 0);
    const failures: string[] = [];
    if (js > BUDGET.libraryJs) failures.push(`library JS ${js.toFixed(1)} KB > ${BUDGET.libraryJs} KB`);
    if (css > BUDGET.libraryCss) failures.push(`library CSS ${css.toFixed(1)} KB > ${BUDGET.libraryCss} KB`);
    if (failures.length > 0) {
        console.error("\nOver budget:\n  " + failures.join("\n  "));
        Deno.exit(1);
    }
    console.log(`\nWithin budget: library ${js.toFixed(1)} KB JS, ${css.toFixed(1)} KB CSS`);
}
