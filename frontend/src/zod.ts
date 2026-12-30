import * as z from "zod";

/** Values of alphaTab's ScrollMode. Importing it from there would load the whole engine with the library (N15). */
export const ScrollMode = { Off: 0, Continuous: 1, OffScreen: 2, Smooth: 3 } as const;

/** Preferences of this browser. Each one falls back to its default when it is missing or no longer valid. */
export const SettingSchema = z.object({
    scoreStyle: z.enum(["tab", "score-tab", "score", "auto", "horizontal-tab"]).default("tab"),
    scoreColor: z.enum(["light", "dark"]).default("light"),
    // Saved as "louis-bass-v" by older versions
    noteColor: z.preprocess((value) => value === "louis-bass-v" ? "five-string" : value, z.enum(["rocksmith", "five-string", "none"])).default("none"),
    scrollMode: z.enum(ScrollMode).default(ScrollMode.Continuous),
    groupByArtist: z.boolean().default(true),
    showKeySignature: z.boolean().default(false),
    showSyncOffset: z.boolean().default(true),
    /** Bars per line, 0 for as many as fit */
    barsPerRow: z.number().int().min(0).max(8).default(0),
    scale: z.number().min(0.1).default(1),
    /** Rehearsal bar with only icons and values */
    toolbarAutoHide: z.boolean().default(false),
    showLyrics: z.boolean().default(true),
    showCueMarks: z.boolean().default(true),
    /** Corner of the video and the strumming guide */
    cornerSide: z.enum(["right", "left"]).default("right"),
    preferredInstrument: z.enum(["none", "bass", "guitar"]).default("none"),
    /** Clicks per beat and whether a new bar stands out (R58) */
    metronome: z.object({
        subdivision: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).catch(1),
        accent: z.boolean().catch(true),
    }).catch({ subdivision: 1, accent: true }),
});
export type Setting = z.infer<typeof SettingSchema>;
