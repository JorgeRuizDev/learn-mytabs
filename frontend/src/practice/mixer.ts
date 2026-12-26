/**
 * Track levels, pan, mute and solo (R18, R57, R64) and the metronome level (R58).
 * Holds the state that the mixer shows and works out what the synthesizer gets.
 * `track-bus.ts` turns that into sound.
 */
export const FULL_VOLUME = 100;
export const MAX_PAN = 100;

/** What tells a track from the others. The file has no identifiers that survive replacing it. */
export interface MixerTrack {
    index: number;
    name: string;
    program: number;
    isPercussion: boolean;
    tuning: number[];
}

/** What a track sends to the output. Mute and solo are already in the level. */
export interface TrackMix {
    /** Amplitude, 0 to 1 */
    level: number;
    /** -1 is left, 0 center and 1 right */
    pan: number;
}

/** Kept for each arrangement. Mute and solo belong to the session. */
export interface SavedMix {
    metronome: number;
    tracks: (MixerTrack & { volume: number; pan: number })[];
}

/** An empty or invalid value keeps the current one. */
function toWhole(value: unknown, min: number, max: number, current: number): number {
    const number = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN;
    // `|| 0` because Math.round(-0.4) is -0
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) || 0 : current;
}

export function clampVolume(value: unknown, current = FULL_VOLUME): number {
    return toWhole(value, 0, FULL_VOLUME, current);
}

export function clampPan(value: unknown, current = 0): number {
    return toWhole(value, -MAX_PAN, MAX_PAN, current);
}

export function panLabel(pan: number): string {
    return pan === 0 ? "Center" : `${pan < 0 ? "Left" : "Right"} ${Math.abs(pan)}`;
}

export class Mixer {
    /** Also the level of the lead-in clicks */
    metronome = FULL_VOLUME;
    private volumes: Record<number, number> = {};
    private pans: Record<number, number> = {};
    private muted: Record<number, boolean> = {};
    private solos: Record<number, boolean> = {};

    constructor(private tracks: MixerTrack[] = [], saved?: unknown) {
        this.restore(saved);
    }

    volumeOf(track: number): number {
        return this.volumes[track] ?? FULL_VOLUME;
    }

    setVolume(track: number, value: unknown): void {
        this.volumes[track] = clampVolume(value, this.volumeOf(track));
    }

    panOf(track: number): number {
        return this.pans[track] ?? 0;
    }

    setPan(track: number, value: unknown): void {
        this.pans[track] = clampPan(value, this.panOf(track));
    }

    setMetronome(value: unknown): void {
        this.metronome = clampVolume(value, this.metronome);
    }

    isMuted(track: number): boolean {
        return !!this.muted[track];
    }

    isSolo(track: number): boolean {
        return !!this.solos[track];
    }

    /** A track is never muted and solo at once. */
    toggleMute(track: number): void {
        this.muted[track] = !this.muted[track];
        this.solos[track] = false;
    }

    /** Several tracks can be solo. */
    toggleSolo(track: number): void {
        this.solos[track] = !this.solos[track];
        this.muted[track] = false;
    }

    /** Why a track is not heard, empty when it is. */
    silentReason(track: number): string {
        if (this.isMuted(track)) {
            return "Muted";
        }
        if (!this.isSolo(track) && Object.values(this.solos).some(Boolean)) {
            return "Another track is solo";
        }
        return this.volumeOf(track) === 0 ? "Volume is 0" : "";
    }

    /** By track index */
    output(): TrackMix[] {
        return this.tracks.map(({ index }) => ({
            level: this.silentReason(index) ? 0 : this.volumeOf(index) / FULL_VOLUME,
            pan: this.panOf(index) / MAX_PAN,
        }));
    }

    /** The master volume belongs to the device and is not part of the mix. */
    reset(): void {
        this.metronome = FULL_VOLUME;
        this.volumes = {};
        this.pans = {};
        this.muted = {};
        this.solos = {};
    }

    save(): SavedMix {
        return {
            metronome: this.metronome,
            tracks: this.tracks.map((track) => ({ ...track, volume: this.volumeOf(track.index), pan: this.panOf(track.index) })),
        };
    }

    private restore(saved: unknown): void {
        const mix = saved as Partial<SavedMix> | null | undefined;
        this.setMetronome(mix?.metronome);
        const rows = Array.isArray(mix?.tracks) ? mix.tracks.filter((row) => row && typeof row === "object") : [];
        for (const [track, row] of matchTracks(this.tracks, rows)) {
            this.setVolume(track.index, row.volume);
            this.setPan(track.index, row.pan);
        }
    }
}

/**
 * Find the saved row of each track. The file may have been replaced since, with
 * the tracks in another order or renamed. A track without a match is a new one.
 */
export function matchTracks<T extends MixerTrack>(tracks: MixerTrack[], rows: T[]): Map<MixerTrack, T> {
    const matches = new Map<MixerTrack, T>();
    const free = [...rows];
    const take = (track: MixerTrack, isSame: (row: T) => boolean) => {
        const i = matches.has(track) ? -1 : free.findIndex(isSame);
        if (i >= 0) {
            matches.set(track, free.splice(i, 1)[0]);
        }
    };
    const signature = (track: MixerTrack) => JSON.stringify([track.name, track.program, track.isPercussion, track.tuning]);

    // Identical tracks are told apart by their order
    tracks.forEach((track) => take(track, (row) => signature(row) === signature(track)));
    // Renamed or retuned in place
    tracks.forEach((track) => take(track, (row) => row.index === track.index && row.program === track.program && row.isPercussion === track.isPercussion));
    return matches;
}

const MASTER_KEY = "masterVolume";

/** Of this device, for every arrangement. It is kept out of the user settings, which can go to the server. */
export function getMasterVolume(): number {
    return clampVolume(localStorage.getItem(MASTER_KEY));
}

export function setMasterVolume(value: unknown): number {
    const volume = clampVolume(value, getMasterVolume());
    localStorage.setItem(MASTER_KEY, String(volume));
    return volume;
}
