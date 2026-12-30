<script>
import { ActionBuffer, baseURL, checkFetch, convertAlphaTexSyncPoint, findPreferredTrack, generalError, getSetting, isFirefox, releaseWakeLock, requestWakeLock } from "../app.js";
import { defineComponent, markRaw } from "vue";
import { notify } from "@kyvg/vue3-notification";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { editSong, recordAccess, serverMode } from "../library/store.ts";
import { inspectScore } from "../import-tab.ts";
import { checkClip, editableFields, openLocal, saveFile, saveGpc, saveLocalSync } from "../library/files.ts";
import { isLoggedIn } from "../auth-client.js";
import { connectSocketIO } from "../socket.ts";
import { getKeySignature } from "../util.ts";
import { clickClock, countIn, planCountIn, readCountIn, resolveCountInBars, setCountInLevel, setGuideLevel } from "../count-in.ts";
import { setupSelection } from "../selection.ts";
import { firstChangedBar, formatMarks, formatRoute, MIN_MARKS, parseMarks, resolveMarks } from "../../../backend/sync-map.ts";
import { readLastPractice, saveLastPractice } from "../library/last-practice.ts";
import { readPreview } from "../practice/preview.ts";
import { BarMap, loopLabel, readBarMap, routeOf } from "../practice/bar-map.ts";
import { setupBeatCursor } from "../practice/beat-cursor.ts";
import { setupStringNames } from "../practice/string-names.ts";
import { raiseEffects, readTextChords, separateTexts, setupChordMarks } from "../practice/chord-marks.ts";
import { prepareLyrics, setupLyrics } from "../practice/lyrics.ts";
import { CueGuide } from "../practice/cue-guide.ts";
import { cuePlacements, expandCues, positionTicks } from "../practice/cues.ts";
import { setupCueMarks } from "../practice/cue-marks.ts";
import { setupBarMarks } from "../practice/bar-marks.ts";
import { editorSection, EditorSession, sections } from "../practice/gpc-editor.ts";
import EditorSelection from "../components/EditorSelection.vue";
import EditorHelp from "../components/EditorHelp.vue";
import { MediaClick } from "../practice/media-click.ts";
import { markWindow, MediaMap, videoCueTimeline } from "../practice/media-map.ts";
import { AudioSource, EmbeddedSource } from "../practice/media-source.ts";
import { videoIdOf, YoutubeSource } from "../practice/youtube-source.ts";
import { drumLegend, instrument, loadLinearMidi, routeProblems, scoreWarnings, techniques } from "../practice/score-view.ts";
import { delayCursor, getAudioLatency, setAudioLatency } from "../practice/cursor-delay.ts";
import { setupFollowCursor } from "../practice/follow-cursor.ts";
import { clampVolume, exportMix, getLowerOthers, getMasterVolume, importMix, matchTracks, Mixer, setLowerOthers, setMasterVolume } from "../practice/mixer.ts";
import { soundingTracks } from "../practice/sounding.ts";
import { isTextField, resolveShortcut } from "../practice/shortcuts.ts";
import { clampSpeed, effectiveBpm, formatNumber, MAX_SPEED, MIN_SPEED, NORMAL_SPEED, stepBpm } from "../practice/speed.ts";
import { sendArticulations, sendClicks, sendEngine, sendMix, sendStrokes, useSynthWorker } from "../practice/synth.ts";
import { readSavedTone } from "../practice/hybrid.ts";
import { metronomeClicks, readStyle } from "../practice/metronome.ts";
import { Transport } from "../practice/transport.ts";
import { decodeClip } from "../practice/voice.ts";
import { neighbors, readOrder } from "../library/order.ts";
import ChordPopover from "../components/ChordPopover.vue";
import CueBanner from "../components/CueBanner.vue";
import CuePanel from "../components/CuePanel.vue";
import PlayingPanel from "../components/PlayingPanel.vue";
import { Listener, newListenState } from "../practice/listen-guide.ts";
import { setupListenMarks } from "../practice/listen-marks.ts";
import StrumEditor from "../components/StrumEditor.vue";
import StrumGuide from "../components/StrumGuide.vue";
import ListenPanel from "../components/ListenPanel.vue";
import PitchGuide from "../components/PitchGuide.vue";
import { hearFile, TabListener } from "../practice/listener.ts";
import { readNotes } from "../practice/score-notes.ts";
import { readAttacks, readFingering } from "../practice/strum-score.ts";
import ExportDialog from "../components/ExportDialog.vue";
import ListsDialog from "../components/ListsDialog.vue";
import { MAX_TRANSPOSE } from "../ui/rehearsal/controls.ts";
import ControlPanel from "../ui/rehearsal/ControlPanel.vue";
import TileDock from "../ui/rehearsal/TileDock.vue";
import { loadLayout, saveLayout } from "../ui/rehearsal/tile-layout.ts";
import RehearsalBar from "../ui/rehearsal/RehearsalBar.vue";
import SettingsPanel from "../ui/rehearsal/SettingsPanel.vue";
import TopBar from "../ui/rehearsal/TopBar.vue";
import SyncEditor from "../components/SyncEditor.vue";
import PitchEditor from "../components/PitchEditor.vue";
import SyncTimeline from "../components/SyncTimeline.vue";
import { reviewState } from "../practice/pitch-shape.ts";
import TrackMixer from "../components/TrackMixer.vue";
import { tuner } from "../tuner/state.ts";
import { tuningOfSong } from "../tuner/tunings.ts";
import ScoreWriter from "../components/ScoreWriter.vue";

const alphaTab = await import("@coderline/alphatab");
const { ScrollMode, StaveProfile, synth: { PlayerState } } = alphaTab;
useSynthWorker(alphaTab);

const speedActionBuffer = new ActionBuffer(1000);
/** Two clicks on the same beat within this time start playback there */
const DOUBLE_CLICK_MS = 400;
/** A recording that is not in place by then is not going to be */
const SETTLE_TIMEOUT_MS = 10_000;
/** Shorter gaps in the click are not worth a message */
const NOTICE_DELAY_MS = 1000;
const PREVIEW_MS = 6000;
/** Steps of the volume on the bar */
const VOLUME_STEP = 5;
/** Time to stop typing before showing the speed the recording really has */
const RATE_SETTLE_MS = 1200;

const syncOffsetYoutubeActionBuffer = new ActionBuffer(200);
const syncOffsetAudioActionBuffer = new ActionBuffer(200);

/** The guides that were showing when the editor was opened from a tab: back from it, they show again */
const guidesBeforeEditing = new Map();

