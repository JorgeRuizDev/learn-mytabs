export type Panel = "track" | "audio" | "speed" | "loop" | "countIn" | "metronome" | "transpose" | "practice" | "view" | "sync" | "cues" | "strum" | "more";
export type Command = "start" | "play" | "restart" | "loop" | "countIn" | "metronome" | "solo" | "mute" | "strumming" | "edit";

export interface ToolbarState {
    track: string;
    instrument: string;
    playing: boolean;
    counting: boolean;
    selected: boolean;
    ready: boolean;
    speed: string;
    transpose: number;
    bpm: string;
    loop: boolean;
    countIn: boolean;
    metronome: boolean;
    metronomeReason: string;
    solo: boolean;
    mute: boolean;
    mixReason: string;
    canEdit: boolean;
    compact: boolean;
    video: boolean;
    sections: { name: string; index: number }[];
    section: number | string;
    /** When the count-in is heard again, empty if it does not apply */
    countInLaps: string;
    /** Cues and strumming, only for songs of this browser */
    hasCues: boolean;
    strumming: boolean;
}

export interface Control {
    label: string;
    icon: string;
    /** Shorter text under the icon, when the label does not fit */
    caption?: string;
    /** Value shown on the corner of the icon */
    badge?: string;
    detail?: string;
    panel?: Panel;
    command?: Command;
    pressed?: boolean;
    reason?: string;
    shortcut?: string;
    settingsKey?: string;
}
