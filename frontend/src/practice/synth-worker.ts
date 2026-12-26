/// <reference lib="webworker" />
/**
 * alphaTab's worker with our track mix. Importing alphaTab in a worker starts
 * both its synthesizer and its renderer.
 */
import * as alphaTab from "@coderline/alphatab";
import { type MixMessage, type Synthesizer, TrackBuses } from "./track-bus.ts";

const buses = new TrackBuses();

// The worker keeps its player to itself. A score is always loaded before playing.
const prototype = alphaTab.synth.AlphaSynthBase.prototype;
const loadSoundFont = prototype.loadSoundFont;
prototype.loadSoundFont = function (data, append) {
    loadSoundFont.call(this, data, append);
    // alphaTab filters the synthesizer's presets to the current MIDI file.
    // Read the full bank from the loaded SF2 headers instead.
    type Header = { bank: number; preset: number; presetName: string };
    const fonts = (this as unknown as { _loadedSoundFonts: { phdrs: Header[] }[] })._loadedSoundFonts;
    self.postMessage({
        cmd: "mytabs.presets",
        presets: fonts?.flatMap((font) =>
            font.phdrs.slice(0, -1).map(({ bank, preset, presetName }) => ({
                bank,
                presetNumber: preset,
                name: presetName,
            }))
        ) ?? [],
    });
};
const loadMidiFile = prototype.loadMidiFile;
prototype.loadMidiFile = function (midi) {
    buses.attach((this as unknown as { synthesizer: Synthesizer }).synthesizer);
    loadMidiFile.call(this, midi);
};

self.addEventListener("message", (e: MessageEvent<MixMessage>) => {
    if (e.data.cmd === "mytabs.setMix") {
        buses.setMix(e.data.tracks);
    }
});