export default defineComponent({
    /**
     * @type {SocketIOClient.Socket}
     */
    socket: null,

    /**
     * @type {alphaTab.AlphaTabApi}
     */
    api: null,

    /** The recording or video in use, null with the synthesizer */
    mediaSource: null,

    /** Created when first needed and kept, because they own an element of the page */
    audioSource: null,

    youtubeSource: null,

    /** @type {MediaClick} */
    mediaClick: null,

    /** Sync points that came inside the file, for its own backing track */
    embeddedSync: [],

    /** @type {Transport} */
    transport: null,

    /** @type {CueGuide} Only for songs of this browser */
    guide: null,

    cueMarks: null,
    barMarks: null,

    /** @type {Listener} Only for songs of this browser */
    listener: null,

    listenMarks: null,

    /** Recordings of the musician, also of cues deleted in this session, so that they can come back */
    clips: null,

    followCursor: null,

    undoCursorDelay: null,

    components: {
        EditorSelection,
        EditorHelp,
        ChordPopover,
        ControlPanel,
        TileDock,
        CueBanner,
        CuePanel,
        ExportDialog,
        FontAwesomeIcon,
        ListenPanel,
        ListsDialog,
        PitchGuide,
        PlayingPanel,
        RehearsalBar,
        SettingsPanel,
        StrumEditor,
        StrumGuide,
        SyncEditor,
        PitchEditor,
        SyncTimeline,
        TopBar,
        TrackMixer,
        ScoreWriter,
    },
    data() {
        return {
            isLoggedIn: false,
            serverMode,
            pendingRange: null,
            // Where the cursor was the last time, until the musician moves it or plays
            openPlace: null,
            /** Sizes of the bar and of the corner, in pixels, to leave them room */
            barHeight: 84,
            dockHeight: 0,
            /** Where the tiles over the bar are, saved in this browser */
            tileLayout: loadLayout(getSetting().cornerSide ?? "right"),
            tileNames: { video: "the video", strum: "the strumming guide", chord: "the chord", pitch: "the pitch line" },
            /** Where notices and the count-in fit beside the tiles */
            tileRoom: { left: 16, bottom: 16, side: "left", center: 20 },
            /** The fingering of the strumming guide is open, in its own tile */
            isChordShown: false,
            /** Chord of the score whose fingering is open */
            chord: null,
            isChoosingLists: false,
            neighbors: {},
            youtube: {},
            tabID: -1,
            tracks: [],
            writtenRoute: "",
            linearMidi: false,
            drumHits: [],
            keyboardStaves: 0,
            hasStrings: false,
            fontStatus: "Loading Sonivox…",
            presets: [],
            techniques,
            /** Index of the track that the song always opens on, null without one */
            defaultTrack: null,
            /** Tracks that are seen at once, null with a single one. The selected one goes first. */
            shownTracks: null,
            scoreWarnings: [],
            panel: null,
            libraryPath: "/",
            tab: {},
            playing: false,
            countInSettings: { enabled: false, bars: 1, lapMode: "same" },
            enableMetronome: false,
            isCountingIn: false,
            // The recording is not in place yet, so the count has not started
            isWaitingForMedia: false,
            // { text, isFatal } when the recording or video cannot play
            mediaProblem: null,
            // Why the metronome cannot follow this recording, empty when it can
            syncReason: "",
            // First bar that changed since the marks were confirmed, null if none did
            changedBar: null,
            clickNotice: "",
            isPreviewing: false,
            previewEndMs: null,
            // What the counter shows: { bar, bars, beat, beatsPerBar, durationMs }
            countInProgress: null,
            countInNotice: "",
            seekDownBeat: null,
            lastClick: null,
            seekAfterPause: null,
            // Written tempo and meter at the cursor
            cursor: { bar: 0, bpm: 120, numerator: 4, denominator: 4 },
            barCount: 0,
            sections: [],
            transpose: 0,
            audioLatency: getAudioLatency(),
            isFollowing: true,
            isStrumVisible: this.$route.name !== "editor" && !!guidesBeforeEditing.get(String(this.$route.params.id))?.strum,
            isPitchVisible: this.$route.name !== "editor" && !!guidesBeforeEditing.get(String(this.$route.params.id))?.pitch,
            /** The video plays by parts to be listened to, and the score does not follow it */
            isListening: false,
            /** Times of the recording for the score, null without confirmed marks */
            mediaMap: null,
            isExporting: false,
            // The line of cues starts hidden: they are heard
            isGuideVisible: false,
            shownCues: [],
            /** What is heard of the musician, not of a recording */
            instrument: newListenState(),
            sectionsList: sections,
            editing: this.$route.name === "editor",
            /** Writing the score file, over the rehearsal view */
            writing: this.$route.name === "writer",
            editor: null,
            section: "",
            editorBar: 0,
            selectedBars: [0],
            selectedPattern: "",
            selectedNote: null,
            selectedMark: 0,
            /** The note shown in the Pitch section, and its recording */
            pitchFocus: null,
            /** The selected mark was chosen on the score or in the list: its actions open on the score */
            pinned: false,
            /** The cue chosen on the score, for the Cues panel */
            cueFocus: null,
            selectedCue: "",
            pitchSource: "",
            /** While tapping, the metronome would lead the hand */
            isTapping: false,
            /** The note to tap, as a bar and a position in it */
            tapPlace: null,
            videoJumps: [-3000, -1000, -500, 500, 1000, 3000],
            videoURL: "",
            editorError: "",
            editorRevision: 0,
            compactHeader: false,
            compactSongHeader: false,
            songHeaderHeight: 0,
            /** Height of the compressed header, under which the writing bar sticks */
            compactSongHeaderHeight: 49,
            saving: false,
            panelHeight: 48,
            // Counts the voices that become ready
            voiceChanges: 0,
            enableBackingTrack: true,
            isLooping: false,
            speed: NORMAL_SPEED,
            videoRate: 0.33,
            actualVideoRate: null,
            videoRates: [0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2],
            ready: false,
            selectedTrack: 0,
            mixer: new Mixer(),
            hybridAudio: localStorage.getItem("mytabs:hybrid") === "1",
            engineRoutes: {},
            enginePrograms: {},
            guitarTones: {},
            guitarIRs: {},
            stringTracks: [],
            lowerOthers: getLowerOthers(),
            // Tracks with a note where the music is
            sounding: [],
            masterVolume: getMasterVolume(),
            isMasterMuted: false,
            currentAudio: "synth",
            youtubeList: [],
            audioList: [],
            audio: {},
            scrollMode: ScrollMode.Continuous,
            keySignature: "",
            playbackRange: null,
            savedPlaybackRange: null,
            playbackRangeRestoreTimer: undefined,
            selectionController: null,
            keepAwakeContext: null,

            keyEvents: (e) => {
                // The video plays by parts to be listened to: nothing may move it
                if (this.isListening) {
                    if (e.key === "Escape") this.$refs.listenPanel?.stop();
                    else if (!isTextField(e.target) && resolveShortcut(e)) e.preventDefault();
                    return;
                }
                if (this.editing) return this.editorKeys(e);
                if (this.writing && !this.panel && this.$refs.writer?.handleKey(e)) return;
                if (e.key === "Escape" && this.panel) {
                    e.preventDefault();
                    if (this.panel === "settings") {
                        this.closeAllList();
                        document.querySelector(".settings-button:not(.tuner-button)")?.focus({ preventScroll: true });
                    } else {
                        this.$refs.bar.closeWithFocus();
                    }
                    return;
                }
                // E goes to writing the score, as it comes back from it (02 bis)
                if (!this.writing && !serverMode && e.code === "KeyE" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !isTextField(e.target) && !e.repeat) {
                    e.preventDefault();
                    this.$router.push(`/tab/${this.tabID}/write`);
                    return;
                }
                const action = resolveShortcut(e);
                if (!action) {
                    return;
                }
                e.preventDefault();
                if (action === "leaveField") {
                    e.target.blur();
                } else {
                    this.runShortcut(action);
                }
            },
            setting: {},
            simpleSyncSecond: -1,
            isInitializingAudio: false, // Flag to prevent sync point clearing during audio init
        };
    },
    computed: {
        /** Tracks that stand out from the others, null when all sound alike */
        leadTracks() {
            return this.lowerOthers ? this.shownTracks ?? [this.selectedTrack] : null;
        },
        cueVersion() {
            return `${this.voiceChanges} ${this.speed} ${this.syncReason} ${this.barCount}`;
        },
        strumBook() {
            return this.editor?.draft.strum ?? this.tab.practice?.strum ?? { patterns: [], assignments: [] };
        },

        /**
         * The marks of the open video over the score. Drift is how far a mark is from the line between
         * the marks on either side, in milliseconds: a mark far from it was probably pressed late or early.
         */
        syncPins() {
            if (!this.editing || this.section !== "youtube" || !this.isVideo || !this.editor) return [];
            const video = this.editor.draft.youtube.find((item) => "youtube-" + item.videoID === this.currentAudio);
            if (!video || video.syncMethod !== "advanced") return [];
            const { marks } = parseMarks(video.advancedSync);
            const drift = new Map();
            const ticks = new Map();
            const resolved = resolveMarks(marks, routeOf(this.getBarMap()));
            if (resolved.points.length === resolved.marks.length) {
                resolved.points.forEach((point, i) => {
                    ticks.set(`${resolved.marks[i].bar}:${resolved.marks[i].pass}:${resolved.marks[i].position}`, point.tick);
                    const [before, after] = [resolved.points[i - 1], resolved.points[i + 1]];
                    if (!before || !after || after.tick === before.tick) return;
                    const expected = before.ms + ((after.ms - before.ms) * (point.tick - before.tick)) / (after.tick - before.tick);
                    const { bar, pass, position } = resolved.marks[i];
                    drift.set(`${bar}:${pass}:${position}`, point.ms - expected);
                });
            }
            return marks.map((mark) => {
                const key = `${mark.bar}:${mark.pass}:${mark.position}`;
                return { ...mark, drift: drift.get(key) ?? null, tick: ticks.get(key) ?? null };
            });
        },

        /** A flag over the score for each place of each cue, in the Cues section */
        cueFlags() {
            if (!this.editing || this.section !== "cues" || !this.api?.score) return [];
            const count = new Map();
            return this.tab.cues.flatMap((cue) =>
                cuePlacements(cue).filter(({ status }) => status === "ok").map(({ bar }) => {
                    const length = this.api.score.masterBars[bar]?.calculateDuration() || 1;
                    const row = count.get(bar) ?? 0;
                    count.set(bar, row + 1);
                    return { id: cue.id, bar, row, label: cue.label, clicks: cue.clicks, off: !cue.enabled, position: Math.min(1, positionTicks(cue.position) / length) };
                })
            );
        },

        /** The measured notes of the track in the Pitch section, to mark them in the score */
        measuredDots() {
            if (this.section !== "pitch") return [];
            const item = this.expression?.find(({ track, source }) => track === this.selectedTrack && source === this.pitchSource);
            return (item?.notes ?? []).map((note) => ({ bar: note.bar, tick: note.tick, string: note.string, state: reviewState(note) }));
        },

        /** Bends as played, by track. Null where they cannot be kept. */
        expression() {
            if (serverMode) return null;
            return this.editor?.draft.expression ?? this.tab.practice?.expression ?? [];
        },

        isGuideShown() {
            return this.isStrumVisible || this.isPitchVisible;
        },

        /** The tiles over the bar that are seen now */
        shownTiles() {
            const guides = !this.editing && this.ready;
            return {
                video: this.isVideo || (!this.editing && this.hasSyncOffset && this.currentAudio.startsWith("audio-")),
                strum: guides && this.isStrumVisible,
                chord: guides && this.isStrumVisible && this.isChordShown,
                pitch: guides && this.isPitchVisible,
            };
        },

        toolbarState() {
            const track = this.tracks[this.selectedTrack];
            const lap = this.instrument.laps.at(-1);
            return {
                track: track?.name || "Loading…",
                instrument: track?.instrument || "",
                source: this.sourceName,
                playing: this.playing,
                counting: this.isCountingIn,
                transpose: this.transpose,
                speed: formatNumber(this.speed),
                bpm: this.practiceTempo,
                minBpm: effectiveBpm(this.cursor.bpm, MIN_SPEED),
                maxBpm: effectiveBpm(this.cursor.bpm, MAX_SPEED),
                volume: this.masterVolume,
                loop: this.isLooping,
                loopLabel: this.isLooping && this.loopBars ? loopLabel(this.getBarMap(), this.loopBars) : "",
                countIn: this.countInSettings.enabled,
                countInBars: this.countInSettings.bars,
                metronome: this.enableMetronome,
                metronomeLevel: this.mixer.metronome,
                metronomeReason: this.metronomeReason,
                solo: this.mixer.isSolo(this.selectedTrack),
                mute: this.mixer.isMuted(this.selectedTrack),
                mixReason: this.synthOnlyReason,
                compact: !!this.setting.toolbarAutoHide,
                video: this.isVideo,
                countInLaps: this.countInLaps,
                hasCues: !serverMode && this.ready,
                cues: !!this.tab.cues?.length && !this.mixer.isGuideMuted,
                cueCount: this.tab.cues?.length ?? 0,
                strumming: this.isStrumVisible,
                listening: this.instrument.status !== "off",
                listenResult: lap?.evaluated ? `${lap.hits}/${lap.evaluated}` : "",
                pitch: this.isPitchVisible,
            };
        },

        sourceName() {
            const names = { synth: this.hybridAudio ? "Synth · Rust" : "Synth", none: "No sound", backingTrack: "Backing track" };
            return names[this.currentAudio] ?? (this.isVideo ? "YouTube" : this.currentAudio.substring(6));
        },

        hasSyncOffset() {
            return this.syncMethod === "simple" && this.isLoggedIn && this.setting.showSyncOffset;
        },

        /** Selected bars, zero-based and both included, with the notes where they start and end */
        loopBars() {
            return this.playbackRange ? this.getBarMap().loopOf(this.playbackRange) : null;
        },

        /** With a loop, whether the count comes back */
        countInLaps() {
            if (!this.countInSettings.enabled || !this.isLooping) {
                return "";
            }
            return resolveCountInBars(this.countInSettings).lap > 0 ? "every lap" : "first lap only";
        },

        writtenTempo() {
            return formatNumber(this.cursor.bpm);
        },

        practiceTempo() {
            return formatNumber(effectiveBpm(this.cursor.bpm, clampSpeed(this.speed)));
        },

        countInPreview() {
            const { enabled, bars } = this.countInSettings;
            return enabled ? planCountIn(bars, { ...this.cursor, speed: clampSpeed(this.speed) / 100 }) : null;
        },

        /** Why the synthesizer-only options are off, empty when they work */
        synthOnlyReason() {
            if (this.currentAudio === "synth") {
                return "";
            }
            const source = this.currentAudio.startsWith("youtube-") ? "a video" : this.currentAudio === "none" ? "the audio muted" : "a recording";
            return `Not available with ${source}. Choose Synth in the Audio list to use it.`;
        },

        metronomeStyle() {
            return readStyle(this.setting.metronome);
        },
        metronomeReason() {
            return this.currentAudio === "synth" || this.currentAudio === "none" ? this.synthOnlyReason : this.syncReason;
        },

        /** The recording whose marks can be edited, null for the others */
        editableMedia() {
            return this.currentAudio.startsWith("youtube-") ? this.youtube : this.currentAudio.startsWith("audio-") ? this.audio : null;
        },

        isVideo() {
            return this.currentAudio.startsWith("youtube-");
        },

        soundingPreset() {
            const track = this.tracks[this.selectedTrack];
            if (!track || !this.presets.length) return this.fontStatus;
            const bank = track.drums ? 128 : 0;
            const preset = this.presets.find((p) => p.bank === bank && p.presetNumber === track.program);
            const fallback = track.drums && this.presets.find((p) => p.bank === bank && p.presetNumber === 0);
            return preset?.name || (fallback ? fallback.name + " (fallback kit)" : "Preset unavailable");
        },

        syncMethod() {
            if (this.currentAudio.startsWith("youtube-")) {
                return this.youtube.syncMethod;
            } else if (this.currentAudio.startsWith("audio-")) {
                return this.audio.syncMethod;
            } else {
                return undefined;
            }
        },
    },

    watch: {
        selectedTrack() {
            this.shareTuning();
        },
        strumBook(book) {
            if (this.hybridAudio && this.api?.score) sendStrokes(this.api, book);
        },
        editing(value) {
            this.compactSongHeader = false;
            if (!value) this.$nextTick(() => this.observeSongHeader());
        },
        tab(value) {
            if (!value.title || this._isLeaving) return;
            document.title = `${value.title} – Learn MyTabs`;
            if (this.$route.name !== "tab") return;
            const slug = [value.artist, value.title].filter(Boolean).join(" ")
                .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
                .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "song";
            // "edit" is reserved for the editor route.
            const safeSlug = slug === "edit" ? "edit-song" : slug;
            if (this.$route.params.slug !== safeSlug) {
                this.$router.replace({ name: "tab", params: { id: this.tabID, slug: safeSlug }, query: this.$route.query, hash: this.$route.hash });
            }
        },
        "$route.query.section"(value) {
            if (this.editing && this.$route.name === "editor") this.switchSection(value);
        },
        async simpleSyncSecond(newVal, oldVal) {
            if (this.editing) return;
            if (!this.api) {
                return;
            }

            // Skip if we're in the middle of initializing audio to prevent clearing sync points
            if (this.isInitializingAudio) {
                console.log("Skipping simpleSyncSecond watcher during audio initialization");
                return;
            }

            let obj;

            if (this.currentAudio.startsWith("youtube-")) {
                if (!this.youtube) {
                    return;
                }
                obj = this.youtube;
            } else if (this.currentAudio.startsWith("audio-")) {
                if (!this.audio) {
                    return;
                }
                obj = this.audio;
            }

            this.pause();

            obj.simpleSync = this.simpleSyncSecond * 1000;

            // Bug? If change to EnabledExternalMedia, andthis.api.updateSettings(), this sync point can not be applied correctly.
            // So it must change to EnabledSynthesizer first, then change to EnabledExternalMedia
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
            this.api.updateSettings();

            this.simpleSync(obj.simpleSync);

            // Restore
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
            this.api.updateSettings();

            // Save
            if (this.currentAudio.startsWith("youtube-")) {
                this.api.player.output.handler = this.mediaSource?.handler;
                syncOffsetYoutubeActionBuffer.run(() => {
                    if (oldVal !== -1) {
                        this.saveYoutube();
                    }
                });
            } else {
                this.api.player.output.handler = this.mediaSource?.handler;
                syncOffsetAudioActionBuffer.run(() => {
                    if (oldVal !== -1) {
                        this.saveAudio();
                    }
                });
            }
        },

        "youtube.simpleSync"() {
            if (!this.api || !this.youtube) {
                return;
            }
            this.simpleSyncSecond = parseFloat((this.youtube.simpleSync / 1000).toFixed(2));
        },

        "audio.simpleSync"() {
            if (!this.api || !this.audio) {
                return;
            }
            this.simpleSyncSecond = parseFloat((this.audio.simpleSync / 1000).toFixed(2));
        },

        playing() {
            if (!this.api) {
                return;
            }

            if (this.playing) {
                requestWakeLock();
            } else {
                releaseWakeLock();
            }
        },

        countInSettings(settings) {
            if (!this.api) {
                return;
            }
            const { enabled, ...options } = settings;
            if (!serverMode) {
                this.savePractice({ enableCountIn: enabled, countIn: options });
            } else {
                this.setConfig("enableCountIn", enabled);
                this.setConfig("countIn", options);
            }
            this.applyLooping();
            if (this.isCountingIn) {
                this.countInNotice = "The change applies from the next lead-in";
            }
        },

        transpose() {
            if (!this.api) {
                return;
            }
            this.applyTranspose();
            this.setConfig("transpose", this.transpose);
        },

        enableMetronome() {
            if (!this.api) {
                return;
            }
            this.applyLevels();
            this.setConfig("enableMetronome", this.enableMetronome);
        },

        isLooping() {
            if (!this.api) {
                return;
            }
            this.applyLooping();
            if (!serverMode) this.savePractice({ isLooping: this.isLooping, range: this.pendingRange ?? this.currentLoopBars() });
            else this.setConfig("isLooping", this.isLooping);
        },

        speed(newVal) {
            if (!this.api) {
                return;
            }
            const speed = clampSpeed(newVal);
            if (this.editing) {
                this.api.playbackSpeed = speed / 100;
                return;
            }

            this.setConfig("speed", speed);
            // Rate limit the speed change action
            speedActionBuffer.run(() => {
                if (!this.api) {
                    return;
                }
                this.api.playbackSpeed = speed / 100;
            });
        },

        // Switch Audio Source
        async currentAudio() {
            console.log("Switching audio to:", this.currentAudio);

            if (!this.api) {
                return;
            }

            this.pause();
            this.leaveMedia();
            this.applyLooping();

            // Save the playback range before switching audio source.
            const range = this.api.playbackRange;
            if (range) {
                this.savedPlaybackRange = { startTick: range.startTick, endTick: range.endTick };
            }

            this.applyLevels();

            if (this.currentAudio === "synth") {
                await this.initSynth();
            } else if (this.currentAudio === "backingTrack") {
                // Another recording may have left its own marks in the score
                this.api.score.applyFlatSyncPoints(this.embeddedSync);
                this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledBackingTrack;
                this.api.updateSettings();
                this.pause();
                this.followMedia(new EmbeddedSource(() => this.api?.player?.output?.audioElement));
            } else if (this.currentAudio.startsWith("youtube-")) {
                const videoID = this.currentAudio.substring(8);
                await this.initYoutube(videoID);
            } else if (this.currentAudio.startsWith("audio-")) {
                const filename = this.currentAudio.substring(6);
                await this.initAudio(filename);
            } else if (this.currentAudio === "none") {
                // Workaround: alphaTab.PlayerMode.Disabled is not working, so just mute the volume.
                // applyLevels() does it. Not on top of a recording, which would go on unseen.
                await this.initSynth();
            } else {
                // Unknown audio source, fallback to synth
                await this.initSynth();
                notify({
                    type: "error",
                    title: "Error",
                    text: "Unknown audio source, fallback to synth.",
                });
                return;
            }

            this.setConfig("audio", this.currentAudio);
        },
    },

    // Mounted
    async mounted() {
        window.addEventListener("scroll", this.songScroll, { passive: true });
        this.observeSongHeader();
        this.isLoggedIn = await isLoggedIn();
        this.setting = getSetting();
        this.tabID = this.$route.params.id;
        const origin = history.state?.back;
        if (!serverMode) {
            const order = readOrder();
            const isFromLibrary = origin && this.$router.resolve(origin).meta.library;
            // Going from a song to the next one does not lose the view they come from
            this.libraryPath = isFromLibrary ? origin : origin?.startsWith("/tab/") ? order.path : "/";
            this.neighbors = neighbors(order, this.tabID);
        }
        const urlParams = new URLSearchParams(window.location.search);

        try {
            if (!serverMode) {
                const local = await openLocal(this.tabID);
                if (this._isLeaving) return local.dispose();
                this.tab = local.tab;
                this.audioList = local.audioList;
                this.youtubeList = local.youtubeList;
                this.dispose = local.dispose;
                this.clips = local.clips;
                if (this.editing) {
                    this.editor = new EditorSession(this.tabID, editableFields(this.tab));
                    this.section = editorSection(this.tabID, this.$route.query.section);
                    this.youtubeList = this.editor.draft.youtube;
                    window.addEventListener("beforeunload", this.checkUnsaved);
                }
                this.scoreURL = URL.createObjectURL(local.score);
                this.pendingRange = this.editing ? null : this.tab.practice.range;
                await recordAccess(this.tabID);
            }
            this.openPlace = this.editing || this.writing ? null : readLastPractice(this.tabID)?.place ?? null;
            // Override trackID if provided in URL
            let requested;
            const trackParam = urlParams.get("track");
            if (trackParam) {
                const id = parseInt(trackParam);
                if (!isNaN(id)) {
                    requested = id;
                    this.setConfig("trackID", id);
                }
            }

            // Override audio source if provided in URL
            const audioParam = urlParams.get("audio");
            if (audioParam) {
                this.setConfig("audio", audioParam);
            }

            this.defaultTrack = this.getConfig("defaultTrack", null) ?? null;
            const trackID = requested ?? this.defaultTrack ?? this.getConfig("trackID", -1);

            // Load the AlphaTab
            await this.load(trackID);

            window.addEventListener("keydown", this.keyEvents);
            window.addEventListener("pagehide", this.rememberPractice);

            // Warm up the audio device on first interaction
            window.addEventListener("pointerdown", this.keepAudioDeviceAwake, { once: true });
            window.addEventListener("pointerdown", this.wakeClock, { once: true });
        } catch (e) {
            notify({
                type: "error",
                title: "Error",
                text: e.message,
            });
        }

        // The page may have been left while loading
        if (!this._isLeaving && serverMode) {
            await this.initSocketIO();
        }

        console.log("Mounted");
    },
    async beforeRouteLeave() {
        if (this.saving) return false;
        if (this.writing && this.$refs.writer && !(await this.$refs.writer.confirmLeave())) return false;
        return !this.editor?.dirty || window.confirm("Discard unsaved changes?");
    },
    beforeUnmount() {
        console.log("Before unmount");
        tuner.song = null;
        window.removeEventListener("scroll", this.songScroll);
        this._songHeaderObserver?.disconnect();
        this.rememberPractice();
        window.removeEventListener("beforeunload", this.checkUnsaved);
        window.removeEventListener("pagehide", this.rememberPractice);
        this._isLeaving = true;
        this.destroyContainer();
        this.dispose?.();
        if (this.scoreURL) URL.revokeObjectURL(this.scoreURL);
        window.removeEventListener("keydown", this.keyEvents);
        window.removeEventListener("pointerdown", this.keepAudioDeviceAwake);
        window.removeEventListener("pointerdown", this.wakeClock);
        this.closeKeepAwakeContext();
        clickClock.keepAwake("music", false);

        this.socket?.disconnect();
    },
    methods: {
        /** The tuner starts on the tuning of the track that is shown */
        shareTuning() {
            const track = this.api?.score?.tracks[this.selectedTrack];
            const staff = track?.staves[0];
            tuner.song = staff && !staff.isPercussion && staff.tuning.length ? tuningOfSong(`This song · ${this.tracks[this.selectedTrack]?.name || "track"}`, [...staff.tuning]) : null;
        },
        /** For the library to offer going on from here. */
        rememberPractice() {
            if (this.editing || !this.ready || !this.api?.score) return;
            try {
                const map = this.getBarMap();
                const range = this.isLooping ? this.api.playbackRange : null;
                const loop = range ? map.loopOf(range) : null;
                const tick = range?.startTick ?? this.api.tickPosition;
                const bar = loop?.from ?? map.at(tick)?.index ?? 0;
                saveLastPractice({
                    id: this.tabID,
                    from: bar + 1,
                    to: loop ? loop.to + 1 : undefined,
                    bpm: Math.round(map.tempoAt(tick) * clampSpeed(this.speed) / 100),
                    preview: readPreview(this.api.score.tracks[this.selectedTrack], bar),
                    // Leaving before it was reached does not lose it
                    place: this.openPlace ?? map.placeOf(this.api.tickPosition) ?? undefined,
                });
            } catch (error) {
                // Leaving goes on without it
                console.warn("Could not remember the practice", error);
            }
        },

        async load(trackID) {
            if (this.api) {
                this.destroyContainer();
            }
            // alphaTab measures the texts once, so the letters have to be there. Without them it uses Arial.
            await Promise.all(["400", "700"].map((weight) => document.fonts.load(`${weight} 15px "Archivo Variable"`))).catch(console.warn);
            if (this._isLeaving) return;

            if (!serverMode) {
                const track = await this.initContainer(null, trackID);
                this.setConfig("trackID", track);
                return;
            }
            const res = await fetch(baseURL + `/api/tab/${this.tabID}`, {
                credentials: "include",
            });

            try {
                await checkFetch(res);
            } catch (e) {
                if (e.message === "Not logged in") {
                    this.$router.push("/login");
                    return;
                } else {
                    throw e;
                }
            }

            const data = await res.json();
            if (data.tab) {
                this.tab = data.tab;
                this.youtubeList = data.youtubeList;
                this.audioList = data.audioList;
            }

            const tempToken = await this.getTempToken();

            // Requested trackID may be invalid, so we need to get the actual trackID used
            trackID = await this.initContainer(tempToken, trackID);

            this.setConfig("trackID", trackID);
        },

        toggleCountIn() {
            this.countInSettings = { ...this.countInSettings, enabled: !this.countInSettings.enabled };
        },

        toggleMetronome() {
            if (this.metronomeReason) {
                notify({ type: "warn", title: "Metronome", text: this.metronomeReason });
                return;
            }
            this.enableMetronome = !this.enableMetronome;
        },

        /**
         * Turn the loop on or off. It comes back to the last one if the cursor
         * is inside, or takes the current bar. Turning it off lets the music go
         * on past the selection.
         */
        toggleLoop() {
            if (!this.api || !this.ready) {
                return;
            }
            this.isLooping = !this.isLooping;
            if (!this.isLooping) {
                this.selectionController.clearLoop();
            } else if (!this.api.playbackRange) {
                const map = this.getBarMap();
                const tick = this.api.tickPosition;
                const last = this._lastLoop && map.ticksOf(this._lastLoop);
                const bar = map.at(tick);
                if (last && tick >= last.startTick && tick <= last.endTick) {
                    this.selectionController.setLoop(this._lastLoop);
                } else if (bar) {
                    this.selectionController.setLoop({ from: bar.index, to: bar.index });
                }
            }
        },

        /** Selected bars right now. `loopBars` is updated later, and keys can come faster. */
        currentLoopBars() {
            const range = this.api?.playbackRange;
            return range ? this.getBarMap().loopOf(range) : null;
        },

        stepLoopNote(edge, delta) {
            this.selectionController?.stepNote(edge, delta, this.transport.state !== "ready");
        },

        updateSections(map) {
            this.sections = map.sections();
            for (const cue of expandCues(this.tab.cues ?? [])) {
                if (cue.bar < map.barCount && cue.status === "ok" && !this.sections.some(({ index, name }) => index === cue.bar && name === cue.label)) {
                    this.sections.push({ index: cue.bar, name: cue.label });
                }
            }
            this.sections.sort((a, b) => a.index - b.index);
        },

        // --- Cues ---

        setCues(cues) {
            if (this.saving) return;
            this.editor.change({ cues });
            this.showDraft();
        },

        showDraft() {
            if (this.tab.cues !== this.editor.draft.cues) {
                this.tab.cues = this.editor.draft.cues;
                this.updateSections(this.getBarMap());
                this.guide?.setCues(this.tab.cues);
                this.showCueMarks();
            }
            this.youtubeList = this.editor.draft.youtube;
            const video = this.youtubeList.find((item) => "youtube-" + item.videoID === this.currentAudio);
            if (video && video !== this.youtube && this.mediaSource) {
                this.youtube = video;
                this.applySync(video);
                this.youtubeSource.followVideo(() => this.api.updateSyncPoints());
                this.refreshSync();
            } else if (this.isVideo && !video) {
                this.currentAudio = "synth";
            }
        },

        checkUnsaved(event) {
            if (this.editor?.dirty || this.saving) {
                event.preventDefault();
                event.returnValue = "";
            }
        },

        /** The space under the header follows its whole size, which it has when it is not compressed. */
        observeSongHeader() {
            this._songHeaderObserver?.disconnect();
            const header = this.$refs.songHeader;
            if (!header) return;
            this._songHeaderObserver = new ResizeObserver(() => {
                if (!this.compactSongHeader) this.songHeaderHeight = header.offsetHeight;
                else this.compactSongHeaderHeight = header.offsetHeight;
            });
            this._songHeaderObserver.observe(header);
        },

        /** Going down compresses the header to what is used while playing; going back up brings all of it. */
        songScroll() {
            if (this.editing) return;
            const top = Math.max(0, window.scrollY);
            const previous = this._songScrollTop ?? 0;
            if (Math.abs(top - previous) <= 3 && top > 0) return;
            this._songScrollTop = top;
            // Writing, the bar goes under the header as soon as the page moves: the header is
            // compressed at once and stays so, and the bar sticks under it without moving
            if (this.writing) {
                this.compactSongHeader = top > 0;
                return;
            }
            if (top < this.songHeaderHeight) {
                this.compactSongHeader = false;
            } else if (top > previous) {
                this.compactSongHeader = true;
            } else if (!(this.playing && this.isFollowing)) {
                // The score following the cursor back up is not them asking for the header
                this.compactSongHeader = false;
            }
        },

        editorScroll(event) {
            if (!this.editing) return;
            const pane = event.currentTarget;
            const top = Math.max(0, pane.scrollTop);
            // The score and the controls scroll independently.
            this._scrollPositions ??= new WeakMap();
            const previous = this._scrollPositions.get(pane) ?? 0;
            // Otherwise the space it leaves would end the scroll, which brings the header back, again and again
            const hasRoom = pane.scrollHeight - pane.clientHeight > (this.$refs.editorHeader?.offsetHeight ?? 0);
            // A header of another size moves the scroll by itself: that is not the person, or it would turn back and forth
            if (performance.now() - (this._headerChangedAt ?? -Infinity) < 300) {
                this._scrollPositions.set(pane, top);
                return;
            }
            const wasCompact = this.compactHeader;
            if (top === 0 || top < previous - 3) {
                this.compactHeader = false;
            } else if (top > 24 && top > previous + 3 && hasRoom && !this.$refs.editorHeader?.querySelector("details[open]")) {
                this.compactHeader = true;
            } else if (Math.abs(top - previous) <= 3) {
                return;
            }
            if (this.compactHeader !== wasCompact) this._headerChangedAt = performance.now();
            this._scrollPositions.set(pane, top);
        },

        editorKeys(event) {
            if (!(event.ctrlKey || event.metaKey)) return;
            const key = event.key.toLowerCase();
            if (key === "s") this.saveEditor();
            else if (!isTextField(event.target) && (key === "z" || key === "y")) this.historyStep(key === "z" && !event.shiftKey);
            else return;
            event.preventDefault();
        },

        historyStep(back) {
            if (this.saving || !(back ? this.editor.undo : this.editor.redo).length) return;
            this.stopPreview();
            this.editor.step(back);
            this.editorRevision++;
            this.editorError = "";
            this.showDraft();
        },

        restoreEditor(version) {
            if (this.saving || (this.editor.dirty && !window.confirm("Discard unsaved changes?"))) return;
            this.stopPreview();
            if (version) {
                for (const [key, clip] of version.clips) this.clips.set(key, clip);
            }
            this.editor.reset(version?.data);
            this.editorRevision++;
            this.editorError = "";
            this.showDraft();
        },

        async saveEditor() {
            if (this.saving || !this.editor?.dirty) return;
            this.saving = true;
            this.editorError = "";
            this.stopPreview();
            try {
                await saveGpc(this.tabID, this.editor.saved, this.editor.draft, this.clips);
                this.editor.savedVersion(this.clips);
                notify({ type: "success", text: "Changes saved." });
            } catch (error) {
                this.editorError = error.message;
            } finally {
                this.saving = false;
            }
        },

        switchSection(value) {
            this.stopPreview();
            this.compactHeader = false;
            this.editorError = "";
            this.section = editorSection(this.tabID, value);
            this.selectedNote = null;
            this.pinned = false;
            this.showCueMarks();
            if (this.section === "youtube" && !this.isVideo && this.youtubeList.length) this.audioYoutube(this.youtubeList[0].videoID);
            // The Pitch section plays the measured recording, if it is open
            if (this.section !== "youtube" && !(this.section === "pitch" && this.currentAudio !== "synth")) {
                this.pause();
                this.currentAudio = "synth";
            }
        },

        selectEditorBar(bar, bars) {
            this.editorBar = bar;
            this.selectedBars = bars;
            this.selectedNote = null;
        },

        /** Keys on the score for the marks */
        markCommand(name) {
            const editor = this.$refs.syncEditor;
            if (!editor) return;
            if (name === "mark") {
                if (this.selectedNote && !editor.needsPass) editor.markNow();
            } else if (this.pinned) editor.nudge(name === "earlier" ? -10 : 10);
        },

        barLength(bar) {
            return this.api.score.masterBars[bar]?.calculateDuration() ?? 1;
        },

        selectEditorNote(bar, position) {
            this.pinned = false;
            this.editorBar = bar;
            this.selectedNote = { bar, position };
        },

        addVideo() {
            const videoID = videoIdOf(this.videoURL);
            if (!videoID || videoID.length !== 11) {
                this.editorError = "Enter a valid YouTube URL.";
                return;
            }
            if (!this.youtubeList.some((video) => video.videoID === videoID)) {
                if (this.youtubeList.length >= 64) {
                    this.editorError = "This song already has 64 videos.";
                    return;
                }
                const video = { videoID, syncMethod: "simple", simpleSync: 0, advancedSync: "" };
                this.editor.change({ youtube: [...this.youtubeList, video] });
                this.showDraft();
            }
            this.videoURL = "";
            this.editorError = "";
            this.audioYoutube(videoID);
        },

        removeVideo() {
            const videoID = this.youtube.videoID;
            this.editor.change({ youtube: this.youtubeList.filter((video) => video.videoID !== videoID) });
            this.showDraft();
            if (this.youtubeList.length) this.audioYoutube(this.youtubeList[0].videoID);
        },

        draftMarks(marks) {
            this.selectedMark = Math.min(this.selectedMark, Math.max(0, marks.length - 1));
            const bars = this.getBarMap();
            const route = routeOf(bars);
            const resolved = resolveMarks(marks, route);
            // An incomplete sequence can be saved. Only a usable map drives the metronome.
            const usable = resolved.points.length >= MIN_MARKS && !resolved.problems.length;
            const updated = {
                ...this.youtube,
                syncMethod: "advanced",
                advancedSync: formatMarks(marks),
                route: usable ? formatRoute(route) : undefined,
            };
            this.editor.change({ youtube: this.youtubeList.map((video) => video.videoID === updated.videoID ? updated : video) });
            this.editorError = "";
            this.showDraft();
        },

        seekVideo(ms) {
            this.moveVideo(ms - this.currentMediaTime());
        },

        moveVideo(ms) {
            if (!this.mediaSource || this.isListening) return;
            this.stopPreview();
            this.youtubeSource.moveBy(ms);
        },

        playEditorBar(index) {
            if (!this.canPlay() || !this.mediaSource) return;
            this.stopPreview();
            const bars = this.getBarMap();
            const candidates = bars.bars.filter((bar) => bar.index === index);
            const current = this.api.tickPosition;
            const bar = candidates.find((item) => item.end > current) ?? candidates[0];
            if (!bar) return;
            this.seek(bar.start);
            if (!this.playing) this.transport.start();
        },

        listenToMark(marks, mark) {
            if (!this.canPlay() || !this.mediaSource) return;
            const bars = this.getBarMap();
            const preview = markWindow(bars, marks, mark);
            if (!preview) return;
            // A delayed YouTube pause event would stop the new preview. When the
            // video is already playing, seek in place instead of pausing it.
            clearTimeout(this._previewTimer);
            this.isPreviewing = true;
            this.previewEndMs = preview.endMs;
            this.useMarks(preview.marks, preview.points, mark.ms);
            this.seek(preview.start);
            this.applyLevels();
            this.mediaSource.handler.seekTo(preview.ms);
            this.transport.start();
        },

        scoreTracks() {
            return this.api.score.tracks;
        },

        /** Where the video is, better than its own answer, which goes in steps. Null while it does not advance. */
        tapTime() {
            const reading = this.mediaSource?.read();
            return reading?.state === "playing" ? this.mediaClick?.position ?? reading.ms : null;
        },

        rollForTaps(from, rate) {
            if (!this.canPlay() || !this.mediaSource) return;
            this.playVideoAt(from?.ms ?? this.currentMediaTime(), from?.tick, rate, () => this.isTapping = true);
        },

        haltTaps() {
            this.isTapping = false;
            this.applyLevels();
            this.pause();
            // It may still be loading
            this.mediaSource?.handler.pause();
        },

        /** Marks that are not saved yet, with the click over the video. */
        audition(window, markMs, rate) {
            if (!this.canPlay() || !this.mediaSource) return;
            this.playVideoAt(window.ms, window.start, rate, () => {
                this.isPreviewing = true;
                this.previewEndMs = window.endMs;
                this.useMarks(window.marks, window.points, markMs);
            });
        },

        /** While it plays it is moved without a pause, whose late event would stop what starts now. */
        playVideoAt(ms, tick, rate, prepare) {
            clearTimeout(this._previewTimer);
            if (this.isPreviewing) {
                this.isPreviewing = false;
                this.previewEndMs = null;
                this.applySync(this.editableMedia);
                this.youtubeSource.followVideo(() => this.api.updateSyncPoints());
                this.refreshSync();
            }
            this.isTapping = false;
            if (this.videoRate !== rate) this.setVideoRate(rate);
            prepare();
            if (tick !== undefined) this.seek(tick);
            this.applyLevels();
            // Straight to the video: neither a count-in nor the cursor decide where it starts
            this.mediaSource.handler.seekTo(ms);
            this.mediaSource.handler.play();
        },

        async addClip(file) {
            checkClip(file);
            await decodeClip(file);
            const key = crypto.randomUUID();
            this.clips.set(key, { filename: file.name, blob: file });
            return key;
        },

        /** Texts marked as cues in this score, or in another file of it. */
        async findCues(file) {
            const own = this.mixer.save().tracks;
            const { cues, tracks } = await inspectScore(file ?? new File([await (await fetch(this.scoreURL)).blob()], this.tab.originalFilename));
            const indexes = new Map([...matchTracks(own, tracks)].map(([mine, theirs]) => [theirs.index, mine.index]));
            return cues.map((cue) => ({ ...cue, track: indexes.get(cue.track), isLost: cue.track !== undefined && !indexes.has(cue.track) }));
        },

        /** What is saved includes the last change. */
        async openExport() {
            this.isExporting = true;
        },

        // --- Strumming ---

        attacksOf(track, bar) {
            return readAttacks(this.api.score.tracks[track], bar);
        },

        fingeringAt(track, bar, tick) {
            return readFingering(this.api.score.tracks[track], bar, tick);
        },

        currentTick() {
            return this.api?.tickPosition ?? 0;
        },

        /** Ticks per millisecond, 0 when stopped. */
        currentRate() {
            return this.transport?.state === "playing" ? (this.getBarMap().tempoAt(this.api.tickPosition) * 960 * this.api.playbackSpeed) / 60000 : 0;
        },

        currentRange() {
            return this.api?.playbackRange ?? null;
        },

        cueTiming(cue) {
            // The editor plays at the speed of marking the video: a cue is told as it sounds at the written one
            return this.guide.timing(cue, (this.editing ? NORMAL_SPEED : clampSpeed(this.speed)) / 100);
        },

        previewCue(cue) {
            return this.guide.preview(cue);
        },

        prepareVoices() {
            this.guide?.prepare();
        },

        clipName(key) {
            return this.clips.get(key)?.filename ?? "";
        },

        createGuide() {
            return new CueGuide({
                tick: () => this.api?.tickPosition ?? 0,
                speed: () => this.api?.playbackSpeed ?? 1,
                isPlaying: () => this.transport?.state === "playing",
                clipOf: (key) => this.clips.get(key)?.blob,
                onShown: (cues) => this.shownCues = cues,
                onVoices: () => this.voiceChanges++,
            });
        },

        createListener() {
            return new Listener(this.instrument, this.guide, {
                track: () => this.api?.score?.tracks[this.selectedTrack],
                transpose: () => this.transpose,
                audible: () => {
                    if (this.mediaSource) return null;
                    if (this.currentAudio === "none" || this.isMasterMuted || !this.masterVolume) return [];
                    const mix = this.mixer.output(this.leadTracks);
                    return this.api.score.tracks.filter(({ index }) => mix[index]?.level);
                },
                pause: () => this.pause(),
                onResult: (place, comparison) => this.listenMarks?.show(this.selectedTrack, place, comparison),
                onClear: () => this.listenMarks?.clear(),
            });
        },

        /** Another track is another try. */
        listenToTrack() {
            this.listener?.restart();
            this.listenMarks?.clear();
        },

        async toggleListen() {
            await this.listener.toggle();
            // What is missing is in its panel
            if (this.instrument.problem || (this.instrument.status === "on" && !this.instrument.equipment)) this.setPanel("listen");
        },

        /** The bars, the selection or the source changed. */
        refreshGuide() {
            const map = this.getBarMap();
            if (!this.guide || !map.bars.length) {
                return;
            }
            this.guide.setScore({
                map,
                range: this.api.playbackRange,
                isLooping: this.isLooping && this.getCountInBars().lap === 0,
                media: this.mediaClick && { click: this.mediaClick, map: this.cueTimeline, marks: this.mediaMap, reason: this.syncReason },
            });
        },

        showCueMarks() {
            // In the Cues section the score shows flags that can be clicked instead
            this.cueMarks?.show(this.editing ? (this.section === "cues" ? [] : this.tab.cues) : this.setting.showCueMarks ? this.tab.cues : []);
        },

        /** Start again from where the cursor is: every cue can come again. */
        restart() {
            this.guide?.player.moved();
            this.transport.restart();
        },

        goToSection(index) {
            const bar = this.getBarMap().first(index);
            if (!bar) {
                return;
            }
            if (this.loopBars && (index < this.loopBars.from || index > this.loopBars.to)) {
                notify({ type: "warn", text: "That section is outside the selected bars. Clear the selection to go there." });
                return;
            }
            this.seek(bar.start);
        },

        /** Move the cursor by hand. */
        seek(tick) {
            this.openPlace = null;
            this.api.tickPosition = tick;
            this.transport.moved();
            this.updateCursorInfo(tick);
        },

        returnToStart() {
            this.openPlace = null;
            this.guide?.player.moved();
            if (this.api && this.ready) {
                this.transport.returnToStart();
                this.updateCursorInfo(this.api.tickPosition);
            }
        },

        resumeFollow() {
            this.followCursor?.resume();
        },

        setSpeed(speed) {
            this.speed = clampSpeed(speed);
        },

        stepTempo(delta) {
            this.setSpeed(stepBpm(this.cursor.bpm, clampSpeed(this.speed), delta));
        },

        setLatency(value) {
            this.audioLatency = setAudioLatency(value);
            this.applyLatency();
        },

        runShortcut(action) {
            const actions = {
                configureSpeed: () => this.setPanel("speed"),
                configureCountIn: () => this.setPanel("countIn"),
                configureMetronome: () => this.setPanel("metronome"),
                playPause: () => this.playPause(),
                returnToStart: () => this.returnToStart(),
                previousBar: () => this.moveToBar(-1),
                nextBar: () => this.moveToBar(1),
                playSelection: () => {
                    // Also act as the key S if not highlighted
                    if (!this.playFromHighlightedRange()) {
                        this.playFromFirstBarContainingNotes(-2);
                    }
                },
                playFirstNotes: () => this.playFromFirstBarContainingNotes(-2),
                toggleLoop: () => this.toggleLoop(),
                nextLoopNote: () => this.stepLoopNote("to", 1),
                previousLoopNote: () => this.stepLoopNote("to", -1),
                nextLoopStartNote: () => this.stepLoopNote("from", 1),
                previousLoopStartNote: () => this.stepLoopNote("from", -1),
                toggleCountIn: () => this.toggleCountIn(),
                toggleMetronome: () => this.toggleMetronome(),
                faster: () => this.stepTempo(1),
                slower: () => this.stepTempo(-1),
                follow: () => this.resumeFollow(),
                escape: () => {
                    if (this.chord) {
                        this.closeChord();
                        return;
                    }
                    if (this.$refs.strumGuide?.closeFingering()) {
                        return;
                    }
                    if (this.isCountingIn) {
                        this.pause();
                    } else {
                        this.closeAllList();
                    }
                },
            };
            actions[action]?.();
        },

        saveTileLayout(layout) {
            this.tileLayout = layout;
            saveLayout(layout);
        },

        /** What the tiles take, so that the score and the notices stay out of them */
        placeTiles({ corners, notices, center }) {
            this.dockHeight = Math.max(corners.left.height, corners.right.height);
            this.tileRoom = { ...notices, center };
        },

        /** A click must not take the focus: the next Space would press the button again. */
        keepFocus(e) {
            if (e.target.closest("button")) {
                e.preventDefault();
                if (isTextField(document.activeElement) || document.activeElement.matches(".toolbar button")) {
                    document.activeElement.blur();
                }
            }
        },

        /** Says why when the chosen recording cannot play. */
        canPlay() {
            if (!this.api || !this.ready) {
                return false;
            }
            if (this.isListening) {
                notify({ type: "warn", text: "Wait until it finishes listening to the video, or stop it." });
                return false;
            }
            // Without this the synthesizer would play in its place
            if (this._youtubeLoading && this.isVideo) {
                notify({ type: "warn", text: "The video is still loading." });
                return false;
            }
            if (this.mediaProblem?.isFatal) {
                notify({ type: "error", text: this.mediaProblem.text });
                return false;
            }
            return true;
        },

        playPause() {
            if (!this.playing && !this.canPlay()) {
                return;
            }
            this.transport.toggle();
        },

        play() {
            if (!this.canPlay()) {
                return;
            }
            this.transport.start();
        },

        pause() {
            if (!this.api || !this.ready) {
                return;
            }
            this.transport.pause();
        },

        /** Bars of the score in playback order. Read again when alphaTab rebuilds them. */
        getBarMap() {
            const cache = this.api?.tickCache;
            if (!cache) {
                return new BarMap([]);
            }
            if (this._barMapSource !== cache) {
                this._barMapSource = cache;
                this._barMap = readBarMap(this.api);
            }
            return this._barMap;
        },

        updateSounding(tick) {
            const bar = this.getBarMap().at(tick);
            const next = bar && this.api.score ? soundingTracks(this.api.score.tracks, bar.index, tick - bar.start) : [];
            if (String(next) !== String(this.sounding)) this.sounding = next;
        },

        updateCursorInfo(tick) {
            const map = this.getBarMap();
            const bar = map.at(tick);
            if (!bar) {
                return;
            }
            const next = { bar: bar.index, bpm: map.tempoAt(tick), numerator: bar.numerator, denominator: bar.denominator };
            if (Object.keys(next).some((key) => next[key] !== this.cursor[key])) {
                this.cursor = next;
            }
        },

        /** Bars to count in. A muted player has nothing to count for. */
        getCountInBars() {
            return this.currentAudio === "none" || this.isPreviewing ? { initial: 0, lap: 0 } : resolveCountInBars(this.countInSettings);
        },

        createTransport() {
            return new Transport(
                {
                    prepare: () => {
                        this.openPlace = null;
                        this.clearNotices();
                        this.keepAudioDeviceAwake();
                        if (this.tab.cues?.length) {
                            this.guide?.wake();
                        }
                        this.api.settings.player.scrollMode = this.editing ? ScrollMode.Off : this.scrollMode;
                        this.api.updateSettings();

                        const range = this.api.playbackRange;
                        const tick = this.api.tickPosition;
                        return range && (tick < range.startTick || tick >= range.endTick) ? range.startTick : tick;
                    },
                    play: (from) => {
                        this.seekAfterPause = null;
                        // Pausing for the count-in makes alphaTab move to the previous beat
                        if (from !== null && Math.abs(this.api.tickPosition - from) > 10) {
                            this.api.tickPosition = from;
                        }
                        this._mediaStart = this.mediaSource && from !== null ? { at: performance.now(), ms: this.mediaSource.target } : null;
                        this.api.play();
                        // After a count it already knows
                        if (from !== null && !this.guide?.player.isStarting) {
                            this.guide?.starting(from);
                        }
                    },
                    pause: () => this.api.pause(),
                    settle: (from, onSettled) => this.settleMedia(from, onSettled),
                    countIn: (bars, from, onFinished) => this.playCountIn(bars, from, onFinished),
                    cancelCountIn: () => {
                        countIn.cancel();
                        this.countInProgress = null;
                        this.countInNotice = "";
                    },
                    seekToStart: () => {
                        const start = this.api.playbackRange?.startTick ?? 0;
                        this.seekAfterPause = this.api.playerState === PlayerState.Playing ? start : null;
                        this.api.tickPosition = start;
                    },
                },
                () => this.getCountInBars(),
                (state) => {
                    this.isWaitingForMedia = state === "waiting";
                    this.isCountingIn = state === "waiting" || state === "counting";
                    this.playing = this.isCountingIn || state === "playing";
                    clickClock.keepAwake("music", this.playing);
                    if (state === "ready") {
                        this.guide?.player.moved();
                    } else if (state !== "playing") {
                        this.guide?.player.pause();
                    }
                },
            );
        },

        playCountIn(bars, from, onFinished) {
            const map = this.getBarMap();
            const bar = map.at(from);
            const isLoopStart = Math.abs(from - (this.api.playbackRange?.startTick ?? -Infinity)) <= 10;
            const into = bar && isLoopStart ? Math.max(0, from - bar.start) / (bar.end - bar.start) : 0;
            const plan = planCountIn(
                bars,
                { numerator: bar?.numerator ?? 4, denominator: bar?.denominator ?? 4, bpm: map.tempoAt(from), speed: clampSpeed(this.speed) / 100, into },
            );
            const show = (bar, beat) => {
                this.countInProgress = { bar, bars, beat, beatsPerBar: plan.beatsPerBar, durationMs: plan.durationMs };
            };
            show(1, plan.beats[0].beat);
            countIn.cancel();
            countIn.start(plan, {
                onScheduled: (musicAt) => this.guide?.startingAt(from, musicAt),
                onBeat: ({ bar, beat }) => show(bar, beat),
                onFinished: () => {
                    this.countInProgress = null;
                    this.countInNotice = "";
                    onFinished();
                },
            });
        },

        /**
         * alphaTab repeats without a gap. With a count-in between laps it has to
         * stop at the end instead, and the transport starts the next lap.
         */
        applyLooping() {
            if (this.api) {
                const linear = this.isLooping && this.currentAudio === "synth" && !!this.writtenRoute;
                if (linear !== this.linearMidi && this.api.score) {
                    const position = this.api.tickPosition;
                    const previous = this.getBarMap();
                    const bar = previous.at(position);
                    const range = this.currentLoopBars();
                    this.linearMidi = linear;
                    if (linear) loadLinearMidi(this.api);
                    else this.api.loadMidiForScore();
                    const next = this.getBarMap().first(bar?.index);
                    if (range) this.selectionController.setLoop(range);
                    if (next) this.api.tickPosition = next.start + position - bar.start;
                }
                this.api.isLooping = this.isLooping && this.getCountInBars().lap === 0;
                this.refreshGuide();
            }
        },

        /** Changes what is heard, not the score. Drum keys are sounds, not pitches. */
        applyTranspose() {
            const tracks = this.api.score.tracks.filter((track) => !track.staves.some((staff) => staff.isPercussion));
            this.api.changeTrackTranspositionPitch(tracks, this.transpose);
            this.listener?.refresh();
        },

        configureEngine() {
            this.engineRoutes = {};
            this.enginePrograms = {};
            // One switch: Rust covers every modelled instrument, SoundFont takes over on its own when Rust cannot.
            sendEngine(this.api, this.hybridAudio, [], this.guitarTones, this.guitarIRs, this.hybridAudio, this.strumBook);
        },
        changeTone(track, tone, impulse) {
            if (tone?.cabinet === 4 && this.guitarTones[track]?.cabinet !== 4 && !impulse) impulse = this.guitarIRs[track];
            if (tone) this.guitarTones[track] = tone;
            else delete this.guitarTones[track];
            if (impulse) this.guitarIRs[track] = markRaw(impulse);
            // Local audio stays in memory. Restore Auto when the file is unavailable.
            const preferences = Object.fromEntries(
                Object.entries(this.guitarTones).map(([id, value]) => [
                    id,
                    { ...value, cabinet: value.cabinet === 4 ? 0 : value.cabinet, manual: true },
                ]),
            );
            this.setConfig("guitarTones", preferences);
            this.api.player?.instance?.worker?.postMessage({ cmd: "mytabs.tone", track, tone: tone && JSON.parse(JSON.stringify(tone)), impulse });
        },
        chooseEngine(enabled) {
            this.hybridAudio = enabled;
            localStorage.setItem("mytabs:hybrid", enabled ? "1" : "0");
            this.configureEngine();
        },
        applyMix() {
            sendMix(this.api, this.mixer.output(this.leadTracks));
            this.sendMetronome();
            this.applyLevels();
        },

        /** The clicks of the synthesizer, again only when the bars, the style or the player change. */
        sendMetronome() {
            const bars = this.getBarMap();
            const worker = this.api?.player?.instance?.worker;
            const style = this.metronomeStyle;
            const key = `${style.subdivision}-${style.accent}`;
            if (!worker || !bars.bars.length || (this._sentClicks?.bars === bars && this._sentClicks.worker === worker && this._sentClicks.key === key)) {
                return;
            }
            this._sentClicks = { bars, worker, key };
            sendClicks(this.api, metronomeClicks(bars.bars, style));
        },

        setMetronomeStyle(style) {
            this.setting.metronome = readStyle(style);
            localStorage.setItem("userSetting", JSON.stringify(this.setting));
            this.sendMetronome();
            this.refreshSync();
        },

        /** Levels that do not belong to a track. A video keeps the volume of its own player. */
        applyLevels() {
            const master = this.isMasterMuted || this.currentAudio === "none" ? 0 : this.masterVolume / 100;
            const metronome = this.mixer.metronome / 100;
            this.api.masterVolume = master;
            this.api.metronomeVolume = this.enableMetronome ? metronome : 0;
            setCountInLevel(master * metronome);
            setGuideLevel(this.isTapping ? 0 : master * this.mixer.guideLevel);
            this.mediaClick?.setEnabled((this.enableMetronome && !this.isTapping) || this.isPreviewing);
            this.listener?.refresh();
        },

        // --- Recordings and videos ---

        /** What a recording does by itself, or when asked. */
        mediaEvents() {
            return {
                onCued: () => {
                    if (this.editing && this.isVideo) this.setVideoRate(this.videoRate);
                },
                // Synth output lacks updatePosition during source switches
                onTime: (ms) => {
                    if (this.isListening) return;
                    this.api?.player?.output?.updatePosition?.(ms);
                    if (this.isPreviewing && this.previewEndMs !== null && ms >= this.previewEndMs) this.stopPreview();
                },
                onPlaying: () => {
                    if (!this.api || this.isListening) {
                        return;
                    }
                    // Late answer to a start that was cancelled, or the video's own button
                    if (this.isCountingIn) {
                        this.mediaSource?.handler.pause();
                        return;
                    }
                    this.mediaProblem = null;
                    const startedInPlayer = !this.transport?.isActive;
                    this.transport?.mediaPlaying();
                    if (this.isVideo) {
                        this.youtubeSource.followVideo(() => {
                            this.api.play();
                            this.api.player.output.updatePosition(this.currentMediaTime());
                        });
                        if ((this.tab.cues?.length || this.instrument.status === "on") && startedInPlayer) this.guide?.starting(this.api.tickPosition);
                    } else this.api.play();
                    this.mediaClick?.starting();
                },
                onPaused: () => {
                    // Restarting with a count-in also pauses
                    if (!this.isCountingIn && !this.isListening) {
                        this.transport?.mediaPaused();
                        this.api?.pause();
                    }
                },
                onEnded: () => this.mediaEnded(),
                onRate: () => {
                    if (!this.isListening) this.checkMediaRate();
                },
                onProblem: (problem) => {
                    this.pause();
                    this.mediaProblem = problem;
                },
            };
        },

        /** The recording may end before the loop does. */
        mediaEnded() {
            if (!this.api || !this.transport || this.isListening) {
                return;
            }
            if (this.isLooping && this.getCountInBars().lap === 0) {
                this.api.tickPosition = this.api.playbackRange?.startTick ?? 0;
                this.mediaSource?.handler.play();
                return;
            }
            this.finished();
            if (!this.isLooping) {
                this.api.pause();
            }
        },

        /** The end of the selected bars, or of the score. The guide notices by itself the laps without a count. */
        finished() {
            if (this.isLooping && this.getCountInBars().lap > 0 && this.transport.state === "playing") {
                this.guide?.player.nextLap();
            }
            this.transport.finished(this.isLooping);
        },

        setVideoRate(rate) {
            this.videoRate = rate;
            const available = this.youtubeSource.availableRates();
            if (available.length) {
                this.videoRates = [...new Set([0.33, ...available])].sort((a, b) => a - b);
            }
            const closest = available.reduce((best, candidate) => Math.abs(candidate - rate) < Math.abs(best - rate) ? candidate : best, available[0] ?? rate);
            if (this.api.playbackSpeed !== closest) this.api.playbackSpeed = closest;
            else this.youtubeSource.handler.playbackRate = closest;
            this.actualVideoRate = this.youtubeSource.read().rate;
        },

        /** The speed that counts is the one the recording has, not the one that was asked for. */
        checkMediaRate() {
            clearTimeout(this._rateTimer);
            this._rateTimer = setTimeout(() => {
                const rate = this.mediaSource?.read()?.rate;
                if (!rate || !this.api) {
                    return;
                }
                if (this.editing && this.isVideo) {
                    this.actualVideoRate = rate;
                    if (this.api.playbackSpeed !== rate) this.api.playbackSpeed = rate;
                    return;
                }
                if (["speed", "bpm"].includes(document.activeElement?.id)) {
                    this.checkMediaRate();
                    return;
                }
                if (Math.abs(rate * 100 - clampSpeed(this.speed)) > 0.5) {
                    this.setSpeed(rate * 100);
                    notify({ type: "warn", title: "Speed", text: `The recording now plays at ${formatNumber(rate * 100)} %, the closest speed it offers.` });
                }
            }, RATE_SETTLE_MS);
        },

        followMedia(source) {
            this.mediaClick?.stop();
            this.mediaSource = source;
            this.mediaClick = new MediaClick(clickClock, () => source.read(), source.isExact, (state) => this.clickStateChanged(state));
            this.mediaClick.setRange(this.api.playbackRange);
            this.refreshSync();
            this.applyLevels();
            this.mediaClick.run();
            // Exposed for debugging, as the api
            window.mediaClick = this.mediaClick;
        },

        leaveMedia() {
            this.stopPreview();
            if (this.panel === "sync") this.panel = null;
            this.mediaClick?.stop();
            this.mediaClick = null;
            this.mediaMap = null;
            this.cueTimeline = null;
            this.mediaSource?.leave();
            this.mediaSource = null;
            this.mediaProblem = null;
            this._mediaStart = null;
            this.syncReason = "";
            this.changedBar = null;
            clearTimeout(this._rateTimer);
            this.clearNotices();
            this.refreshGuide();
        },

        /** Give the recording to alphaTab, with its marks. */
        async attachMedia(source, media, open) {
            // Bug? If change to EnabledExternalMedia, and this.api.updateSettings(), this sync point can not be applied correctly.
            // So it must change to EnabledSynthesizer first, then change to EnabledExternalMedia
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
            this.api.updateSettings();
            this.applySync(media);
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
            this.api.updateSettings();
            this.api.player.output.handler = source.handler;
            open();
            this.followMedia(source);
            this.pause();

            // Re-apply sync points after pause() completes (pause triggers playing watcher which calls updateSettings)
            await this.$nextTick();
            if (this.mediaSource === source) {
                this.applySync(media);
            }
        },

        applySync(media) {
            if (media.syncMethod === "advanced") {
                if (!serverMode && this.isVideo && !media.route) {
                    const { marks, problems } = resolveMarks(parseMarks(media.advancedSync).marks, routeOf(this.getBarMap()));
                    if (!marks.length) return this.simpleSync(media.simpleSync);
                    return this.advancedSync(formatMarks(problems.length ? marks.slice(0, 1) : marks));
                }
                this.advancedSync(media.advancedSync);
            } else {
                this.simpleSync(media.simpleSync);
            }
        },

        /** Decide whether the metronome can follow the recording. Again when the bars or the marks change. */
        refreshSync() {
            if (!this.mediaClick || !this.api?.score || this.isPreviewing) {
                return;
            }
            const bars = this.getBarMap();
            const route = routeOf(bars);
            const media = this.editableMedia;
            const where = "Set them in Audio, Sync marks.";
            let marks;
            this.changedBar = null;
            this.syncReason = "";
            if (!media) {
                marks = this.embeddedSync.map((point) => ({ bar: point.barIndex, pass: point.barOccurence, ms: point.millisecondOffset, position: point.barPosition }));
            } else if (media.syncMethod !== "advanced") {
                this.syncReason = `The metronome needs at least two sync marks with this recording. ${where}`;
            } else {
                marks = parseMarks(media.advancedSync).marks;
                if (media.route === undefined) {
                    this.syncReason = !serverMode && this.isVideo
                        ? "The metronome needs two or more marks in playback order."
                        : "Check the sync marks and confirm them to use the metronome, in Audio, Sync marks.";
                } else {
                    this.changedBar = firstChangedBar(media.route, route);
                    if (this.changedBar !== null) {
                        this.syncReason = `The score changed around bar ${this.changedBar + 1} after the marks were confirmed. Review them in Audio, Sync marks.`;
                    }
                }
            }

            const { points, problems } = resolveMarks(marks ?? [], route);
            if (!this.syncReason && points.length < MIN_MARKS) {
                this.syncReason = media ? `The metronome needs at least two sync marks. ${where}` : "This backing track has no sync points, so its beats are unknown.";
            } else if (!this.syncReason && problems.length > 0) {
                this.syncReason = `${problems[0]}. ${media ? where : ""}`;
            }
            this.mediaMap = this.syncReason ? null : markRaw(new MediaMap(points, bars, this.metronomeStyle));
            this.cueTimeline = this.isVideo ? videoCueTimeline(bars, this.mediaMap, points[0] ?? { tick: 0, ms: media.simpleSync ?? 0 }) : this.mediaMap;
            this.mediaClick.setMap(this.mediaMap);
            this.refreshGuide();
        },

        /** Before counting in, the recording has to be stopped at the right place. */
        settleMedia(from, onSettled) {
            const source = this.mediaSource;
            const deadline = performance.now() + SETTLE_TIMEOUT_MS;
            const check = () => {
                if (this.mediaSource !== source || this.transport?.state !== "waiting") {
                    return;
                }
                // Confirming the pause makes alphaTab move to the previous beat
                if (source && Math.abs(this.api.tickPosition - from) > 10) {
                    this.api.tickPosition = from;
                }
                if (!source || source.isSettled()) {
                    onSettled();
                } else if (performance.now() > deadline) {
                    this.pause();
                    this.mediaProblem = { text: "The recording does not respond. Press Play to try again.", isFatal: false };
                } else {
                    setTimeout(check, 30);
                }
            };
            check();
        },

        clickStateChanged(state) {
            if (state === "stable" || state === "uncovered") {
                this.checkMediaStart();
            }
            clearTimeout(this._noticeTimer);
            const notices = {
                waiting: "Waiting for the recording",
                realigning: "Click paused while it aligns with the recording again",
                lost: "Click paused: the recording does not advance steadily",
                uncovered: "No click here: this part is outside the sync marks",
            };
            if (notices[state] && this.enableMetronome) {
                this._noticeTimer = setTimeout(() => this.clickNotice = notices[state], NOTICE_DELAY_MS);
            } else if (!this._isLateNotice) {
                this.clickNotice = "";
            }
        },

        /** Compare where the recording is with where it should be since it was told to start. */
        checkMediaStart() {
            const start = this._mediaStart;
            const position = this.mediaClick?.position;
            this._mediaStart = null;
            if (!start || typeof position !== "number") {
                return;
            }
            const late = performance.now() - start.at - (position - start.ms) / (this.mediaSource.read()?.rate || 1);
            if (late > 100 && (this.enableMetronome || this.countInSettings.enabled)) {
                this.clickNotice = `The recording started ${(late / 1000).toFixed(1)} s late. Join in at the next beat.`;
                this._isLateNotice = true;
                clearTimeout(this._lateTimer);
                this._lateTimer = setTimeout(() => this.clearNotices(), 5000);
            }
        },

        clearNotices() {
            clearTimeout(this._noticeTimer);
            clearTimeout(this._lateTimer);
            this._isLateNotice = false;
            this.clickNotice = "";
        },

        // --- Listening to a recording ---

        /** To be heard by parts. A video plays them, and a file does not need to. */
        async openEar(sampleRate) {
            if (!this.isVideo) return hearFile(this.$refs.audioPlayer.src, sampleRate);
            const { handler } = this.youtubeSource;
            return await TabListener.open({
                duration: () => handler.backingTrackDuration / 1000,
                read: () => this.youtubeSource.read(),
                playFrom: (ms) => this.videoLock?.playFrom(ms),
                pause: () => this.videoLock?.pause(),
            }, sampleRate);
        },

        videoDuration() {
            return this.isVideo ? this.youtubeSource.handler.backingTrackDuration / 1000 : 0;
        },

        /** Meanwhile the only sound is the one of the video, and only the listening moves it. */
        setListening(isListening) {
            if (isListening) {
                // Its clicks would be heard too
                this.listener?.cancelMeasure();
                this.stopPreview();
                this.pause();
                this.mediaClick?.setEnabled(false);
                if (this.isVideo) {
                    this.isListening = true;
                    this.videoLock = this.youtubeSource.lock();
                }
                return;
            }
            this.videoLock?.pause();
            this.videoLock = null;
            this.youtubeSource?.unlock();
            // The last pause takes a moment to arrive
            setTimeout(() => {
                if (this.videoLock) return;
                this.isListening = false;
                if (!this.api || !this.isVideo) return;
                this.applyLevels();
                if (this.editing) this.setVideoRate(this.videoRate);
                else this.youtubeSource.handler.playbackRate = clampSpeed(this.speed) / 100;
            }, 500);
        },

        /** The parts that can be measured, over the tab */
        showParts({ parts, focus }) {
            this.barMarks?.show(parts, focus);
        },

        foundMarks(marks) {
            if (this.editing) {
                this.draftMarks(marks);
                this.$refs.syncEditor?.show(marks);
            } else this.$refs.syncEditor?.replace(marks);
        },

        setExpression(expression) {
            if (this.editing) this.editor.change({ expression });
            else {
                this.savePractice({ expression });
                this.isPitchVisible = true;
            }
        },

        forgetExpression(expression) {
            if (this.editing) this.editor.change({ expression });
            else this.savePractice({ expression });
        },

        notesOf(track, bar) {
            return readNotes(this.api.score.tracks[track], bar);
        },

        currentMediaTime() {
            return this.mediaSource?.read()?.ms ?? 0;
        },

        openSyncEditor() {
            this.setPanel("sync");
        },

        closeSyncEditor() {
            this.stopPreview();
            if (this.panel === "sync") this.panel = null;
        },

        /** Marks being edited, applied at once to the cursor and the click. */
        useMarks(marks, points, previewMark = null) {
            const bars = this.getBarMap();
            this.api.score.applyFlatSyncPoints(marks.map(({ bar, pass, ms, position }) => ({ barIndex: bar, barOccurence: pass, barPosition: position, millisecondOffset: ms })));
            if (this.editing) this.youtubeSource.followVideo(() => this.api.updateSyncPoints());
            else this.api.updateSyncPoints();
            const previewMap = new MediaMap(points ?? resolveMarks(marks, routeOf(bars)).points, bars);
            this.mediaClick?.setMap(previewMap, previewMark);
            this.cueTimeline = previewMap;
            this.refreshGuide();
            this.guide?.player.moved();
        },

        /**
         * Listen to some marks before confirming them.
         * @param part 0 for the start, 0.5 for the middle, 1 for the end
         */
        previewMarks(marks, part) {
            if (!this.canPlay()) {
                return;
            }
            this.stopPreview();
            this.pause();
            if (!this.editing) this.selectionController.clearLoop();
            this.isPreviewing = true;
            this.useMarks(marks);
            const bars = this.getBarMap();
            const { points } = resolveMarks(marks, routeOf(bars));
            const last = bars.positionAt(points.at(-1).tick - 1);
            const first = bars.positionAt(points[0].tick);
            const from = part === 1 ? Math.max(first, last - 1) : first + Math.floor((last - first) * part);
            this.seek(Math.max(bars.bars[from].start, points[0].tick));
            this.transport.moved();
            this.applyLevels();
            this.transport.start();
            this._previewTimer = setTimeout(() => this.stopPreview(), PREVIEW_MS);
        },

        stopPreview() {
            clearTimeout(this._previewTimer);
            if (!this.isPreviewing) {
                return;
            }
            this.pause();
            this.isPreviewing = false;
            this.previewEndMs = null;
            this.applyLevels();
            // Back to the saved ones
            if (this.editableMedia && this.api?.score) {
                this.applySync(this.editableMedia);
                if (this.editing) this.youtubeSource.followVideo(() => this.api.updateSyncPoints());
                else this.api.updateSyncPoints();
                this.refreshSync();
            }
        },

        async confirmMarks(marks) {
            this.stopPreview();
            const media = this.editableMedia;
            const before = { ...media };
            Object.assign(media, { syncMethod: "advanced", advancedSync: formatMarks(marks), route: formatRoute(routeOf(this.getBarMap())) });
            const isSaved = await (this.isVideo ? this.saveYoutube() : this.saveAudio());
            if (!isSaved) {
                Object.assign(media, before);
                return;
            }
            // The source may have changed while saving
            if (media === this.editableMedia) {
                this.applySync(media);
                this.api.updateSyncPoints();
                this.refreshSync();
                if (this.panel === "sync") this.panel = null;
            }
            notify({ type: "success", text: "Sync marks confirmed. The metronome can follow this recording." });
        },

        changeMix() {
            this.applyMix();
            this.setConfig("mix", this.mixer.save());
        },

        toggleLowerOthers() {
            this.lowerOthers = !this.lowerOthers;
            setLowerOthers(this.lowerOthers);
            this.applyMix();
        },

        exportMix() {
            saveFile(new Blob([exportMix(this.mixer.save())], { type: "application/json" }), `${this.tab.title}.mezcla.json`);
        },

        async importMix(input) {
            const file = input.files[0];
            input.value = "";
            if (!file) {
                return;
            }
            try {
                const mix = importMix(await file.text(), this.mixer.save());
                this.mixer = new Mixer(mix.tracks, mix);
                this.changeMix();
                notify({ type: "success", text: "Mix imported" });
            } catch (error) {
                notify({ type: "error", text: error.message });
            }
        },

        setMaster(value) {
            this.masterVolume = setMasterVolume(value);
            this.applyLevels();
        },

        toggleMasterMute() {
            this.isMasterMuted = !this.isMasterMuted;
            this.applyLevels();
        },

        applyLatency() {
            this.undoCursorDelay?.();
            this.undoCursorDelay = delayCursor(this.api, () => this.transport?.state === "playing", this.audioLatency);
        },

        /**
         * Play from the beginning of highlighted range
         * Do nothing if no bar is highlighted
         */
        playFromHighlightedRange() {
            if (!this.canPlay()) {
                return false;
            }

            const playbackRange = this.api.playbackRange;
            if (!playbackRange) {
                return false;
            }

            this.api.tickPosition = playbackRange.startTick;
            this.restart();
            return true;
        },

        /**
         * A stable identifier for a beat, used to tell a plain click on a beat
         * from a drag-selection. Different model instances can represent the
         * same logical beat (e.g. multiple voices), so compare bar + beat + tick.
         * @param beat The beat from a beatMouseDown/beatMouseUp event
         * @returns {string | null}
         */
        getBeatKey(beat) {
            const modelBeat = beat ? beat.beat ?? beat : null;
            const bar = modelBeat && modelBeat.voice ? modelBeat.voice.bar : null;
            if (!bar) {
                return null;
            }
            return `${bar.index}:${modelBeat.index}:${modelBeat.absolutePlaybackStart}`;
        },

        /**
         * Keep the audio endpoint awake with a silent WebAudio graph.
         * Firefox drops the device while external audio is paused (~0.5-1s to wake).
         */
        /** It needs a gesture and some time, so it does not wait for Play. */
        wakeClock() {
            (this.guide?.wake() ?? clickClock.ready()).catch(console.warn);
        },

        keepAudioDeviceAwake() {
            if (!isFirefox()) {
                return;
            }

            try {
                if (!this.keepAwakeContext) {
                    // eslint-disable-next-line no-undef
                    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
                    if (!AudioContextClass) {
                        return;
                    }

                    const context = new AudioContextClass();
                    const oscillator = context.createOscillator();
                    const gain = context.createGain();
                    gain.gain.value = 0.00001;
                    oscillator.connect(gain);
                    gain.connect(context.destination);
                    oscillator.start();
                    this.keepAwakeContext = context;
                }

                this.keepAwakeContext.resume?.();
            } catch (e) {
                console.error("Failed to keep the audio device awake", e);
            }
        },

        closeKeepAwakeContext() {
            try {
                this.keepAwakeContext?.close();
            } catch {
                // Already closed
            }
            this.keepAwakeContext = null;
        },

        /**
         * Restore the playback range that was saved before switching audio source.
         */
        restorePlaybackRange() {
            if (!this.savedPlaybackRange || !this.api) {
                return;
            }
            const range = this.savedPlaybackRange;
            this.api.playbackRange = range;

            clearTimeout(this.playbackRangeRestoreTimer);
            this.playbackRangeRestoreTimer = setTimeout(() => {
                this.savedPlaybackRange = null;
                this.playbackRangeRestoreTimer = undefined;
            }, 1500);
        },

        /** Where the cursor was the last time. A loop keeps it inside. Null once it does not matter. */
        openTick() {
            const tick = this.openPlace && this.getBarMap().tickOf(this.openPlace);
            const range = this.api.playbackRange;
            return tick !== null && range && (tick < range.startTick || tick >= range.endTick) ? range.startTick : tick;
        },

        /** Take the cursor and the page to where they were the last time. */
        goToOpenPlace() {
            const tick = this.api?.score ? this.openTick() : null;
            if (tick === null) return;
            this.api.tickPosition = tick;
            this.updateCursorInfo(tick);
            // By the place of its bar, because the cursor takes a while to get there
            const show = () => {
                const bounds = this.openPlace && this.api?.boundsLookup?.findMasterBarByIndex(this.openPlace.bar)?.visualBounds;
                if (!bounds) return;
                const { top } = this.$refs.bassTabContainer.getBoundingClientRect();
                window.scrollBy({ top: top + bounds.y + bounds.h / 2 - window.innerHeight / 2, behavior: "instant" });
            };
            if (this.api.boundsLookup?.isFinished) show();
            else {
                const stop = this.api.postRenderFinished.on(() => {
                    stop();
                    show();
                });
            }
        },

        /**
         * If a playback range is highlighted, move the cursor to its start,
         * or to where it was if the song has just been opened.
         * Switching audio sources re-creates the player / external element at
         * position 0, which drags the cursor back to the first bar.
         */
        seekToHighlightedRangeStart() {
            const range = this.api?.playbackRange;
            const tick = (this.api?.score && this.openTick()) ?? range?.startTick;
            if (tick !== undefined) {
                this.api.tickPosition = tick;
            }
        },

        /**
         * Play from the first bar containing notes in the current track
         * If offset is provided, play from the first bar containing notes after the offset bar
         */
        playFromFirstBarContainingNotes(offset = 0) {
            if (!this.canPlay()) {
                return;
            }

            // Find the first bar containing notes in the current track
            const track = this.api.score.tracks[this.selectedTrack];

            let targetBar = null;

            // Check the first staff only
            for (let i = 0; i < track.staves[0].bars.length; i++) {
                const bar = track.staves[0].bars[i];

                // See if bar contains any notes by scanning voices -> beats -> notes
                let hasNotes = false;
                if (bar && bar.voices) {
                    for (const voice of bar.voices) {
                        if (!voice || !voice.beats) continue;
                        for (const beat of voice.beats) {
                            if (beat && beat.notes && beat.notes.length > 0) {
                                hasNotes = true;
                                break;
                            }
                        }
                        if (hasNotes) break;
                    }
                }

                // Apply offset
                if (hasNotes) {
                    const bars = track.staves[0].bars;
                    // clamp target index between 0 and last bar index
                    const targetIndex = Math.max(0, Math.min(i + offset, bars.length - 1));
                    targetBar = bars[targetIndex];
                    break;
                }
            }

            if (targetBar) {
                const start = this.getBarMap().first(targetBar.index)?.start;
                if (start !== undefined) {
                    this.api.tickPosition = start;
                }
            }

            this.restart();
        },

        getFileURL(tempToken) {
            if (!serverMode) return this.scoreURL;
            return baseURL + `/api/tab/${this.tabID}/file?tempToken=${tempToken}`;
        },

        async getTempToken() {
            const fileURL = baseURL + `/api/tab/${this.tabID}/temp-token`;

            // fetch the file as array buffer
            const response = await fetch(fileURL, {
                credentials: "include",
            });

            if (!response.ok) {
                throw new Error("Failed to get get temp token");
            }
            return (await response.json()).token;
        },

        /**
         * @param tempToken
         * @param trackID
         * @returns {Promise<number>} The actual trackID used
         */
        initContainer(tempToken, trackID) {
            return new Promise((resolve, reject) => {
                if (this.api) {
                    this.destroyContainer();
                }

                if (!(this.$refs.bassTabContainer instanceof HTMLElement)) {
                    reject(new Error("Container element not found"));
                }

                this.api = new alphaTab.AlphaTabApi(this.$refs.bassTabContainer, {
                    notation: {
                        // Hide tab rhythm when the score staff is visible (Tab + Score)
                        rhythmMode: alphaTab.TabRhythmMode.Automatic,
                        elements: {
                            scoreTitle: false,
                            scoreSubTitle: false,
                            scoreArtist: false,
                            scoreAlbum: false,
                            scoreWords: false,
                            scoreMusic: false,
                            scoreWordsAndMusic: false,
                            scoreCopyright: false,
                        },
                    },
                    core: {
                        file: this.getFileURL(tempToken),
                        //tracks: [trackID],
                        fontDirectory: "/font/",
                        engine: "html5",
                    },
                    player: {
                        enablePlayer: true,

                        // Always enable, so we can navigate to any position
                        enableCursor: true,
                        enableAnimatedBeatCursor: true,
                        enableUserInteraction: !this.editing,
                        soundFont: "/soundfont/sonivox.sf2",
                        // Avoid initial scroll jump in scroll mode, which make it unable to see the title
                        scrollMode: ScrollMode.Off,
                        // Under the compressed header
                        scrollOffsetY: -70,
                        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
                    },
                    display: {
                        staveProfile: this.getStaveProfile(),
                        resources: { tablatureFont: '700 15px "Archivo Variable", Arial' },
                        layoutMode: this.getLayoutMode(),
                        // 0 means as many as fit
                        barsPerRow: this.setting.barsPerRow || -1,
                        scale: this.setting.scale,
                        // Room between the notes, and between the lines of text over them
                        stretchForce: 1.5,
                        effectBandPaddingBottom: 4,
                        // Between one line of bars and the next
                        systemPaddingTop: 14,
                        systemPaddingBottom: 10,
                    },
                });

                // Exposing api to window for debugging
                window.api = this.api;

                this.applyFonts();
                this.applyPaper();
                setupBeatCursor(this.api);
                setupStringNames(alphaTab.Environment, alphaTab.model.Font.withFamilyList(['"Archivo Variable"', "Arial"], 13, alphaTab.model.FontStyle.Plain, alphaTab.model.FontWeight.Bold));
                separateTexts(alphaTab);
                raiseEffects(alphaTab);
                setupChordMarks(this.$refs.bassTabContainer, this.api, alphaTab.NotationElement.EffectChordNames, {
                    press: this.toggleChord,
                    enter: (chord) => this.isOpenChord(chord) || this.showChord(chord),
                    leave: this.leaveChord,
                });
                setupLyrics(alphaTab.Environment, alphaTab.NotationElement.EffectLyrics);
                // What is drawn again leaves the open fingering without its place
                this.api.renderStarted.on(() => this.chord = null);

                // Custom selection handles + "click keeps the selection" behavior
                if (!this.editing) {
                    this.selectionController = setupSelection(this.$refs.bassTabContainer, this.api, () => this.getBarMap(), {
                        onCreated: () => this.isLooping = true,
                        onCleared: () => this.isLooping = false,
                    });
                }

                this.transport = this.createTransport();
                if (!serverMode) {
                    this.guide = this.createGuide();
                    this.guide.setCues(this.tab.cues);
                    this.cueMarks = setupCueMarks(this.$refs.bassTabContainer, this.api);
                    this.showCueMarks();
                    if (!this.editing) {
                        this.listenMarks = setupListenMarks(this.$refs.bassTabContainer, this.api, () => this.instrument.margins);
                        this.listener = this.createListener();
                    }
                }
                this.barMarks = setupBarMarks(this.$refs.bassTabContainer, this.api);
                this.applyLatency();
                this.isFollowing = true;
                this.followCursor = setupFollowCursor(this.api, () => this.playing, (isFollowing) => {
                    this.isFollowing = isFollowing;
                });

                this.api.playerPositionChanged.on((e) => {
                    this.updateCursorInfo(e.currentTick);
                    if (this.panel === "track") this.updateSounding(e.currentTick);
                });

                // When the pause is confirmed, alphaTab goes back to the last beat
                this.api.playerStateChanged.on((e) => {
                    if (e.state === PlayerState.Paused && this.seekAfterPause !== null) {
                        this.api.tickPosition = this.seekAfterPause;
                        this.seekAfterPause = null;
                    }
                });

                this.api.playbackRangeChanged.on(() => {
                    // It may come after leaving the page
                    if (!this.api) {
                        return;
                    }
                    this.playbackRange = this.api.playbackRange;
                    this._lastLoop = this.currentLoopBars() ?? this._lastLoop;
                    this.mediaClick?.setRange(this.api.playbackRange);
                    this.refreshGuide();
                    if (!serverMode && this.ready && !this.savedPlaybackRange && !this.pendingRange) {
                        this.setConfig("range", this.currentLoopBars());
                    }
                });

                // Restore the saved playback range once the new player is ready.
                // A source switch also resets the cursor to the first bar, so
                // put it back at the highlighted range start as well. Only do
                // this right after a source switch (while the range is saved),
                // and on a later tick once the re-initialized player settles.
                // The string models play palm mutes, harmonics and hammer-ons as they are written
                this.api.midiLoad.on(() => {
                    sendArticulations(this.api);
                    const tones = {};
                    for (const [id, saved] of Object.entries(this.getConfig("guitarTones", {}) ?? {})) {
                        const tone = readSavedTone(saved);
                        if (tone) tones[id] = tone;
                    }
                    for (const id of Object.keys(this.guitarIRs)) {
                        if (this.guitarTones[id]?.cabinet === 4) tones[id] = this.guitarTones[id];
                    }
                    this.guitarTones = tones;
                    this.stringTracks = (this.api.score?.tracks ?? []).filter((t) =>
                        t.playbackInfo.program >= 24 && t.playbackInfo.program <= 37 && t.staves.some((staff) => !staff.isPercussion && staff.tuning.length)
                    ).map((t) => t.index);
                    if (this.hybridAudio) this.configureEngine();
                });
                this.api.soundFontLoaded.on(() => this.fontStatus = "Sonivox loaded");
                // A download started for the synthesizer may end once a recording has taken its place.
                // The recording does not need it, and loading it there pauses the recording.
                const player = this.api.player;
                const loadSoundFont = player.loadSoundFont;
                player.loadSoundFont = (data, append) => {
                    if (!this.mediaSource) {
                        loadSoundFont.call(player, data, append);
                    }
                };
                this.api.player?.instance?.worker?.addEventListener("message", ({ data }) => {
                    if (data.cmd === "mytabs.presets") this.presets = data.presets;
                    if (data.cmd === "mytabs.route" && this.hybridAudio) {
                        if (data.track === -1) {
                            this.engineRoutes = {};
                            this.enginePrograms = {};
                        }
                        if (data.route === "Rust" && Number.isInteger(data.program)) this.enginePrograms[data.track] = data.program;
                        else delete this.enginePrograms[data.track];
                        this.engineRoutes[data.track] = data.route;
                    }
                });
                this.api.player?.soundFontLoadFailed.on(() => {
                    this.fontStatus = "SoundFont unavailable";
                    notify({ type: "error", text: "Cannot load Sonivox. Choose another audio source." });
                });
                this.api.playerReady.on(() => {
                    // It may come after leaving the page
                    if (!this.api) {
                        return;
                    }
                    const map = this.getBarMap();
                    if (!this.linearMidi) {
                        this.writtenRoute = map.bars.some((bar, i) => bar.index !== i) ? map.bars.map((bar) => bar.index + 1).join(" → ") : "";
                    }
                    this.barCount = map.barCount;
                    this.updateSections(map);
                    this.refreshSync();
                    this.refreshGuide();
                    this.updateCursorInfo(this.api.tickPosition);

                    // A new player starts with its own levels. alphaTab sets them
                    // right after this event, so ours go later.
                    setTimeout(() => {
                        if (this.api?.score) {
                            this.applyMix();
                            this.applyTranspose();
                        }
                    }, 0);

                    if (this.pendingRange && this.pendingRange.to < map.barCount) {
                        const range = this.pendingRange;
                        this.pendingRange = null;
                        this.selectionController.setLoop(range);
                    }
                    this.pendingRange = null;
                    this.restorePlaybackRange();
                    if (this.savedPlaybackRange) {
                        setTimeout(() => this.seekToHighlightedRangeStart(), 0);
                    }
                    if (this.openPlace) setTimeout(() => this.goToOpenPlace(), 0);
                });

                // Clicking on the score seeks. When already playing with count-in
                // enabled, restart from the clicked beat with a count-in. A double
                // click starts playing there.
                this.api.beatMouseDown.on((beat) => {
                    this.openPlace = null;
                    this.seekDownBeat = this.getBeatKey(beat);
                });
                this.api.beatMouseUp.on((beat) => {
                    const downKey = this.seekDownBeat;
                    this.seekDownBeat = null;

                    // Only a plain click (same beat down/up), not a drag-selection
                    if (!downKey || downKey !== this.getBeatKey(beat)) {
                        return;
                    }

                    // When a range is selected, only clicks inside it count
                    if (this.selectionController && !this.selectionController.isWithinSelection(beat)) {
                        return;
                    }

                    const now = performance.now();
                    const isDoubleClick = this.lastClick?.key === downKey && now - this.lastClick.time < DOUBLE_CLICK_MS;
                    this.lastClick = { key: downKey, time: now };

                    this.transport.moved();
                    if (this.playing || (isDoubleClick && this.canPlay())) {
                        this.restart();
                    }
                });

                // iOS 16.4+: Enable audio playback even when silent switch is ON
                if ("audioSession" in navigator) {
                    try {
                        navigator.audioSession.type = "playback";
                    } catch (error) {
                        console.error("Failed to set navigator.audioSession.type to 'playback':", error);
                    }
                }

                // Score Loaded
                this.api.scoreLoaded.on(async (score) => {
                    if (this._writerReload) {
                        this._writerReload = false;
                        this.writerLoaded(score);
                        return;
                    }
                    console.log("Score loaded");
                    readTextChords(score, alphaTab.model.Chord);
                    this.scoreWarnings = [...routeProblems(score), ...scoreWarnings(score)];

                    this.applyColors(score);
                    this.embeddedSync = score.exportFlatSyncPoints();

                    // Track
                    // -1: never picked; auto-select the preferred instrument track
                    if (trackID === -1) {
                        trackID = findPreferredTrack(score.tracks, this.setting.preferredInstrument)?.index ?? 0;
                    }
                    if (trackID < 0 || trackID >= score.tracks.length) {
                        trackID = 0;
                    }

                    this.selectedTrack = trackID;
                    this.linearMidi = false;
                    this.writtenRoute = "";

                    this.overrideHiddenStaves(score);
                    this.applyStaveProfile();

                    const shown = this.getConfig("shownTracks", null)?.filter((id) => id !== trackID && id < score.tracks.length);
                    this.shownTracks = !this.editing && shown ? [trackID, ...shown] : null;
                    this.applyStaveProfile();

                    this.renderShownTracks();

                    // Always show tempo automation on the master bar
                    if (api.score.masterBars.length > 0 && api.score.masterBars[0].tempoAutomations.length > 0) {
                        api.score.masterBars[0].tempoAutomations[0].isVisible = true;
                    }

                    // Get key signature
                    const firstBar = this.api.score.tracks[trackID].staves[0].bars[0];
                    this.keySignature = getKeySignature(firstBar);

                    // Set Audio source
                    this.currentAudio = this.getConfig("audio", "synth");
                    if (this.editing) {
                        const videoID = this.$route.query.video ?? this.currentAudio.slice(8);
                        const video = this.youtubeList.find((item) => item.videoID === videoID) ?? this.youtubeList[0];
                        this.currentAudio = this.section === "youtube" && video ? "youtube-" + video.videoID : "synth";
                    }

                    this.mixer = new Mixer(
                        score.tracks.map((track) => ({
                            index: track.index,
                            name: (track.name ?? "").trim(),
                            program: track.playbackInfo.program,
                            isPercussion: track.staves.some((staff) => staff.isPercussion),
                            tuning: [...track.staves[0].tuning],
                        })),
                        this.getConfig("mix"),
                    );
                    this.applyMix();

                    // Metronome
                    this.enableMetronome = this.getConfig("enableMetronome", false);

                    // Count in
                    this.countInSettings = readCountIn(this.getConfig("enableCountIn", false), this.getConfig("countIn", {}));
                    this.transpose = this.getConfig("transpose", 0);

                    // Looping
                    this.isLooping = !this.editing && this.getConfig("isLooping", false);

                    // Speed
                    this.setSpeed(this.editing ? this.videoRate * 100 : this.getConfig("speed", NORMAL_SPEED));

                    this.scrollMode = this.getScrollMode();

                    this.tracks = [];

                    // List all tracks
                    score.tracks.forEach((track) => {
                        let name = (track.name ?? "").trim();
                        if (!name) {
                            name = (track.shortName ?? "").trim();
                        }
                        if (!name) {
                            name = instrument(track);
                        }
                        this.tracks.push({
                            drums: track.staves.some((s) => s.isPercussion),
                            instrument: instrument(track),
                            id: track.index,
                            name,
                            program: track.playbackInfo.program,
                        });
                    });

                    this.selectedTrack = trackID;

                    this.enableBackingTrack = this.hasBackingTrack();
                    this.shareTuning();

                    this.ready = true;
                    resolve(trackID);
                });

                this.api.playerFinished.on(() => {
                    this.finished();
                });
            });
        },

        destroyContainer() {
            // Not through the transport: the player is going away
            countIn.cancel();
            this.leaveMedia();
            this.listener?.dispose();
            this.listener = null;
            this.listenMarks = null;
            this.guide?.dispose();
            this.guide = null;
            this.cueMarks = null;
            this.barMarks = null;
            this.shownCues = [];
            this.transport = null;
            this.undoCursorDelay?.();
            this.undoCursorDelay = null;
            this.followCursor?.dispose();
            this.followCursor = null;

            this.api?.destroy();
            this.api = undefined;

            // Remove custom selection handles + restore alphaTab's default method
            this.selectionController?.clear();
            this.selectionController = null;
            this._lastLoop = null;
            this.chord = null;

            // Reset states
            this.ready = false;
            this.playing = false;
            this.currentAudio = "synth";
            this.enableMetronome = false;
            this.isLooping = false;
            this.setSpeed(NORMAL_SPEED);
            this.scrollMode = ScrollMode.Continuous;
            this.youtube = {};
            this.simpleSyncSecond = -1;
            this.playbackRange = null;
            this.savedPlaybackRange = null;
            clearTimeout(this.playbackRangeRestoreTimer);
            this.playbackRangeRestoreTimer = undefined;
            this.isCountingIn = false;
            this.isWaitingForMedia = false;
            this.countInProgress = null;
            this.countInNotice = "";
            this.seekDownBeat = null;
            this.lastClick = null;
            this.seekAfterPause = null;
        },

        simpleSync(offset) {
            // Apply sync points
            const syncPoints = [
                { "barIndex": 0, "barOccurence": 0, "barPosition": 0, "millisecondOffset": offset },
            ];
            this.api.score.applyFlatSyncPoints(syncPoints);
        },

        advancedSync(syncPointsText) {
            const syncPoints = convertAlphaTexSyncPoint(syncPointsText);
            this.api.score.applyFlatSyncPoints(syncPoints);
            console.log("Applying advanced sync points:", syncPoints);
        },

        getLayoutMode() {
            return this.setting.scoreStyle === "horizontal-tab" ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
        },

        /** A horizontal tab only makes sense if it moves by itself. */
        getScrollMode() {
            return this.setting.scoreStyle === "horizontal-tab" ? ScrollMode.Smooth : this.setting.scrollMode;
        },

        /** Colors of the lines and the symbols, and what is written over them. */
        /** The score is written with the letters of the application. */
        applyFonts() {
            const { NotationElement } = alphaTab;
            const { Font, FontStyle, FontWeight } = alphaTab.model;
            const { resources } = this.api.settings.display;
            const family = '"Archivo Variable", Arial, sans-serif';
            for (const [element, font] of resources.elementFonts) {
                resources.elementFonts.set(element, new Font(family, font.size, FontStyle.Plain, font.weight));
            }
            for (const [element, size] of [[NotationElement.EffectMarker, 16], [NotationElement.EffectChordNames, 16]]) {
                resources.elementFonts.set(element, new Font(family, size, FontStyle.Plain, FontWeight.Bold));
            }
            resources.elementFonts.set(NotationElement.EffectLyrics, new Font(family, 14, FontStyle.Plain, FontWeight.Regular));
        },

        applyPaper() {
            const isDark = this.setting.scoreColor === "dark";
            const [lines, glyphs, texts, numbers] = isDark ? ["#777773", "#ececea", "#c9c9c4", "#a5a5a0"] : ["#a5a5a5", "#141414", "#141414", "#5c5c58"];
            const { resources } = this.api.settings.display;
            const colors = { staffLineColor: lines, barSeparatorColor: lines, mainGlyphColor: glyphs, secondaryGlyphColor: glyphs, scoreInfoColor: texts, barNumberColor: numbers };
            for (const [name, color] of Object.entries(colors)) {
                resources[name] = alphaTab.model.Color.fromJson(color);
            }
            this.api.settings.notation.elements.set(alphaTab.NotationElement.EffectLyrics, this.setting.showLyrics !== false);
        },

        // Style the score with custom colors
        applyColors(score) {
            let stringColors = {
                1: alphaTab.model.Color.fromJson("#bf3732"),
                2: alphaTab.model.Color.fromJson("#fff800"),
                3: alphaTab.model.Color.fromJson("#0080ff"),
                4: alphaTab.model.Color.fromJson("#e07b39"),
                5: alphaTab.model.Color.fromJson("#2A8E08"),
                6: alphaTab.model.Color.fromJson("#A349A4"),
            };

            if (this.setting.scoreColor === "light") {
                stringColors[2] = alphaTab.model.Color.fromJson("#b5a33a");
            }

            // traverse hierarchy and apply colors as desired
            for (const track of score.tracks) {
                for (const staff of track.staves) {
                    // Coloring 5string bass line for louis-bass-v
                    if (this.setting.noteColor === "louis-bass-v" && staff.stringTuning.tunings.length === 5) {
                        stringColors = {
                            1: alphaTab.model.Color.fromJson("#b1da68"),
                            2: alphaTab.model.Color.fromJson("#bf3732"),
                            3: alphaTab.model.Color.fromJson("#fff800"),
                            4: alphaTab.model.Color.fromJson("#0080ff"),
                            5: alphaTab.model.Color.fromJson("#e07b39"),
                        };
                    }

                    for (const bar of staff.bars) {
                        for (const voice of bar.voices) {
                            for (const beat of voice.beats) {
                                for (const note of beat.notes) {
                                    if (this.setting.noteColor === "none") {
                                        note.style = undefined;
                                        continue;
                                    }
                                    note.style = new alphaTab.model.NoteStyle();
                                    note.style.colors.set(alphaTab.model.NoteSubElement.GuitarTabFretNumber, stringColors[note.string]);
                                }
                            }
                        }
                    }
                }
            }
        },

        /**
         * Override hidden staves based on Style settings to fix Guitar Pro hidden tabs.
         * Staves without strings, such as drums and keyboards, have no tablature to show.
         * - Style "tab": showTablature = true, showStandardNotation = false
         * - Style "score": showTablature = false, showStandardNotation = true
         * - Style "score-tab": both = true
         */
        overrideHiddenStaves(score) {
            for (const track of score.tracks) {
                for (const staff of track.staves) {
                    if (!this.hasTablature(staff)) {
                        continue;
                    }
                    // Override visibility flags based on user's Style setting
                    if (this.setting.scoreStyle === "tab" || this.setting.scoreStyle === "horizontal-tab") {
                        staff.showTablature = true;
                        staff.showStandardNotation = false;
                    } else if (this.setting.scoreStyle === "score") {
                        staff.showTablature = false;
                        staff.showStandardNotation = true;
                    } else if (this.setting.scoreStyle === "score-tab") {
                        staff.showTablature = true;
                        staff.showStandardNotation = true;
                    }
                }
            }
        },

        async initSocketIO() {
            if (this.socket) {
                this.socket.disconnect();
                this.socket = null;
            }
            this.socket = connectSocketIO();

            this.socket.on("connect", () => {
                console.log("Connected to server");
            });

            this.socket.on("disconnect", () => {
                console.log("Disconnected from server");
            });

            // Play
            this.socket.on("play", () => {
                this.play();
            });

            // Pause
            this.socket.on("pause", () => {
                this.pause();
            });

            // Seek
            this.socket.on("seek", (time) => {
                if (!this.api) {
                    return;
                }
                const diff = Math.abs(this.api.timePosition - time);
                console.log(this.api.timePosition, time, diff);
                if (diff < 100) {
                    return;
                }
                this.api.timePosition = time;
            });

            this.socket.on("no-audio", () => {
                this.currentAudio = "none";
            });
        },

        async audioYoutube(videoID) {
            this.selectedNote = null;
            this.currentAudio = "youtube-" + videoID;
            this.closeAllList();
        },

        async audioFile(filename) {
            this.currentAudio = "audio-" + filename;
            this.closeAllList();
        },

        async initAudio(filename) {
            if (!this.api) {
                return;
            }

            this.isInitializingAudio = true;
            this.closeAllList();

            const audio = this.audioList.find((audio) => audio.filename === filename);

            // Probably provided an audio file not in the list, switch to synth
            if (!audio) {
                this.isInitializingAudio = false;
                notify({
                    type: "error",
                    title: "Error",
                    text: "Audio file not found, fallback to synth.",
                });
                this.currentAudio = "synth";
                return;
            }

            this.audio = audio;
            const audioPlayer = this.$refs.audioPlayer;
            this.audioSource ??= new AudioSource(audioPlayer, this.mediaEvents());
            await this.attachMedia(this.audioSource, audio, () => {
                this.audioSource.open(audio.url ?? baseURL + `/api/tab/${this.tabID}/audio/${encodeURIComponent(filename)}`, this.api.playbackSpeed);

                // Switching in an external audio element resets it to position 0,
                // which drags the cursor to the first bar. If a playback range is
                // highlighted, seek the cursor back to its start once the audio is
                // actually loaded (earlier seeks are ignored by the element).
                audioPlayer.addEventListener("loadeddata", () => this.seekToHighlightedRangeStart(), { once: true });
                audioPlayer.addEventListener("canplay", () => this.seekToHighlightedRangeStart(), { once: true });
                if (audioPlayer.readyState >= 1) {
                    this.seekToHighlightedRangeStart();
                }
            });

            this.isInitializingAudio = false;
        },

        async initYoutube(videoID) {
            this.closeAllList();

            const video = this.youtubeList.find((video) => video.videoID === videoID);

            // Probably provided a video ID not in the list, switch to synth
            if (!video) {
                notify({
                    type: "error",
                    title: "Error",
                    text: "YouTube video not found, fallback to synth.",
                });
                this.currentAudio = "synth";
                return;
            }

            const isCurrent = () => this.api && this.currentAudio === "youtube-" + videoID;
            this.mediaProblem = null;
            if (!this.youtubeSource) {
                try {
                    // Asking twice at once would leave two players on the page
                    this._youtubeLoading ??= YoutubeSource.create(this.$refs.youtube, this.mediaEvents());
                    this.youtubeSource = await this._youtubeLoading;
                } catch (e) {
                    if (isCurrent()) {
                        this.mediaProblem = { text: e.message, isFatal: true };
                    }
                    return;
                } finally {
                    this._youtubeLoading = null;
                }
                if (!isCurrent()) {
                    return;
                }
            }

            this.isInitializingAudio = true;
            if (this.youtube.videoID !== videoID) this.selectedMark = 0;
            this.youtube = video;
            this.actualVideoRate = null;
            await this.attachMedia(this.youtubeSource, video, () => this.youtubeSource.open(videoID, this.editing ? this.videoRate : this.api.playbackSpeed));
            this.isInitializingAudio = false;
        },

        retryMedia() {
            this.leaveMedia();
            if (this.isVideo) {
                this.initYoutube(this.currentAudio.substring(8));
            } else {
                this.initAudio(this.currentAudio.substring(6));
            }
        },

        getStaveProfile() {
            if (this.setting.scoreStyle === "tab" || this.setting.scoreStyle === "horizontal-tab") {
                return StaveProfile.Tab;
            } else if (this.setting.scoreStyle === "score") {
                return StaveProfile.Score;
            } else if (this.setting.scoreStyle === "score-tab") {
                return StaveProfile.ScoreTab;
            } else {
                return StaveProfile.Default;
            }
        },

        /** The only engine choice: the original SoundFont player or the Rust models, with SoundFont for the rest. */
        async audioSynth(rust = this.hybridAudio) {
            this.currentAudio = "synth";
            // Choosing Rust again after a failure or an overload tries it once more.
            if (rust !== this.hybridAudio || (rust && /failed|unavailable|overload/.test(this.engineRoutes[-1] || ""))) this.chooseEngine(rust);
            this.closeAllList();
        },

        async initSynth() {
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
            this.api.updateSettings();
            this.pause();
        },

        async audioBackingTrack() {
            if (!this.hasBackingTrack()) {
                notify({
                    type: "error",
                    title: "Error",
                    text: "No backing track found in this tab.",
                });
                return;
            }
            this.currentAudio = "backingTrack";
            this.closeAllList();
        },

        hasTablature(staff) {
            return !staff.isPercussion && staff.tuning.length > 0;
        },

        /** The selected track in the chosen style, or as a score if it has no strings. */
        applyStaveProfile() {
            const track = this.api.score.tracks[this.selectedTrack];
            this.hasStrings = track.staves.some(this.hasTablature);
            this.drumHits = drumLegend(track);
            this.keyboardStaves = !this.hasStrings && !track.staves.some((s) => s.isPercussion) && track.staves.length > 1 ? track.staves.filter((s) => s.showStandardNotation).length : 0;
            // A profile leaves out the tracks that do not have that kind of staff
            const isMixed = this.displayedTracks().some((shown) => shown.staves.some(this.hasTablature) !== this.hasStrings);
            this.api.settings.display.staveProfile = isMixed ? StaveProfile.Default : this.hasStrings ? this.getStaveProfile() : StaveProfile.Score;
            this.api.updateSettings();
        },

        updateView(key, value) {
            const track = this.api.score.tracks[this.selectedTrack];
            if (key === "keyboardStaves") {
                track.staves.forEach((staff, i) => staff.showStandardNotation = i < value);
            } else {
                this.setting[key] = value;
                localStorage.setItem("userSetting", JSON.stringify(this.setting));
                if (key === "showCueMarks") {
                    this.showCueMarks();
                }
                // They are around the score
                if (["showCueMarks", "toolbarAutoHide", "cornerSide"].includes(key)) {
                    return;
                }
                const { display } = this.api.settings;
                display.scale = this.setting.scale;
                display.barsPerRow = this.setting.barsPerRow || -1;
                display.layoutMode = this.getLayoutMode();
                this.scrollMode = this.getScrollMode();
                this.applyPaper();
                this.applyColors(this.api.score);
                this.overrideHiddenStaves(this.api.score);
            }
            this.applyStaveProfile();
            this.renderShownTracks();
        },

        /** The song always opens on this track. Again, and it opens on the last one that was seen. */
        toggleDefaultTrack(track) {
            this.defaultTrack = this.defaultTrack === track ? null : track;
            this.setConfig("defaultTrack", this.defaultTrack);
        },

        /** The draft of the score writer takes the place of the score, keeping how it is played */
        writerRender(score) {
            if (!this.api) return;
            if (this.selectedTrack >= score.tracks.length) this.selectedTrack = score.tracks.length - 1;
            const shown = (this.shownTracks ?? [this.selectedTrack]).filter((id) => id < score.tracks.length);
            const tracks = (shown.length ? shown : [this.selectedTrack]).map((id) => score.tracks[id]);
            prepareLyrics(tracks, score.tracks);
            this._writerReload = true;
            this.api.renderScore(score, tracks.map((track) => track.index));
        },

        /** What the view keeps of a score changed by the writer: only the drawing and the track list */
        writerLoaded(score) {
            readTextChords(score, alphaTab.model.Chord);
            this.applyColors(score);
            this.overrideHiddenStaves(score);
            if (this.shownTracks) this.shownTracks = this.shownTracks.filter((id) => id < score.tracks.length);
            this.applyStaveProfile();
            if (score.masterBars[0]?.tempoAutomations.length) score.masterBars[0].tempoAutomations[0].isVisible = true;
            const names = score.tracks.map((track) => (track.name ?? "").trim() || (track.shortName ?? "").trim() || instrument(track));
            if (names.join("\n") !== this.tracks.map((track) => track.name).join("\n")) {
                this.tracks = score.tracks.map((track, i) => ({
                    drums: track.staves.some((s) => s.isPercussion),
                    instrument: instrument(track),
                    id: track.index,
                    name: names[i],
                    program: track.playbackInfo.program,
                }));
                this.mixer = new Mixer(
                    score.tracks.map((track) => ({
                        index: track.index,
                        name: (track.name ?? "").trim(),
                        program: track.playbackInfo.program,
                        isPercussion: track.staves.some((staff) => staff.isPercussion),
                        tuning: [...track.staves[0].tuning],
                    })),
                    this.getConfig("mix"),
                );
            }
            this.keySignature = getKeySignature(score.tracks[this.selectedTrack].staves[0].bars[0]);
        },

        /** The writer asks for another track */
        writerTrack(index) {
            if (index === this.selectedTrack || !this.api?.score?.tracks[index]) return;
            this.changeTrack(index);
        },

        rehearseDraft() {
            this.$router.push(`/tab/${this.tabID}`);
        },

        displayedTracks() {
            return (this.shownTracks ?? [this.selectedTrack]).map((id) => this.api.score.tracks[id]);
        },

        renderShownTracks() {
            const tracks = this.displayedTracks();
            prepareLyrics(tracks, this.api.score.tracks);
            this.api.renderTracks(tracks);
        },

        /** Change the displayed track. The music goes on and the saved mix stays as it is. */
        changeTrack(trackID) {
            if (this.shownTracks) {
                this.toggleShownTrack(trackID);
                return;
            }
            this.showTracks([trackID], false);
            this.closeAllList();
        },

        /** With several tracks, each one is added or taken away. The last one stays. */
        toggleShownTrack(trackID) {
            const isShown = this.shownTracks.includes(trackID);
            const tracks = isShown ? this.shownTracks.filter((id) => id !== trackID) : [...this.shownTracks, trackID];
            if (tracks.length) this.showTracks(tracks, true);
        },

        toggleMultitrack() {
            this.showTracks([this.selectedTrack], !this.shownTracks);
        },

        showTracks([main, ...others], isMultitrack) {
            this.selectionController?.prepareTrackChange();
            this.selectedTrack = main;
            this.shownTracks = isMultitrack ? [main, ...others] : null;
            this.listenToTrack();
            this.applyMix();
            this.applyStaveProfile();
            this.renderShownTracks();
            this.setConfig("trackID", main);
            this.setConfig("shownTracks", this.shownTracks);
        },

        async toggleFavorite() {
            const fav = !this.tab.fav;
            try {
                await editSong(this.tabID, (data) => data.fav = fav);
                this.tab.fav = fav;
            } catch (e) {
                generalError(e);
            }
        },

        // --- Chords of the score ---

        isOpenChord(chord) {
            return this.chord?.track === chord.track && this.chord.bar === chord.bar && this.chord.tick === chord.tick;
        },

        /** While the pointer is over its name. One that was pressed stays until another is looked up. */
        showChord(chord, isPinned = false) {
            this.chord = { ...chord, isPinned, button: markRaw(chord.button), fingering: this.fingeringAt(chord.track, chord.bar, chord.tick) };
        },

        leaveChord(chord) {
            if (this.isOpenChord(chord) && !this.chord.isPinned) this.chord = null;
        },

        /** Pressing keeps it open, and pressing again closes it. */
        toggleChord(chord) {
            if (this.isOpenChord(chord) && this.chord.isPinned) this.chord = null;
            else this.showChord(chord, true);
        },

        closeChord() {
            this.chord = null;
        },

        /** @param value Of the controls with a number: what was typed, or the direction of the step */
        toolbarCommand(command, value) {
            const commands = {
                start: this.returnToStart,
                play: this.playPause,
                loop: this.toggleLoop,
                countIn: this.toggleCountIn,
                metronome: this.toggleMetronome,
                stepBpm: () => this.stepTempo(value),
                bpm: () => this.setSpeed((value / this.cursor.bpm) * 100),
                speed: () => this.setSpeed(value),
                stepVolume: () => this.setMaster(clampVolume(this.masterVolume + value * VOLUME_STEP)),
                volume: () => this.setMaster(value),
                stepTranspose: () => this.setTranspose(this.transpose + value),
                transpose: () => this.setTranspose(value),
                cues: this.toggleCues,
                resize: () => this.updateView("toolbarAutoHide", !this.setting.toolbarAutoHide),
                solo: () => this.toggleTrackMix("solo"),
                mute: () => this.toggleTrackMix("mute"),
                strumming: () => this.isStrumVisible = !this.isStrumVisible,
                listen: this.toggleListen,
                pitch: () => this.isPitchVisible = !this.isPitchVisible,
            };
            commands[command]();
        },

        setTranspose(semitones) {
            this.transpose = Math.round(Math.max(-MAX_TRANSPOSE, Math.min(MAX_TRANSPOSE, semitones)));
        },

        /** Without any cue there is nothing to turn on, so it offers to write one. */
        toggleCues() {
            if (!this.tab.cues.length) {
                this.setPanel("cues");
                return;
            }
            this.mixer.toggleGuideMute();
            this.changeMix();
        },

        toggleTrackMix(command) {
            if (this.synthOnlyReason) {
                notify({ type: "warn", text: this.synthOnlyReason });
                return;
            }
            if (command === "solo") this.mixer.toggleSolo(this.selectedTrack);
            else this.mixer.toggleMute(this.selectedTrack);
            this.changeMix();
        },

        setPanel(panel) {
            if (!serverMode && ["cues", "strum", "sync"].includes(panel) && (panel !== "sync" || this.isVideo)) {
                return this.edit({ cues: "cues", strum: "strumming", sync: "youtube" }[panel]);
            }
            if (this.panel === "sync" && panel !== "sync") this.stopPreview();
            this.panel = panel;
        },

        closeAllList() {
            this.setPanel(null);
        },

        editStrums() {
            this.setPanel("strum");
        },

        edit(section) {
            guidesBeforeEditing.set(String(this.$route.params.id), { strum: this.isStrumVisible, pitch: this.isPitchVisible });
            const path = `/tab/${this.tabID}/edit`;
            const query = section ? { section } : {};
            if (section === "youtube" && this.isVideo) query.video = this.currentAudio.slice(8);
            this.$router.push(serverMode ? path + "/info" : { path, query });
        },

        hasBackingTrack() {
            return !!this.api.score.backingTrack;
        },

        setConfig(key, value) {
            if (!serverMode) return this.savePractice({ [key]: value });
            localStorage.setItem(`tab-${this.tabID}-${key}`, JSON.stringify(value));
        },

        savePractice(changes) {
            if (this.editing || this._isLeaving || !this.tab.practice) return;
            const patch = JSON.parse(JSON.stringify(changes));
            if (Object.keys(patch).every((key) => JSON.stringify(this.tab.practice[key]) === JSON.stringify(patch[key]))) return;
            Object.assign(this.tab.practice, patch);
            editSong(this.tabID, (data) => Object.assign(data.practice, patch)).catch(generalError);
        },
        getConfig(key, defaultValue) {
            if (!serverMode) return this.tab.practice[key] ?? defaultValue;
            const value = localStorage.getItem(`tab-${this.tabID}-${key}`);
            if (value === null) {
                return defaultValue;
            }
            return JSON.parse(value);
        },

        async saveYoutube() {
            let res;
            try {
                if (!serverMode) {
                    await saveLocalSync(this.tabID, this.youtube);
                    return true;
                }
                res = await fetch(baseURL + `/api/tab/${this.tabID}/youtube/${this.youtube.videoID}`, {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        syncMethod: this.youtube.syncMethod,
                        simpleSync: this.youtube.simpleSync,
                        advancedSync: this.youtube.advancedSync,
                        route: this.youtube.syncMethod === "advanced" ? this.youtube.route : undefined,
                    }),
                });

                await checkFetch(res);
                return true;
            } catch (e) {
                generalError(e);
                return false;
            }
        },

        async saveAudio() {
            let res;
            try {
                if (!serverMode) {
                    await saveLocalSync(this.tabID, this.audio);
                    return true;
                }
                res = await fetch(baseURL + `/api/tab/${this.tabID}/audio/${encodeURIComponent(this.audio.filename)}`, {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        syncMethod: this.audio.syncMethod,
                        simpleSync: this.audio.simpleSync,
                        advancedSync: this.audio.advancedSync,
                        route: this.audio.syncMethod === "advanced" ? this.audio.route : undefined,
                    }),
                });

                await checkFetch(res);
                return true;
            } catch (e) {
                generalError(e);
                return false;
            }
        },

        /**
         * Move the cursor to the previous/next bar.
         * @param steps Number of bars to move. Negative for previous bars.
         */
        moveToBar(steps) {
            try {
                const bar = this.api && this.getBarMap().step(this.api.tickPosition ?? 0, steps);
                if (bar) {
                    this.seek(bar.start);
                }
            } catch (err) {
                console.error("moveToBar error:", err);
            }
        },
    },
});
</script>

