/** Track levels, mute and solo (R18, R57). Holds the state that the track list shows and the player gets. */
export const DEFAULT_VOLUME = 100;
export const MAX_VOLUME = 1000;

export class Mixer {
    /** Only the tracks whose level was changed, in percent */
    volumes: Record<number, number> = {};
    muted: Record<number, boolean> = {};
    soloTrackID = -1;

    volumeOf(trackID: number): number {
        return this.volumes[trackID] ?? DEFAULT_VOLUME;
    }

    /** An empty or invalid value keeps the current level. */
    setVolume(trackID: number, value: unknown): number {
        const volume = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
        if (Number.isFinite(volume)) {
            this.volumes[trackID] = Math.min(MAX_VOLUME, Math.max(0, volume));
        }
        return this.volumeOf(trackID);
    }

    isMuted(trackID: number): boolean {
        return !!this.muted[trackID];
    }

    toggleMute(trackID: number): void {
        this.soloTrackID = -1;
        this.muted[trackID] = !this.muted[trackID];
    }

    toggleSolo(trackID: number, allTrackIDs: number[]): void {
        if (this.soloTrackID === trackID) {
            this.soloTrackID = -1;
            this.muted = {};
            return;
        }
        this.soloTrackID = trackID;
        this.muted = Object.fromEntries(allTrackIDs.map((id) => [id, id !== trackID]));
    }
}
