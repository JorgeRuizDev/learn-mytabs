import { deepStrictEqual, throws } from "node:assert";
import { checkTabFile, maxTabBytes } from "../frontend/src/library/formats.ts";
import { loadLinearMidi } from "../frontend/src/practice/score-view.ts";
import { drumLegend, routeProblems } from "../frontend/src/practice/score-view.ts";
import type { AlphaTabApi } from "npm:@coderline/alphatab@1.8.4";

Deno.test("N07 rejects invalid score headers and truncated archives", async () => {
    const bytes = await Deno.readFile(new URL("../frontend/e2e/fixtures/backing.gp", import.meta.url));
    checkTabFile(bytes, "gp");
    throws(() => checkTabFile(bytes.subarray(0, bytes.length - 1), "gp"));
    throws(() => checkTabFile(new Uint8Array(), "gp"));
    throws(() => checkTabFile(bytes, "gp5"));
    throws(() => checkTabFile(new Uint8Array(maxTabBytes + 1), "gp"));
});

Deno.test("M · GP7 round trip preserves the independently specified arrangement", async () => {
    delete (globalThis as { Window?: unknown }).Window;
    const { study } = await import("../frontend/e2e/study.ts");
    const { importer, Settings, midi } = await import("npm:@coderline/alphatab@1.8.4");
    const data = study();
    checkTabFile(data, "gp");
    const settings = new Settings();
    const score = importer.ScoreLoader.loadScoreFromBytes(data, settings);
    deepStrictEqual(score.tracks.map((t) => t.playbackInfo.program), [27, 30, 33, 0, 0]);
    deepStrictEqual(score.tracks.map((t) => t.staves.map((staff) => staff.bars.length)), [[24], [24], [24], [24], [24, 24]]);
    deepStrictEqual(score.tracks.map((t) => t.staves.map((staff) => staff.bars.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats.flatMap((beat) => beat.notes))).length)), [[88], [48], [88], [
        88,
    ], [88, 48]]);
    deepStrictEqual(score.masterBars.filter((b) => b.section).map((b) => b.index + 1), [1, 9, 17]);
    deepStrictEqual(score.masterBars.filter((b) => b.tempoAutomations.length).map((b) => b.tempoAutomations[0].value), [120, 100, 90]);
    deepStrictEqual(score.masterBars.map((b) => b.timeSignatureNumerator), [...Array(16).fill(4), ...Array(8).fill(3)]);
    deepStrictEqual(drumLegend(score.tracks[3]).map((hit) => hit.split(" · ")[0]), ["Kick", "Snare", "Closed hi-hat", "Open hi-hat"]);
    const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
    generator.generate();
    deepStrictEqual(generator.tickLookup.masterBars.map((bar) => bar.masterBar.index + 1), [1, 2, 3, 1, 2, ...Array.from({ length: 21 }, (_, i) => i + 4)]);
    const broken = importer.ScoreLoader.loadAlphaTex("\\ro 0.1.1 | 1.1.1", settings);
    deepStrictEqual(routeProblems(broken), ["Unclosed repeat at bar 1"]);
    broken.masterBars[0].directions = new Set([9]);
    deepStrictEqual(routeProblems(broken), ["Unclosed repeat at bar 1", "Missing jump target at bar 1"]);
});

Deno.test("R33 rehearsal MIDI skips written jumps and preserves the original route", async () => {
    delete (globalThis as { Window?: unknown }).Window;
    const { importer, midi, Settings } = await import("npm:@coderline/alphatab@1.8.4");
    const source = new importer.AlphaTexImporter();
    source.initFromString("\\ro 0.1.1 | 1.1.1 | \\ae 1 \\rc 2 2.1.1 | \\ae 2 3.1.1 | 4.1.1", new Settings());
    const score = source.readScore();
    let route: number[] = [];
    const api = {
        score,
        loadMidiForScore() {
            const generator = new midi.MidiFileGenerator(score, new Settings(), new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
            generator.generate();
            route = generator.tickLookup.masterBars.map((bar) => bar.masterBar.index + 1);
        },
    };
    api.loadMidiForScore();
    deepStrictEqual(route, [1, 2, 3, 1, 2, 4, 5]);
    loadLinearMidi(api as AlphaTabApi);
    deepStrictEqual(route, [1, 2, 3, 4, 5]);
    api.loadMidiForScore();
    deepStrictEqual(route, [1, 2, 3, 1, 2, 4, 5]);
});