<template>
    <div
        class="main rehearsal"
        :class='{ editing, writing, light: setting.scoreColor === "light", "with-corner": dockHeight > 0 }'
        :style="{ '--panel-size': panelHeight + '%', '--bar-height': `${barHeight}px`, '--dock-height': `${dockHeight}px`, '--notices-left': `${tileRoom.left}px`, '--notices-bottom': `${tileRoom.bottom}px`, '--center-bottom': `${tileRoom.center}px` }"
    >
        <header ref="editorHeader" class="editor-header rehearsal-dark" :class="{ compact: compactHeader }" v-if="editing && editor">
            <button type="button" class="btn btn-secondary" aria-label="Back" @click="$router.push(`/tab/${tabID}`)">
                <font-awesome-icon v-if="compactHeader" icon="arrow-left" />
                <template v-else>Back</template>
            </button>
            <strong>{{ tab.title }}</strong>
            <div class="editor-history" role="group" aria-label="Edit history">
                <button class="btn btn-secondary" aria-label="Undo" title="Undo (Ctrl+Z)" :disabled="!editor.undo.length || saving" @click="historyStep(true)">
                    <font-awesome-icon icon="rotate-left" />
                </button>
                <button class="btn btn-secondary" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" :disabled="!editor.redo.length || saving" @click="historyStep(false)">
                    <font-awesome-icon icon="rotate-right" />
                </button>
                <details class="versions">
                    <summary class="btn btn-secondary" aria-label="History" title="Saved versions">
                        <font-awesome-icon icon="clock-rotate-left" />
                    </summary>
                    <div>
                        <b>Saved versions</b>
                        <span v-if="!editor.versions.length">No saved versions yet</span>
                        <button class="btn btn-secondary" v-for="(version, i) in editor.versions" :key="i" @click="restoreEditor(version); $event.currentTarget.closest('details').open = false">
                            Restore {{ version.date.toLocaleTimeString() }} · {{ editor.versions.length - i }}
                        </button>
                    </div>
                </details>
            </div>
            <div class="editor-actions">
                <button class="btn btn-secondary" :disabled="!editor.dirty || saving" @click="restoreEditor()">Discard</button>
                <button class="btn btn-primary" :disabled="!editor.dirty || saving" @click="saveEditor()">{{ saving ? "Saving…" : "Save" }}</button>
            </div>
            <button v-if="compactHeader" class="btn btn-secondary" aria-label="Expand header" @click="compactHeader = false">
                <font-awesome-icon icon="chevron-down" />
            </button>
        </header>
        <!-- Fixed, so changing its size does not move the score: the space keeps its place at the top -->
        <div v-if="!editing" class="song-header-space" :style="{ height: `${songHeaderHeight}px` }"></div>
        <div v-if="!editing" ref="songHeader" class="song-header" :class="{ compact: compactSongHeader, writing }">
            <TopBar is-song :library-path="libraryPath" :settings='panel === "settings"' @settings='setPanel(panel === "settings" ? null : "settings")' />
            <div class="heading">
                <router-link class="compact-only back" :to="libraryPath" aria-label="Library">
                    <font-awesome-icon icon="arrow-left" />
                </router-link>
                <div class="names">
                    <h1>{{ tab.title }}</h1>
                    <h2 v-if="tab.artist || tab.arrangement">
                        <router-link v-if="!serverMode && tab.artist" :to="{ name: 'artist', params: { artist: tab.artist } }">{{ tab.artist }}</router-link>
                        <template v-else>{{ tab.artist }}</template>
                        <span v-if="tab.arrangement">{{ tab.artist ? " · " : "" }}{{ tab.arrangement }}</span>
                    </h2>
                    <div class="key-signature badge bg-secondary" v-if="keySignature && setting.showKeySignature">{{ keySignature }}</div>
                </div>
                <!-- Compressed, it keeps what is used while playing; the rest comes back when scrolling up -->
                <div class="song-actions" v-if="ready">
                    <template v-if="!serverMode">
                        <button type="button" :aria-pressed="!!tab.fav" aria-label="Favorite"
                            @click="toggleFavorite()"><font-awesome-icon :icon='[tab.fav ? "fas" : "far", "star"]' /> <span>Favorite</span></button>
                        <button type="button" class="secondary" aria-label="Lists" @click="isChoosingLists = true"><font-awesome-icon icon="list" /> <span>Lists</span></button>
                    </template>
                    <button type="button" class="secondary" v-if="isLoggedIn" aria-label="Sync and video" title="Edit the video, the sync with the score and the cues"
                        @click="edit()"><font-awesome-icon icon="stopwatch" /> <span>Sync & video</span></button>
                    <router-link v-if="!serverMode && !writing" class="secondary" :to="`/tab/${tabID}/write`" aria-label="Score"
                        title="Write notes and rhythm in the score file"><font-awesome-icon icon="guitar" /> <span>Score</span></router-link>
                    <router-link v-if="writing" class="secondary" :to="`/tab/${tabID}`" aria-label="Back to rehearsal"
                        title="Back to rehearsal, keeping the draft (E)"><font-awesome-icon icon="play" /> <span>Rehearse</span></router-link>
                    <template v-if="!serverMode">
                        <router-link class="secondary" :to="`/tab/${tabID}/edit/info`" title="Title, artist, arrangement and the other details">Details</router-link>
                        <button type="button" class="secondary" aria-label="Export" @click="openExport()"><font-awesome-icon icon="arrow-up-from-bracket" /> <span>Export</span></button>
                        <router-link v-if="neighbors.previous" :to="`/tab/${neighbors.previous}`"
                            aria-label="Previous song"><font-awesome-icon icon="chevron-left" /> <span>Previous</span></router-link>
                        <router-link v-if="neighbors.next" :to="`/tab/${neighbors.next}`" aria-label="Next song"><span>Next</span> <font-awesome-icon icon="chevron-right" /></router-link>
                    </template>
                    <button type="button" class="compact-only" :aria-expanded='panel === "settings"' aria-label="Settings"
                        @click='setPanel(panel === "settings" ? null : "settings")'><font-awesome-icon icon="gear" /></button>
                </div>
            </div>
            <SettingsPanel
                v-if='panel === "settings" && ready'
                :setting="setting"
                :has-strings="hasStrings"
                :keyboard-staves="keyboardStaves"
                :latency="audioLatency"
                :has-cues="!serverMode"
                :sound="`${tracks[selectedTrack].name}: ${tracks[selectedTrack].instrument} · Sonivox ${soundingPreset}`"
                :drum-hits="drumHits"
                :written-route="writtenRoute"
                :linear="linearMidi"
                :warnings="scoreWarnings"
                :techniques="techniques"
                @change="updateView"
                @latency="setLatency"
                @close="closeAllList()"
            />
        </div>

        <ScoreWriter v-if="writing && ready && api" ref="writer" :api="api" :host="$refs.scoreHost" :song-id="tabID" :track="selectedTrack" :playing="playing"
            :header-height="compactSongHeader ? compactSongHeaderHeight : songHeaderHeight"
            @render="writerRender" @track="writerTrack" @rehearse="rehearseDraft" />

        <div class="score-area" @scroll.passive="editorScroll">
            <div class="score-host" ref="scoreHost">
                <div ref="bassTabContainer" v-pre></div>
                <EditorSelection v-if="editing && ready && barCount" :api="api" :track="selectedTrack" :count="barCount" :section="section" :book="strumBook" :place="tapPlace"
                    :measured="measuredDots" :focus="pitchFocus" :pins="syncPins" :selected-pin="pinned ? selectedMark : -1"
                    :flags="cueFlags" :selected-flag="selectedCue" @cue="(id) => cueFocus = { id, at: Date.now() }"
                    @pin="selectedMark = $event; pinned = true" @command="markCommand"
                    @note="selectEditorNote" @select="selectEditorBar" @play="playEditorBar" />
            </div>
        </div>

        <ChordPopover v-if="chord" :key="`${chord.bar} ${chord.tick}`" :name="chord.name" :fingering="chord.fingering" :button="chord.button" @close="closeChord()" />

        <div class="count-in-display" v-if="isWaitingForMedia" role="status">Waiting for the recording…</div>
        <div class="count-in-display" v-else-if="countInProgress">
            <span class="visually-hidden" role="status">Lead-in: {{ countInProgress.bars }} bars</span>
            <div aria-hidden="true">
                <span class="beat" :class="{ accent: countInProgress.beat === 1 }">{{ countInProgress.beat }}</span>
                <span>of {{ countInProgress.beatsPerBar }}</span>
                <span class="bar">Bar {{ countInProgress.bar }} of {{ countInProgress.bars }}</span>
                <span class="duration">{{ (countInProgress.durationMs / 1000).toFixed(1) }} s</span>
            </div>
            <div class="notice" role="status">{{ countInNotice }}</div>
        </div>

        <ExportDialog v-if="isExporting" :id="tabID" @close="isExporting = false" />

        <CueBanner v-if="!editing && !serverMode && ready" :cues="shownCues" :tracks="tracks" :visible="isGuideVisible" />

        <ListsDialog v-if="isChoosingLists" :id="tabID" :name="tab.title" @close="isChoosingLists = false" />

        <div class="notices" v-if="!editing">
            <div class="media-problem" role="alert" v-if="mediaProblem">
                <span>{{ mediaProblem.text }}</span>
                <button type="button" class="btn btn-primary" @click="audioSynth()">Use Synth</button>
                <button type="button" class="btn btn-secondary" v-for="audio in audioList.filter((audio) => currentAudio !== `audio-${audio.filename}`).slice(0, 2)" :key="audio.filename"
                    @click="audioFile(audio.filename)">
                    Use {{ audio.filename }}
                </button>
                <button type="button" class="btn btn-secondary" v-if="mediaProblem.isFatal" @click="retryMedia()">Try again</button>
                <button type="button" class="btn btn-secondary" v-else @click="mediaProblem = null">Close</button>
            </div>
            <div class="click-notice" role="status" v-if="clickNotice && !isCountingIn">{{ clickNotice }}</div>
            <button type="button" class="btn follow-button" v-if="!isFollowing" @mousedown.prevent @click="resumeFollow()"
                title="Follow the cursor (F)"><font-awesome-icon icon="location-crosshairs" /> Follow the cursor</button>
        </div>

        <aside :class="{ 'editor-panel rehearsal-dark': editing, 'has-video': editing && isVideo && (section === 'youtube' || section === 'pitch') }">
            <template v-if="editing && editor">
                <input class="resize-panel" type="range" min="25" max="78" v-model.number="panelHeight" aria-label="Panel height" />
                <div class="tool-selector">
                    <nav aria-label="Editing tools">
                        <button v-for="tool in sectionsList" :key="tool" type="button" class="btn"
                            :aria-pressed="section === tool" @click="$router.replace({ query: { ...$route.query, section: tool } })">
                            {{ tool === "youtube" ? "YouTube" : tool === "cues" ? "Cues" : tool === "pitch" ? "Pitch" : "Strumming" }}
                        </button>
                    </nav>
                    <EditorHelp :section="section" />
                </div>
                <div v-if="isVideo && section === 'youtube'" class="video-speed">
                    <button v-for="ms in videoJumps.slice(0, 3)" :key="ms" class="btn btn-secondary" type="button" :disabled="!mediaSource"
                        :aria-label="`Rewind ${-ms / 1000} seconds`" :title="`Rewind ${-ms / 1000} seconds`" @click="moveVideo(ms)">
                        <font-awesome-icon :icon="ms === -3000 ? 'backward-fast' : ms === -1000 ? 'backward' : 'chevron-left'" />
                    </button>
                    <label>
                        <span class="visually-hidden">Video speed</span>
                        <select class="form-select form-select-sm" :value="videoRate" :disabled="!mediaSource" @change="setVideoRate(Number($event.target.value))">
                            <option v-for="rate in videoRates" :key="rate" :value="rate">×{{ rate }}</option>
                        </select>
                    </label>
                    <button v-for="ms in videoJumps.slice(3)" :key="ms" class="btn btn-secondary" type="button" :disabled="!mediaSource"
                        :aria-label="`Forward ${ms / 1000} seconds`" :title="`Forward ${ms / 1000} seconds`" @click="moveVideo(ms)">
                        <font-awesome-icon :icon="ms === 3000 ? 'forward-fast' : ms === 1000 ? 'forward' : 'chevron-right'" />
                    </button>
                    <span v-if="actualVideoRate && actualVideoRate !== videoRate" role="status" :title="`Playing at ×${actualVideoRate}`">×{{ actualVideoRate }}</span>
                </div>
            </template>
            <TileDock v-show="!editing || ((section === 'youtube' || section === 'pitch') && isVideo)" :layout="tileLayout" :visible="shownTiles" :names="tileNames" :is-static="editing"
                @layout="saveTileLayout" @placed="placeTiles" @mousedown="keepFocus">
                <template #pitch>
                    <PitchGuide
                        v-if="!editing && isPitchVisible && ready"
                        :track="selectedTrack"
                        :track-name="tracks[selectedTrack].name"
                        :expression="expression?.find((item) => item.track === selectedTrack && (!editableMedia || item.source === currentAudio))"
                        :get-map="getBarMap"
                        :get-tick="currentTick"
                        :get-rate="currentRate"
                        :get-range="currentRange"
                        :latency="audioLatency"
                        :notes-of="notesOf"
                        :can-measure="!serverMode && !!editableMedia"
                        @measure='setPanel("sync")'
                        @close="isPitchVisible = false"
                    />
                </template>
                <template #strum>
                    <StrumGuide
                        v-if="!editing && isStrumVisible && ready"
                        ref="strumGuide"
                        :book="strumBook"
                        :track="selectedTrack"
                        :track-name="tracks[selectedTrack].name"
                        :get-map="getBarMap"
                        :get-tick="currentTick"
                        :get-rate="currentRate"
                        :get-range="currentRange"
                        :latency="audioLatency"
                        :attacks-of="attacksOf"
                        :fingering-at="fingeringAt"
                        @edit="editStrums()"
                        @close="isStrumVisible = false"
                        @fingering="isChordShown = $event"
                    />
                </template>
                <template #chord>
                    <div id="chord-tile"></div>
                </template>
                <template #video>
                    <!-- USE v-show, because youtube player is not vue  -->
                    <div v-show='isVideo || currentAudio.startsWith("audio-")' class="player-container">
                        <!-- Simple sync edit -->
                        <div class="sync-offset ps-3 pe-3 p-2" v-if="!editing && hasSyncOffset">
                            Sync Offset: <input type="number" class="form-control" min="-100000" max="100000" step="0.1" v-model="simpleSyncSecond" /> s
                        </div>

                        <!-- Youtube Player -->
                        <div v-show="isVideo" class="video-frame" :class="{ locked: isListening }">
                            <div ref="youtube" class="player"></div>
                        </div>
                        <!-- Under the video and not over it: the player stays in sight, but it does not take clicks -->
                        <div v-if="isListening && isVideo" class="listen-lock" role="status" aria-label="The video is being listened to">
                            <span><strong>Listening to the video.</strong> It plays the parts it needs by itself, and does not take clicks until it finishes.</span>
                            <button type="button" class="btn btn-secondary btn-sm" @click="$refs.listenPanel?.stop()">Stop</button>
                        </div>

                        <!-- Audio Player -->
                        <audio ref="audioPlayer" class="player" controls v-show='currentAudio.startsWith("audio-")' hidden></audio>
                    </div>
                </template>
            </TileDock>
            <div class="editor-content" v-if="editing && editor" @scroll.passive="editorScroll">
                <p class="editor-error" role="alert" v-if="editorError">{{ editorError }}</p>
                <p class="editor-error" role="alert" v-if="mediaProblem && section === 'youtube'">
                    {{ mediaProblem.text }}
                    <button class="btn btn-secondary" @click="retryMedia()">Try again</button>
                </p>
                <fieldset v-if="ready && barCount" :disabled="saving"
                    :aria-label='section === "youtube" ? "YouTube" : section === "cues" ? "Cues" : section === "pitch" ? "Pitch" : "Strumming patterns"'>
                    <template v-if="section === 'youtube'">
                        <SyncTimeline v-if="isVideo && mediaSource && syncPins.length" :pins="syncPins" :bars="getBarMap().bars" :duration-ms="videoDuration() * 1000"
                            :selected="pinned ? selectedMark : -1" :now="currentMediaTime" @pin="selectedMark = $event; pinned = true" @seek="seekVideo" />
                        <SyncEditor v-if="isVideo && youtube.videoID && mediaSource" :key="currentAudio + editorRevision"
                            :media="youtube" direct :note="selectedNote" :selected-index="selectedMark" :pinned="pinned" @select="selectedMark = $event; pinned = true"
                            @play="playEditorBar" @unpin="pinned = false"
                            :bars="getBarMap()" :first-bar="editorBar" :changed-bar="changedBar"
                            :is-previewing="isPreviewing" :media-time="currentMediaTime"
                            :tracks="scoreTracks()" :tap-time="tapTime"
                            @roll="rollForTaps" @halt="haltTaps" @audition="audition" @point="tapPlace = $event"
                            @draft="draftMarks" @listen="listenToMark" @stop="stopPreview" @close="$router.push(`/tab/${tabID}`)" ref="syncEditor">
                            <ListenPanel :get-range="currentRange" :score="api.score" :bars="getBarMap()" :track="selectedTrack" :source="currentAudio" :sync="mediaMap" is-video
                                :expression="expression" :open="openEar" :get-duration="videoDuration" @marks="foundMarks" @measured="setExpression" @busy="setListening" @parts="showParts"
                                @forget="forgetExpression" ref="listenPanel" />
                        </SyncEditor>
                        <details class="video-tools" :open="!isVideo">
                            <summary>Manage videos</summary>
                            <form @submit.prevent="addVideo()">
                                <input class="form-control" aria-label="YouTube URL" placeholder="YouTube URL" v-model="videoURL" />
                                <button class="btn btn-primary" :disabled="!ready || saving">Add</button>
                            </form>
                            <div v-if="youtubeList.length">
                                <select class="form-select" aria-label="Video" :value="isVideo ? currentAudio.slice(8) : ''" @change="audioYoutube($event.target.value)">
                                    <option value="" disabled>Choose video</option>
                                    <option v-for="video in youtubeList" :key="video.videoID" :value="video.videoID">{{ video.videoID }}</option>
                                </select>
                                <button class="btn btn-secondary" :disabled="!isVideo || !youtube.videoID || saving" @click="removeVideo()">Remove</button>
                            </div>
                        </details>
                    </template>
                    <CuePanel v-if="section === 'cues'" :key="editorRevision"
                        :cues="tab.cues" :tracks="tracks" :map="getBarMap()" :cursor-bar="editorBar" :selected-bars="selectedBars"
                        :timing="cueTiming" :preview="previewCue" :add-clip="addClip" :clip-name="clipName" :focus="cueFocus" @selected="selectedCue = $event"
                        :version="cueVersion" :find-cues="findCues" @change="setCues" @installed="prepareVoices()"
                        @close="$router.push(`/tab/${tabID}`)" />
                    <template v-if="section === 'pitch'">
                        <select class="form-select" aria-label="Track" :value="selectedTrack" @change="changeTrack(Number($event.target.value))">
                            <option v-for="track in tracks" :key="track.id" :value="track.id">{{ track.name }}</option>
                        </select>
                        <PitchEditor :expression="expression ?? []" :saved="editor.saved.expression" :track="selectedTrack" :track-name="tracks[selectedTrack].name"
                            :source="currentAudio" :note="selectedNote" :notes-of="notesOf" :bar-length="barLength"
                            @change="editor.change({ expression: $event })" @focus="(bar, tick) => pitchFocus = { bar, tick }" @play="playEditorBar"
                            @source="audioYoutube($event.slice(8))" @shown="pitchSource = $event" />
                    </template>
                    <template v-if="section === 'strumming'">
                        <select class="form-select" aria-label="Track" :value="selectedTrack" @change="changeTrack(Number($event.target.value))">
                            <option v-for="track in tracks" :key="track.id" :value="track.id">{{ track.name }}</option>
                        </select>
                        <StrumEditor :key="selectedTrack + '-' + editorRevision" :book="strumBook" :track="selectedTrack"
                            :track-name="tracks[selectedTrack].name" :map="getBarMap()" :cursor-bar="editorBar" :selected-bars="selectedBars"
                            :selected-id="selectedPattern" @select="selectedPattern = $event"
                            :attacks-of="attacksOf" @change="editor.change({ strum: $event })" @close="$router.push(`/tab/${tabID}`)" />
                    </template>
                </fieldset>
            </div>
        </aside>

        <RehearsalBar v-if="!editing"
            ref="bar"
            :state="toolbarState"
            :panel="panel"
            :sections="sections"
            :cursor-bar="cursor.bar"
            :bar-count="barCount"
            :loop="loopBars"
            :get-map="getBarMap"
            :get-tick="currentTick"
            @update:panel="setPanel"
            @command="toolbarCommand"
            @section="goToSection"
            @height="barHeight = $event"
            @mousedown="keepFocus"
        >
            <ControlPanel
                v-if='["speed", "countIn", "metronome", "volume", "transpose"].includes(panel)'
                :panel="panel"
                :speed="speed"
                :bpm="practiceTempo"
                :written-bpm="writtenTempo"
                v-model:count-in="countInSettings"
                :plan="countInPreview"
                :metronome="enableMetronome"
                :metronome-reason="metronomeReason"
                :metronome-style="metronomeStyle"
                :mixer="mixer"
                :master="masterVolume"
                :master-muted="isMasterMuted"
                :has-guide="!serverMode"
                v-model:transpose="transpose"
                :blocked="synthOnlyReason"
                @speed="setSpeed"
                @step-bpm="stepTempo"
                @toggle-metronome="toggleMetronome()"
                @update:metronome-style="setMetronomeStyle"
                @mix="changeMix()"
                @master="setMaster"
                @toggle-master-mute="toggleMasterMute()"
                @close="closeAllList()"
            />

            <PlayingPanel
                v-if="panel === 'listen'"
                :state="instrument"
                :track="tracks[selectedTrack]?.name ?? ''"
                :can-mute="!synthOnlyReason && !mixer.isMuted(selectedTrack)"
                @toggle="listener.toggle()"
                @input="listener.choose($event)"
                @channel="listener.setChannel($event)"
                @measure="listener.measure($event)"
                @cancel="listener.cancelMeasure()"
                @delay="listener.setDelay($event)"
                @leaks="listener.setLeaks($event)"
                @margin="listener.setMargins($event)"
                @mute="toggleTrackMix('mute')"
                @close="closeAllList()"
            />

            <SyncEditor
                v-if="panel === 'sync' && editableMedia"
                class="list"
                :key="currentAudio"
                :media="editableMedia"
                :bars="getBarMap()"
                :first-bar="cursor.bar"
                :changed-bar="changedBar"
                :is-previewing="isPreviewing"
                :media-time="currentMediaTime"
                @preview="previewMarks"
                @stop="stopPreview"
                @confirm="confirmMarks"
                @close="closeSyncEditor"
                ref="syncEditor"
            >
                <ListenPanel :get-range="currentRange" :score="api.score" :bars="getBarMap()" :track="selectedTrack" :source="currentAudio" :sync="mediaMap" :is-video="isVideo"
                    :expression="expression" :open="openEar" :get-duration="videoDuration" @marks="foundMarks" @measured="setExpression" @busy="setListening" @parts="showParts"
                    @forget="forgetExpression" ref="listenPanel" />
            </SyncEditor>

            <TrackMixer
                v-if="panel === 'track'"
                :hybrid="hybridAudio"
                :tones="guitarTones"
                :impulses="guitarIRs"
                :string-tracks="stringTracks"
                @tone="changeTone"
                :routes="engineRoutes"
                :programs="enginePrograms"
                @engine="chooseEngine"
                class="list"
                :tracks="tracks"
                :selected="selectedTrack"
                :mixer="mixer"
                :blocked="synthOnlyReason"
                :master="masterVolume"
                :master-muted="isMasterMuted"
                :shown-tracks="shownTracks"
                :lead-tracks="leadTracks"
                :sounding="playing && !isCountingIn ? sounding : []"
                @toggle-lower-others="toggleLowerOthers"
                @toggle-multitrack="toggleMultitrack"
                :default-track="defaultTrack"
                @toggle-default="toggleDefaultTrack"
                @select="changeTrack"
                @change="changeMix"
                @update:master="setMaster"
                @toggle-master-mute="toggleMasterMute"
                :has-guide="!serverMode"
                v-model:guide-visible="isGuideVisible"
                @edit-cues='setPanel("cues")'
                @export-mix="exportMix()"
                @import-mix="$refs.mixFile.click()"
                @close="closeAllList()"
            />

            <input type="file" ref="mixFile" accept=".json" aria-label="Mix file" hidden @change="importMix($event.target)" />

            <div class="audio-list list" v-if="panel === 'audio'">
                <div class="p-2 text-end list-header">
                    <button class="btn-close" aria-label="Close" @click="closeAllList()"></button>
                </div>

                <button type="button" class="audio item" @click="audioSynth(false)" :class='{ active: currentAudio === "synth" && !hybridAudio }'>
                    <div class="name">Synth</div>
                </button>

                <button type="button" class="audio item" @click="audioSynth(true)" :class='{ active: currentAudio === "synth" && hybridAudio }'
                    title="Modelled instruments in Rust. SoundFont plays what they do not cover.">
                    <div class="name">Synth · Rust</div>
                    <small class="ms-2" v-if="currentAudio === 'synth' && hybridAudio">{{ engineRoutes[-1] || "Preparing" }}</small>
                </button>

                <button type="button" class="audio item" @click="audioBackingTrack" :class='{ active: currentAudio === "backingTrack" }' v-if="enableBackingTrack">
                    <div class="name">Embedded Backing Track</div>
                </button>

                <button type="button" class="audio item" @click="audioYoutube(youtube.videoID)" v-for="youtube in youtubeList" :key="youtube.videoID"
                    :class='{ active: currentAudio === "youtube-" + youtube.videoID }'>
                    <div class="name">Youtube: {{ youtube.videoID }}</div>
                </button>

                <button type="button" class="audio item" @click="audioFile(audio.filename)" v-for="audio in audioList" :key="audio.filename"
                    :class='{ active: currentAudio === "audio-" + audio.filename }'>
                    <div class="name">{{ audio.filename }}</div>
                </button>

                <!-- No Audio -->
                <button type="button"
                    class="audio item"
                    @click='currentAudio = "none";
                    closeAllList()'
                    :class='{ active: currentAudio === "none" }'
                >
                    <div class="name">No Audio (Mute)</div>
                </button>

                <button type="button" class="btn btn-secondary ms-4 mt-3" v-if="isLoggedIn && editableMedia && !mediaProblem?.isFatal" @click="openSyncEditor()">Sync marks…</button>

                <div class="ms-4 me-4 mt-3 mb-3" v-if="isLoggedIn">
                    <router-link v-if="serverMode" :to="`/tab/${tab.id}/edit/audio`">Add Youtube or Audio File...</router-link>
                    <template v-else>
                        <router-link :to="`/tab/${tab.id}/edit?section=youtube`">Add YouTube video</router-link>
                        <router-link class="ms-3" :to="`/tab/${tab.id}/edit/audio`">Audio files</router-link>
                    </template>
                </div>
            </div>
        </RehearsalBar>
    </div>
