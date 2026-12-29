// Level and pan of each track (R57, R58, R64), measured on the output of alphaTab's real synthesizer.
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@^1.0.17";
import { type BusOptions, soften, type Synthesizer, TrackBuses } from "../frontend/src/practice/track-bus.ts";
import type { TrackMix } from "../frontend/src/practice/mixer.ts";

// With this class alphaTab takes Deno for a browser and fails while loading.
delete (globalThis as { Window?: unknown }).Window;
const alphaTab = await import("npm:@coderline/alphatab@1.8.4");
const soundFont = await Deno.readFile(new URL("../frontend/public/soundfont/sonivox.sf2", import.meta.url));

const FRAMES = 64;
const RATE = 44100;
const FULL: TrackMix = { level: 1, pan: 0 };

/**
 * One long note per track. A track is the text after `\track`, with its notes.
 * The room is left out by default: its echoes reach both sides and outlast a mute, as they should,
 * and these tests measure each track alone.
 */
function open(tracks: string[], mix: TrackMix[], options: BusOptions = { room: false }) {
    const settings = new alphaTab.Settings();
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`\\tempo 60\n${tracks.map((track) => `\\track ${track}`).join("\n")}`, settings);
    const midi = new alphaTab.midi.MidiFile();
    new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi)).generate();

    const event = { on: () => () => {} };
    const output = { sampleRate: RATE, ready: { on: (f: () => void) => f() }, sampleRequest: event, samplesPlayed: event };
    for (const name of ["open", "activate", "play", "pause", "addSamples", "resetSamples", "destroy"]) {
        Object.assign(output, { [name]: () => {} });
    }
    // deno-lint-ignore no-explicit-any
    const player: any = new alphaTab.synth.AlphaSynth(output as any, 500);
    const buses = new TrackBuses(options);
    buses.attach(player.synthesizer as Synthesizer);
    buses.setMix(mix);
    player.loadSoundFont(soundFont, false);
    player.loadMidiFile(midi);

    /** Interleaved stereo of the next seconds */
    const render = (seconds: number) => {
        const blocks = Math.round(seconds * RATE / FRAMES);
        const samples = new Float32Array(blocks * FRAMES * 2);
        for (let i = 0; i < blocks; i++) {
            player.sequencer.fillMidiEventQueue();
            player.synthesizer.synthesize(samples, i * FRAMES * 2, FRAMES);
        }
        return samples;
    };
    return { player, buses, render };
}

const rms = (samples: Float32Array, channel: 0 | 1) => {
    let sum = 0;
    for (let i = channel; i < samples.length; i += 2) {
        sum += samples[i] ** 2;
    }
    return Math.sqrt(sum / (samples.length / 2));
};
const sides = (samples: Float32Array) => [rms(samples, 0), rms(samples, 1)];
/** Largest jump between two samples of a channel: what a click is made of */
const jump = (samples: Float32Array) => {
    let most = 0;
    for (let i = 2; i < samples.length; i++) {
        most = Math.max(most, Math.abs(samples[i] - samples[i - 2]));
    }
    return most;
};

const GUITAR = '"A" { instrument 25 } \\staff{tabs} \\tuning e4 b3 g3 d3 a2 e2 5.3.1';
const BASS = '"B" { instrument 33 } \\staff{tabs} \\tuning g2 d2 a1 e1 3.3.1';
const DRUMS = (name: string, key: number) => `"${name}" { instrument percussion } \\staff{score} \\articulation (${name} ${key}) ${name}.4 ${name}.4 ${name}.4 ${name}.4`;

Deno.test("CA-R64 the ends are 1/0 and 0/1, and the center 0.707 on each side", () => {
    const measure = (mix: TrackMix) => sides(open([GUITAR], [mix]).render(1));
    const left = measure({ level: 1, pan: -1 });
    const full = left[0];
    assert(full > 0.001, "there is sound to measure");
    assertAlmostEquals(left[1] / full, 0, 0.01);
    const [l, r] = measure(FULL).map((side) => side / full);
    assertAlmostEquals(l, 0.707, 0.01);
    assertAlmostEquals(r, 0.707, 0.01);
    const right = measure({ level: 1, pan: 1 }).map((side) => side / full);
    assertAlmostEquals(right[0], 0, 0.01);
    assertAlmostEquals(right[1], 1, 0.01);
});

