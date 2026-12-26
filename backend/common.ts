export const supportedFormatList = [
    "gp",
    "gpx",
    "gp3",
    "gp4",
    "gp5",
];

export const maxTabBytes = 16 * 1024 * 1024;

export function checkTabFile(data: Uint8Array, ext: string) {
    if (!data.length) throw new Error("Empty score");
    if (data.length > maxTabBytes) throw new Error("Score exceeds 16 MiB");
    const header = new TextDecoder().decode(data.subarray(0, 31));
    if (ext === "gp") {
        if (!header.startsWith("PK\x03\x04")) throw new Error("Expected a Guitar Pro archive");
        for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
            if (
                data[i] === 80 && data[i + 1] === 75 && data[i + 2] === 5 && data[i + 3] === 6 &&
                i + 22 + data[i + 20] + 256 * data[i + 21] === data.length
            ) {
                const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
                let offset = view.getUint32(i + 16, true);
                const count = view.getUint16(i + 10, true);
                let expanded = 0;
                let containsScore = false;
                if (!count || count > 1024) throw new Error("Invalid archive entry count");
                for (let j = 0; j < count; j++) {
                    if (offset + 46 > i || view.getUint32(offset, true) !== 0x02014b50) throw new Error("Damaged archive directory");
                    const length = view.getUint16(offset + 28, true);
                    const name = new TextDecoder().decode(data.subarray(offset + 46, offset + 46 + length));
                    if (name === "Content/score.gpif") containsScore = true;
                    expanded += view.getUint32(offset + 24, true);
                    if (expanded > 64 * 1024 * 1024) throw new Error("Expanded score exceeds 64 MiB");
                    offset += 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
                }
                if (!containsScore || offset !== i) throw new Error("Missing or damaged Guitar Pro score");
                return;
            }
        }
        throw new Error("Incomplete Guitar Pro archive");
    }
    if (ext === "gpx" && /^BCF[ZS]/.test(header)) return;
    if (/^gp[345]$/.test(ext) && header.slice(1).startsWith("FICHIER GUITAR PRO v" + ext[2] + ".")) return;
    throw new Error("Unsupported Guitar Pro version or damaged file");
}

/**
 * Supported format string for display, like ".gp, .gpx, .gp3, ..." (with dot)
 */
export const supportedFormatCommaString = supportedFormatList.map((ext) => {
    return "." + ext;
}).join(", ");

export const supportedAudioFormatList = [
    "mp3",
    "ogg",
    "flac",
    "m4a",
];

export const supportedAudioFormatCommaString = supportedAudioFormatList.map((ext) => {
    return "." + ext;
}).join(", ");

export const midiProgramCodeList = {
    //0: "Acoustic Grand Piano",
    // Not sure why, but in TuxGuitar and Songsterr, it reports 0 as Drums
    0: "Drums",
    1: "Bright Acoustic Piano",
    2: "Electric Grand Piano",
    3: "Honky-tonk Piano",
    4: "Electric Piano 1",
    5: "Electric Piano 2",
    6: "Harpsichord",
    7: "Clavinet",
    8: "Celesta",
    9: "Glockenspiel",
    10: "Music Box",
    11: "Vibraphone",
    12: "Marimba",
    13: "Xylophone",
    14: "Tubular Bells",
    15: "Dulcimer",
    16: "Drawbar Organ",
    17: "Percussive Organ",
    18: "Rock Organ",
    19: "Church Organ",
    20: "Reed Organ",
    21: "Accordion",
    22: "Harmonica",
    23: "Tango Accordion",
    24: "Acoustic Guitar (nylon)",
    25: "Acoustic Guitar (steel)",
    26: "Electric Guitar (jazz)",
    27: "Electric Guitar (clean)",
    28: "Electric Guitar (muted)",
    29: "Overdriven Guitar",
    30: "Distortion Guitar",
    31: "Guitar Harmonics",
    32: "Acoustic Bass",
    33: "Electric Bass (finger)",
    34: "Electric Bass (pick)",
    35: "Fretless Bass",
    36: "Slap Bass 1",
    37: "Slap Bass 2",
    38: "Synth Bass 1",
    39: "Synth Bass 2",
    40: "Violin",
    41: "Viola",
    42: "Cello",
    43: "Contrabass",
    44: "Tremolo Strings",
    45: "Pizzicato Strings",
    46: "Orchestral Harp",
    47: "Timpani",
    48: "String Ensemble 1",
    49: "String Ensemble 2",
    50: "Synth Strings 1",
    51: "Synth Strings 2",
    52: "Choir Aahs",
    53: "Voice Oohs",
    54: "Synth Choir",
    55: "Orchestra Hit",
    56: "Trumpet",
    57: "Trombone",
    58: "Tuba",
    59: "Muted Trumpet",
    60: "French Horn",
    61: "Brass Section",
    62: "Synth Brass 1",
    63: "Synth Brass 2",
    64: "Soprano Sax",
    65: "Alto Sax",
    66: "Tenor Sax",
    67: "Baritone Sax",
    68: "Oboe",
    69: "English Horn",
    70: "Bassoon",
    71: "Clarinet",
    72: "Piccolo",
    73: "Flute",
    74: "Recorder",
    75: "Pan Flute",
    76: "Blown Bottle",
    77: "Shakuhachi",
    78: "Whistle",
    79: "Ocarina",
    80: "Lead 1 (square)",
    81: "Lead 2 (sawtooth)",
    82: "Lead 3 (calliope)",
    83: "Lead 4 (chiff)",
    84: "Lead 5 (charang)",
    85: "Lead 6 (voice)",
    86: "Lead 7 (fifths)",
    87: "Lead 8 (bass + lead)",
    88: "Pad 1 (new age)",
    89: "Pad 2 (warm)",
    90: "Pad 3 (polysynth)",
    91: "Pad 4 (choir)",
    92: "Pad 5 (bowed)",
    93: "Pad 6 (metallic)",
    94: "Pad 7 (halo)",
    95: "Pad 8 (sweep)",
    96: "FX 1 (rain)",
    97: "FX 2 (soundtrack)",
    98: "FX 3 (crystal)",
    99: "FX 4 (atmosphere)",
    100: "FX 5 (brightness)",
    101: "FX 6 (goblins)",
    102: "FX 7 (echoes)",
    103: "FX 8 (sci-fi)",
    104: "Sitar",
    105: "Banjo",
    106: "Shamisen",
    107: "Koto",
    108: "Kalimba",
    109: "Bagpipe",
    110: "Fiddle",
    111: "Shanai",
    112: "Tinkle Bell",
    113: "Agogo",
    114: "Steel Drums",
    115: "Woodblock",
    116: "Taiko Drum",
    117: "Melodic Tom",
    118: "Synth Drum",
    119: "Reverse Cymbal",
    120: "Guitar Fret Noise",
    121: "Breath Noise",
    122: "Seashore",
    123: "Bird Tweet",
    124: "Telephone Ring",
    125: "Helicopter",
    126: "Applause",
    127: "Gunshot",
};

export function isGuitarOrBass(program: number) {
    return (program >= 24 && program <= 39) ||
        program == 86 || // Lead 7 (fifths), do not know why but used in some tabs
        program == 87; // Lead 8 (bass + lead), since the name contains "bass", I also add it here
}