</template>

<style scoped lang="scss">
.main {
    --video-height: 200px;
    position: relative;
    width: 100%;
    min-height: 100dvh;
    padding-bottom: calc(var(--bar-height) + 20px);
    overflow-wrap: anywhere;
    color: var(--ink);
}

.main.editing {
    position: fixed;
    inset: 0;
    height: 100dvh;
    min-height: 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(350px, 35vw, 520px);
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--surface);

    .score-area {
        overflow: auto;
        overscroll-behavior: contain;
        min-width: 0;
    }
    .score-host {
        position: relative;
    }
    .editor-header,
    .editor-actions,
    .editor-history,
    .video-tools form,
    .video-tools > div {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
    }
    .editor-header {
        grid-column: 1 / -1;
        padding: 10px 14px;
        background: var(--surface);
        color: var(--ink);
        border-bottom: 1px solid var(--edge);
        strong {
            flex: 1;
            min-width: 75px;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
        }
    }
    .editor-history {
        padding-right: 12px;
        margin-right: 6px;
        border-right: 1px solid var(--edge);
        .btn {
            min-width: 38px;
            padding-inline: 8px;
        }
    }
    .editor-header.compact {
        flex-wrap: nowrap;
        padding: 4px 8px;
        gap: 4px;
        .editor-history,
        .editor-actions > :not(.btn-primary) {
            display: none;
        }
        .btn {
            flex: none;
            font-size: .85rem;
            padding: 5px 8px;
        }
    }
    .tool-selector {
        display: flex;
        align-items: center;
        gap: 4px;
        flex: none;
        padding: 0 8px;
        border-bottom: 1px solid var(--line);
        nav {
            display: flex;
            flex: 1;
            min-width: 0;
            overflow-x: auto;
            scrollbar-width: thin;
        }
        nav .btn {
            flex: 1 0 auto;
            padding: 9px 6px;
            border: 0;
            border-radius: 0;
            border-bottom: 3px solid transparent;
            font-size: .92rem;
            color: var(--muted);
            &[aria-pressed="true"] {
                border-color: var(--accent);
                color: var(--accent);
                font-weight: 650;
            }
            &:hover {
                background: var(--raised);
            }
        }
    }
    .versions {
        position: relative;
        summary {
            list-style: none;
        }
        div {
            display: grid;
            gap: 6px;
            position: absolute;
            top: 100%;
            right: 0;
            min-width: 200px;
            max-height: 48dvh;
            overflow: auto;
            padding: 10px;
            background: var(--raised);
            border: 1px solid var(--edge);
            z-index: 20;
        }
    }
    .editor-panel {
        min-width: 0;
        overflow: auto;
        display: flex;
        flex-direction: column;
        border-left: 1px solid var(--edge);
        background: var(--surface);
        color: var(--ink);
        .tile-dock {
            display: flex;
            flex-direction: column;
            align-items: center;
            flex: none;
            background: var(--raised);
            border-bottom: 1px solid var(--line);
        }
        :deep(iframe) {
            width: min(100%, 356px);
            height: 200px;
        }
        .player-container {
            width: min(100%, 356px);
        }
    }
    .video-speed,
    .video-speed label {
        display: flex;
        gap: 4px;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
    }
    .video-speed {
        flex: none;
        padding: 5px 8px;
        flex-wrap: wrap;
        background: var(--raised);
        font-size: .9rem;
        .btn {
            flex: 0 1 36px;
            min-width: 28px;
            padding: 5px 0;
        }
        .form-select {
            width: auto;
        }
        span {
            color: var(--muted);
        }
    }
    .video-tools {
        padding: 12px;
        summary {
            cursor: pointer;
            margin-bottom: 8px;
        }
        form {
            margin-bottom: 8px;
        }
        input,
        select {
            flex: 1;
            min-width: 0;
        }
    }
    .editor-content {
        overflow: auto;
        min-height: 0;
        flex: 1;
    }
    .editor-error {
        color: #ffc46b;
        padding: 10px 16px;
    }
    .resize-panel {
        display: none;
    }
    @media (max-width: 740px), (orientation: portrait) and (max-width: 1024px) {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto minmax(90px, 1fr) minmax(0, var(--panel-size));
        .editor-header {
            padding: 6px;
            .btn {
                font-size: .85rem;
                padding: 5px 8px;
            }
            strong {
                min-width: 0;
            }
        }
        .editor-history {
            gap: 3px;
            margin-right: 0;
            padding-right: 6px;
        }
        .editor-history .btn {
            min-width: 32px;
        }
        .tool-selector nav .btn {
            padding: 6px 4px;
            font-size: .85rem;
        }
        .editor-actions {
            gap: 4px;
        }
        .editor-panel {
            border: 0;
            border-top: 1px solid var(--edge);
        }
        .resize-panel {
            display: block;
            width: 100%;
            height: 24px;
            flex: none;
            accent-color: var(--accent);
        }
        .video-tools {
            padding: 4px 8px;
            gap: 4px;
        }
        &:has(.has-video) {
            grid-template-rows: auto minmax(90px, 1fr) clamp(535px, var(--panel-size), 78%);
        }
        .video-speed {
            gap: 3px;
            padding: 4px;
        }
        .video-speed .btn {
            flex-basis: 31px;
            min-width: 24px;
        }
        .editor-content {
            overscroll-behavior: contain;
        }
    }
}