Deno.test("CA-R58 a track at 50 % with the master at 80 % gives 0.40", () => {
    const reference = rms(open([GUITAR], [FULL]).render(1), 0);
    const { player, render } = open([GUITAR], [{ level: 0.5, pan: 0 }]);
    player.masterVolume = 0.8;
    assertAlmostEquals(rms(render(1), 0) / reference, 0.4, 0.01);
});

Deno.test("CA-R58 a raised track is louder and never goes over the output", () => {
    const reference = rms(open([GUITAR], [FULL]).render(1), 0);
    const { player, render } = open([GUITAR], [{ level: 2, pan: 0 }]);
    assertAlmostEquals(rms(render(1), 0) / reference, 2, 0.05);
    player.masterVolume = 50;
    assert(render(1).every((sample) => Math.abs(sample) <= 1));
    assertEquals([soften(0.8), soften(-0.8)], [0.8, -0.8]);
    assert(soften(0.9) > 0.85 && soften(0.9) < 0.9);
});

Deno.test("CA-R64 moving the pan of a sounding note keeps it and the other tracks", () => {
    const still = open([GUITAR, BASS], [FULL, { level: 1, pan: 1 }]);
    const moved = open([GUITAR, BASS], [FULL, { level: 1, pan: 1 }]);
    still.render(0.5);
    moved.render(0.5);
    moved.buses.setMix([{ level: 1, pan: -1 }, { level: 1, pan: 1 }]);
    still.render(0.05);
    moved.render(0.05);
    const before = sides(still.render(0.3));
    const after = sides(moved.render(0.3));
    // The note was not cut: all its power is on the left now
    assertAlmostEquals(after[0] / before[0], Math.SQRT2, 0.02);
    // Only the bass is left on the right, as loud as if it played alone
    const alone = open([GUITAR, BASS], [{ level: 0, pan: 0 }, { level: 1, pan: 1 }]);
    alone.render(0.55);
    assertAlmostEquals(after[1] / rms(alone.render(0.3), 1), 1, 0.01);
});

Deno.test("CA-R57 muting, changing the pan and the master in a long note does not click", () => {
    const steady = open([BASS], [FULL]);
    steady.render(0.5);
    const natural = jump(steady.render(0.1));
    const changes: Record<string, (session: ReturnType<typeof open>) => void> = {
        mute: ({ buses }) => buses.setMix([{ level: 0, pan: 0 }]),
        pan: ({ buses }) => buses.setMix([{ level: 1, pan: -1 }]),
        master: ({ player }) => player.masterVolume = 0,
    };
    for (const [name, change] of Object.entries(changes)) {
        const session = open([BASS], [FULL]);
        session.render(0.5);
        const last = session.render(0.01).slice(-2);
        change(session);
        const next = session.render(0.1);
        const joined = new Float32Array([...last, ...next]);
        assert(jump(joined) < natural * 1.6, `${name}: ${jump(joined)} against ${natural}`);
    }
});

Deno.test("CA-R57 a muted note is still there when it comes back", () => {
    const steady = open([BASS], [FULL]);
    const muted = open([BASS], [FULL]);
    for (const { render } of [steady, muted]) {
        render(0.5);
    }
    muted.buses.setMix([{ level: 0, pan: 0 }]);
    muted.render(0.3);
    assertAlmostEquals(rms(muted.render(0.1), 0), 0, 1e-9);
    muted.buses.setMix([FULL]);
    muted.render(0.1);
    steady.render(0.5);
    assertAlmostEquals(rms(muted.render(0.1), 0) / rms(steady.render(0.1), 0), 1, 0.01);
});

Deno.test("R57 two drum tracks are independent, although they share a MIDI channel", () => {
    const { render } = open([DRUMS("Kick", 36), DRUMS("Snare", 38)], [{ level: 1, pan: -1 }, { level: 0, pan: 1 }]);
    const [left, right] = sides(render(1));
    assert(left > 0.001);
    assertAlmostEquals(right, 0, 1e-9);
});

Deno.test("CA-R58 the metronome stays in the center when the tracks are silent", () => {
    const { player, render } = open([GUITAR], [{ level: 0, pan: -1 }]);
    player.metronomeVolume = 1;
    const [left, right] = sides(render(1));
    assert(left > 0.0001);
    assertAlmostEquals(left / right, 1, 0.01);
});
