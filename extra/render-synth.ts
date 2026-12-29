/**
 * Renders a score with the synthesizer of the app, as the worker plays it, to a 16-bit stereo .wav.
 * deno run -A extra/render-synth.ts <score.gp> <out.wav> [seconds] [from seconds]
 * SOLO=1,2 plays only those tracks, SAMPLES=1 the guitars and basses of the sound font, DRY=1 without the room.
 */
import { articulationsMessage, collectArticulations } from "../frontend/src/practice/articulations.ts";
import { type Synthesizer, TrackBuses } from "../frontend/src/practice/track-bus.ts";

// With this class alphaTab takes Deno for a browser and fails while loading.
delete (globalThis as { Window?: unknown }).Window;
const alphaTab = await import("npm:@coderline/alphatab@1.8.4");

const [input, output, secondsArg = "30", fromArg = "0"] = Deno.args;
const RATE = 44100;
const FRAMES = 64;
const font = Deno.env.get("SOUNDFONT") ?? new URL("../frontend/public/soundfont/sonivox.sf2", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");

collectArticulations(alphaTab);
const settings = new alphaTab.Settings();
const score = input.endsWith(".tex")
    ? alphaTab.importer.ScoreLoader.loadAlphaTex(await Deno.readTextFile(input), settings)
    : alphaTab.importer.ScoreLoader.loadScoreFromBytes(await Deno.readFile(input), settings);
const midi = new alphaTab.midi.MidiFile();
new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi)).generate();

const event = { on: () => () => {} };
const out = { sampleRate: RATE, ready: { on: (f: () => void) => f() }, sampleRequest: event, samplesPlayed: event };
for (const name of ["open", "activate", "play", "pause", "addSamples", "resetSamples", "destroy"]) {
    Object.assign(out, { [name]: () => {} });
}
// deno-lint-ignore no-explicit-any
const player: any = new alphaTab.synth.AlphaSynth(out as any, 500);
const buses = new TrackBuses({ samples: !!Deno.env.get("SAMPLES"), room: !Deno.env.get("DRY") });
buses.attach(player.synthesizer as Synthesizer);
buses.articulations.set(articulationsMessage().notes);
const solo = Deno.env.get("SOLO")?.split(",").map(Number);
buses.setMix(score.tracks.map((_, i) => ({ level: !solo || solo.includes(i) ? 1 : 0, pan: 0 })));
player.loadSoundFont(await Deno.readFile(font), false);
player.loadMidiFile(midi);
player.metronomeVolume = 0;
if (Number(fromArg) > 0) player.timePosition = Number(fromArg) * 1000;

const blocks = Math.ceil(Number(secondsArg) * RATE / FRAMES);
const stereo = new Float32Array(blocks * FRAMES * 2);
let [limited, deepest] = [0, 1];
const started = performance.now();
for (let i = 0; i < blocks; i++) {
    player.sequencer.fillMidiEventQueue();
    player.synthesizer.synthesize(stereo, i * FRAMES * 2, FRAMES);
    const { reduction } = (buses as unknown as { limiter: { reduction: number } }).limiter;
    limited += reduction < 0.891 ? 1 : 0;
    deepest = Math.min(deepest, reduction);
}
const took = performance.now() - started;

let peak = 0, sum = 0;
for (const s of stereo) {
    peak = Math.max(peak, Math.abs(s));
    sum += s * s;
}
const clipped = stereo.filter((s) => Math.abs(s) >= 1).length;
console.log(`${output}: ${Number(secondsArg)} s in ${took.toFixed(0)} ms (${(took / 10 / Number(secondsArg)).toFixed(2)} % of real time), peak ${peak.toFixed(3)}, rms ${(10 * Math.log10(sum / stereo.length)).toFixed(1)} dBFS, clipped ${clipped}, limiter over 1 dB in ${(100 * limited / blocks).toFixed(1)} % of blocks, at most ${(20 * Math.log10(deepest)).toFixed(1)} dB`);

const bytes = new Uint8Array(44 + stereo.length * 2);
const view = new DataView(bytes.buffer);
const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
text(0, "RIFF");
view.setUint32(4, 36 + stereo.length * 2, true);
text(8, "WAVEfmt ");
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 2, true);
view.setUint32(24, RATE, true);
view.setUint32(28, RATE * 4, true);
view.setUint16(32, 4, true);
view.setUint16(34, 16, true);
text(36, "data");
view.setUint32(40, stereo.length * 2, true);
stereo.forEach((s, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
await Deno.writeFile(output, bytes);