// The last lines can be read over the corner
.with-corner {
    padding-bottom: calc(var(--bar-height) + var(--dock-height) + 20px);
}

// Writing, the layers of the score (selection, its close button) stay under the writing bar
.main.writing .score-host {
    isolation: isolate;
    // Room for the favorites of the writing bar, on the left side
    margin-left: 52px;
}

// Over the score, so its size can change without moving it
.song-header {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    // Under the rehearsal bar, whose panels can be as tall as the screen
    z-index: 1002;
    background: var(--canvas);

    .compact-only {
        display: none;
    }
    // Below the header, whatever its size
    > .settings {
        top: calc(100% + 6px);
    }
}

.song-header.compact {
    border-bottom: 1px solid var(--line);
    box-shadow: 0 2px 12px #00000059;
    animation: song-header-in .16s ease-out;

    > .top-bar {
        display: none;
    }
    .heading {
        flex-wrap: nowrap;
        gap: 8px;
        margin-bottom: 0;
        padding: 4px 0;
        border-bottom: 0;
    }
    .names {
        display: flex;
        flex: 1 1 auto;
        align-items: baseline;
        gap: 10px;
        white-space: nowrap;
    }
    h1 {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: 1.1rem;
    }
    h2 {
        flex: 0 1 auto;
        min-width: 0;
        margin: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: .9rem;
    }
    .key-signature {
        flex: none;
        margin: 0;
    }
    .song-actions {
        flex: none;
        flex-wrap: nowrap;
        gap: 2px;

        > * {
            min-width: 40px;
            min-height: 40px;
            padding: 0 8px;
            border-color: transparent;
        }
        span,
        .secondary {
            display: none;
        }
    }
    .compact-only {
        display: inline-flex;
    }
    .back {
        flex: none;
        align-items: center;
        justify-content: center;
        min-width: 40px;
        min-height: 40px;
        margin-left: -8px;
        color: var(--ink);
        border-radius: 3px;

        &:hover {
            background: var(--raised);
        }
    }
}

