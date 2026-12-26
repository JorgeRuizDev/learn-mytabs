// Cues in Guitar Pro files, written and read with alphaTab.
import { assert, assertEquals } from "jsr:@std/assert@^1.0.17";
import { cueFromCandidate, cueText, newCandidates, newCue, parseCueText } from "../frontend/src/practice/cues.ts";

// With this class alphaTab takes Deno for a browser and fails while loading.
delete (globalThis as { Window?: unknown }).Window;
const { importer, exporter, midi, Settings } = await import("@coderline/alphatab");
const { exportCues, readCues, restsFor } = await import("../frontend/src/practice/cue-score.ts");
const { study } = await import("../frontend/e2e/study.ts");
const settings = new Settings();
const load = (bytes: Uint8Array) => importer.ScoreLoader.loadScoreFromBytes(bytes, settings);

/** Score A of the acceptance criteria, with a text before the cues. */
export function scoreA(): Uint8Array {
    const rest = "r.4 r.4 r.4 r.4";
    const guitar = "3.3.4 3.3.4 3.3.4 3.3.4";
    const bass = "3.3.4 3.3.4 3.3.4 3.3.4";
    const three = "3.3.4 3.3.4 3.3.4";
    const score = importer.ScoreLoader.loadAlphaTex(
        [
            '\\title "Patio de sal"',
            '\\track "Guitarra" {instrument 25} \\staff{tabs} \\tuning (e4 b3 g3 d3 a2 e2)',
            `\\ts 4 4 \\tempo 120 \\section "Inicio" ${guitar} | ${guitar} | ${rest} | ${guitar} | \\ts 3 4 \\tempo 90 \\section "Salida" 3.3.4{txt "Con fuerza"} 3.3.4 3.3.4 | ${three}`,
            '\\track "Bajo" {instrument 33} \\staff{tabs} \\tuning (g2 d2 a1 e1)',
            `${bass} | ${bass} | ${bass} | ${bass} | ${three} | ${three}`,
        ].join("\n"),
        settings,
    );
    return new exporter.Gp7Exporter().export(score, settings);
}

const cues = [
    newCue(4, "Entra el bajo", { track: 1, laps: [2] }),
    newCue(4, "Sube el volumen", { lead: { value: 1, unit: "bars" } }),
    newCue(1, "Respira", { position: { num: 1, den: 4 }, lead: { value: 1.5, unit: "seconds" } }),
];

function seconds(bytes: Uint8Array): number {
    const file = new midi.MidiFile();
    const generator = new midi.MidiFileGenerator(load(bytes), settings, new midi.AlphaSynthMidiFileHandler(file));
    generator.generate();
    return generator.tickLookup.masterBars.reduce((total, bar) => total + bar.end - bar.start, 0);
}

for (const layout of ["guide", "notes"] as const) {
    Deno.test(`CA-R61 cues as ${layout} are where they belong and the music is the same`, () => {
        const original = scoreA();
        const { bytes, report } = exportCues(original, cues, layout, settings);
        assertEquals(report, { exact: 3, approximate: [], excluded: [], differences: [] });
        const score = load(bytes);
        assertEquals(score.tracks.length, layout === "guide" ? 3 : 2);
        assertEquals(score.tracks[0].staves[0].bars[4].voices[0].beats[0].text?.split("\n")[0], "Con fuerza");
        assertEquals(seconds(bytes), seconds(original));
        const found = readCues(score);
        assertEquals(found.length, 3);
        const bass = found.find(({ text }) => text.includes("Entra el bajo"))!;
        assertEquals([bass.bar, bass.track, bass.position], [4, 1, { num: 0, den: 1 }]);
        assertEquals(found.find(({ text }) => text.includes("Respira"))!.position, { num: 1, den: 4 });
        if (layout === "guide") {
            assertEquals(score.tracks[2].staves[0].bars.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats.flatMap((beat) => beat.notes))).length, 0);
        }
    });

    Deno.test(`CA-R61 the study keeps its music with cues as ${layout}`, () => {
        const { report } = exportCues(study(), [newCue(0, "Uno", { position: { num: 1, den: 12 } }), newCue(16, "Dos"), newCue(5, "Tres", { track: 4 })], layout, settings);
        assertEquals(report.differences, []);
        assertEquals(report.exact + report.approximate.length, 3);
        assertEquals(report.approximate.length, layout === "guide" ? 0 : 1);
    });
}

Deno.test("CA-R62 cues without a place are left out and named, and exporting again does not repeat them", () => {
    const { bytes } = exportCues(scoreA(), cues, "guide", settings);
    const again = exportCues(bytes, [...cues, newCue(40, "Lejos"), newCue(2, "Perdido", { status: "pending" })], "notes", settings);
    assertEquals(again.report.excluded.length, 2);
    assertEquals(again.report.differences, []);
    assertEquals(readCues(load(again.bytes)).length, 3);
    assertEquals(load(again.bytes).tracks.length, 2);
});

Deno.test("CA-R62 CA-R53 reading the same file twice adds each cue once and ignores ordinary text", () => {
    const { bytes } = exportCues(scoreA(), cues, "notes", settings);
    const names = ["Guitarra", "Bajo"];
    const found = readCues(load(bytes));
    assertEquals(newCandidates(found, cues, names), []);
    const imported = newCandidates(found, [], names).map(cueFromCandidate);
    assertEquals(imported.length, 3);
    assert(imported.every(({ label }) => label !== "Con fuerza"));
    assertEquals(newCandidates(found, imported, names), []);
    // Moved or renamed here: the same text still is the same cue
    assertEquals(newCandidates(found, imported.map((cue) => ({ ...cue, label: "Otro" })), names), []);
});

Deno.test("R61 the text of a cue is read back", () => {
    const cue = newCue(0, "Entra · ya", { lead: { value: 1, unit: "beats" }, passes: [1, 3], laps: [2], enabled: false });
    assertEquals(cueText(cue, "Bajo"), "[cue] Entra - ya · for Bajo · 1 beat before · pass 1, 3 · lap 2 · off");
    assertEquals(parseCueText(cueText(cue, "Bajo")), { label: "Entra - ya", trackName: "Bajo", lead: cue.lead, passes: [1, 3], laps: [2], enabled: false });
    assertEquals(parseCueText("Con fuerza"), null);
});

Deno.test("R61 the rests of the guide fill the bar and start at each cue", () => {
    const ticks = ({ duration, isTriplet }: { duration: number; isTriplet: boolean }) => (3840 / duration) * (isTriplet ? 2 / 3 : 1);
    for (const [length, points] of [[3840, [960, 1280]], [2880, []], [3360, [480, 3000]], [3840, [160, 3839 - 959]], [1440, [720]]] as [number, number[]][]) {
        const rests = restsFor(length, points);
        assertEquals(rests.reduce((total, rest) => total + ticks(rest), 0), length);
        assert(points.every((point) => rests.some(({ start }) => start === point)), `${points}`);
    }
});
