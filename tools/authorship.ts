/**
 * Counts the lines that `git blame` still gives to the authors of the project this one started from.
 * Usage: deno run -A tools/authorship.ts [--strict]
 * With --strict it fails while any of those lines remain.
 */
const UPSTREAM = new Set(["Louis Lam", "Fabio Bassan", "Beck Thomas", "yoye_cros", "t-berst", "rickybradley", "github-actions[bot]"]);
const strict = Deno.args.includes("--strict");

async function git(...args: string[]): Promise<string> {
    const { stdout, success, stderr } = await new Deno.Command("git", { args, stdout: "piped", stderr: "piped" }).output();
    if (!success) throw new Error(new TextDecoder().decode(stderr));
    return new TextDecoder().decode(stdout);
}

const files = (await git("ls-files")).split("\n").filter((file) => /\.(ts|vue|js|rs|scss|css|html|json|jsonc|md|yaml|yml|toml)$/.test(file));

const found: { file: string; lines: number; total: number }[] = [];
for (const file of files) {
    let blame: string;
    try {
        blame = await git("blame", "-w", "--line-porcelain", "--", file);
    } catch {
        continue;
    }
    let lines = 0;
    let total = 0;
    for (const line of blame.split("\n")) {
        if (!line.startsWith("author ")) continue;
        total++;
        if (UPSTREAM.has(line.slice("author ".length))) lines++;
    }
    if (lines > 0) found.push({ file, lines, total });
}

found.sort((a, b) => b.lines - a.lines);
for (const { file, lines, total } of found) console.log(`${String(lines).padStart(6)} / ${String(total).padEnd(6)} ${file}`);
const sum = found.reduce((acc, { lines }) => acc + lines, 0);
console.log(`\n${sum} lines from the original project in ${found.length} files.`);
if (strict && sum > 0) Deno.exit(1);