// Writing, the bar sticks right under it: sliding in would show the page between both
.song-header.compact.writing {
    animation: none;
}

@keyframes song-header-in {
    from {
        transform: translateY(-100%);
    }
}

@media (max-width: 680px) {
    .song-header.compact h2 {
        display: none;
    }
}

.heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 32px;
    margin: 0 var(--gutter) 14px;
    padding: 12px 0;
    border-bottom: 2px solid var(--ink);
}

.names {
    flex: 1 1 340px;
    min-width: 0;
}

h1 {
    margin: 0;
    font-size: clamp(1.6rem, 2.6vw, 2.2rem);
    font-weight: 750;
    line-height: 1.1;
}

h2 {
    margin: 4px 0 0;
    font-size: 1rem;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--muted);

    a {
        color: inherit;
        text-decoration: underline;
        text-underline-offset: 3px;
    }
}

.song-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;

    > * {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-width: 44px;
        min-height: 44px;
        padding: 0 12px;
        border: 1px solid var(--edge);
        border-radius: 3px;
        background: none;
        color: var(--ink);

        &:hover {
            background: var(--raised);
        }
    }

    @media (max-width: 680px) {
        span {
            display: none;
        }
    }
}

.key-signature {
    margin-top: 6px;
}

.count-in-display {
    position: fixed;
    bottom: calc(var(--bar-height) + var(--center-bottom, 20px));
    left: 50%;
    transform: translateX(-50%);
    z-index: 1002;
    padding: 10px 22px;
    border-radius: 3px;
    background-color: #141414;
    color: white;
    text-align: center;
    max-width: 95vw;
    pointer-events: none;

    .beat {
        display: inline-block;
        min-width: 1.4em;
        font-size: 44px;
        font-weight: bold;
        line-height: 1;

        &.accent {
            text-decoration: underline;
        }
    }

    .bar,
    .duration {
        margin-left: 18px;
    }
}

