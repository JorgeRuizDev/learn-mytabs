import * as z from "zod";

/** Values of alphaTab's ScrollMode. Importing it from there would load the whole engine with the library (N15). */
export const ScrollMode = { Off: 0, Continuous: 1, OffScreen: 2, Smooth: 3 } as const;

export const SettingSchema = z.object({
    scoreStyle: z.enum(["tab", "score-tab", "score", "auto", "horizontal-tab"]).default("tab"),
    scoreColor: z.enum(["light", "dark"]).default("light"),
    noteColor: z.enum(["rocksmith", "louis-bass-v", "none"]).default("none"),
    scrollMode: z.enum(ScrollMode).default(ScrollMode.Continuous),
    groupByArtist: z.boolean().default(true),
    showKeySignature: z.boolean().default(false),
    showSyncOffset: z.boolean().default(true),
    // Bars per line, 0 for as many as fit
    barsPerRow: z.number().int().min(0).max(8).default(0),
    scale: z.number().min(0.1).default(1),
    // Rehearsal bar with only icons and values
    toolbarAutoHide: z.boolean().default(false),
    showLyrics: z.boolean().default(true),
    showCueMarks: z.boolean().default(true),
    // Corner of the video and the strumming guide
    cornerSide: z.enum(["right", "left"]).default("right"),
    preferredInstrument: z.enum(["none", "bass", "guitar"]).default("none"),
});
export type Setting = z.infer<typeof SettingSchema>;