// On the side that the corner leaves free
.notices {
    position: fixed;
    bottom: calc(var(--bar-height) + var(--notices-bottom, 16px));
    left: var(--notices-left, 16px);
    z-index: 1002;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    max-width: min(420px, calc(100vw - 32px));
    pointer-events: none;

    > * {
        pointer-events: auto;
    }
}

.click-notice,
.media-problem {
    padding: 10px 16px;
    border-radius: 3px;
    background-color: #141414;
    color: white;
}

.media-problem {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    border: 1px solid #d9a441;

    span {
        flex-basis: 100%;
    }

    .btn {
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
    }
}

.follow-button {
    --bs-btn-color: var(--canvas);
    --bs-btn-bg: var(--ink);
    --bs-btn-border-color: var(--ink);
    --bs-btn-hover-color: var(--canvas);
    --bs-btn-hover-bg: var(--ink);
    --bs-btn-hover-border-color: var(--ink);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px 8px 12px;
    border-radius: 999px;
    font-weight: 700;
    box-shadow: 0 6px 18px rgba(0, 0, 0, .3);

    svg {
        color: var(--mark);
        font-size: 1.1em;
    }
}

.audio-list {
    padding: 12px 16px 16px;

    .item {
        display: block;
        width: 100%;
        margin-bottom: 2px;
        padding: 12px;
        border: 0;
        background: var(--raised);
        color: var(--ink);
        text-align: left;

        &:hover {
            background: var(--edge);
        }
        &.active {
            background: var(--accent);
            color: var(--on-accent);
        }
    }
}

/* It is not played or moved while it is heard */
.video-frame.locked {
    cursor: not-allowed;

    :deep(iframe) {
        pointer-events: none;
    }
}

.listen-lock {
    display: flex;
    align-items: center;
    gap: 8px;
    width: min(356px, 100vw);
    padding: 6px 10px;
    background: var(--surface);
    border-top: 2px solid var(--accent);
    font-size: .8rem;
    white-space: normal;

    button {
        flex: none;
        white-space: nowrap;
    }
}

.player-container {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    white-space: nowrap;

    .player:not([hidden]) {
        display: block;
        width: min(356px, 100vw);
        height: var(--video-height);
    }
    :deep(iframe) {
        display: block;
        max-width: 100vw;
    }
    .sync-offset {
        display: flex;
        align-items: center;
        background: var(--surface);
        color: var(--ink);

        input {
            margin: 0 5px;
            max-width: 100px;
        }
    }
    @media (max-width: 680px) {
        .sync-offset {
            display: none;
        }
    }
}
</style>
