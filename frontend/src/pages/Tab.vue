<script>
import {
    ActionBuffer,
    baseURL,
    checkFetch,
    connectSocketIO,
    convertAlphaTexSyncPoint,
    findPreferredTrack,
    generalError,
    getSetting,
    isFirefox,
    releaseWakeLock,
    requestWakeLock,
} from "../app.js";
import { defineComponent } from "vue";
import { BDropdown, BDropdownDivider, BDropdownItem } from "bootstrap-vue-next";
import { notify } from "@kyvg/vue3-notification";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { editSong, recordAccess, serverMode } from "../library/store.ts";
import { openLocal } from "../library/files.ts";
import { isLoggedIn } from "../auth-client.js";
import { getKeySignature } from "../util.ts";
import { clampCountInBars, countIn, planCountIn, resolveCountInBars, setCountInLevel } from "../count-in.ts";
import { setupSelection } from "../selection.ts";
import { BarMap, moveLoopEdge, readBarMap } from "../practice/bar-map.ts";
import { drumLegend, instrument, loadLinearMidi, routeProblems, scoreWarnings, techniques } from "../practice/score-view.ts";
import { delayCursor, getAudioLatency, setAudioLatency } from "../practice/cursor-delay.ts";
import { setupFollowCursor } from "../practice/follow-cursor.ts";
import { getMasterVolume, Mixer, setMasterVolume } from "../practice/mixer.ts";
import { isTextField, resolveShortcut } from "../practice/shortcuts.ts";
import { clampSpeed, effectiveBpm, formatNumber, NORMAL_SPEED, stepBpm } from "../practice/speed.ts";
import { sendMix, useSynthWorker } from "../practice/synth.ts";
import { Transport } from "../practice/transport.ts";
import NumberField from "../components/NumberField.vue";
import PracticePanel from "../components/PracticePanel.vue";
import TrackMixer from "../components/TrackMixer.vue";

const alphaTab = await import("@coderline/alphatab");
const { ScrollMode, StaveProfile, synth: { PlayerState } } = alphaTab;
useSynthWorker(alphaTab);

const speedActionBuffer = new ActionBuffer(1000);
/** Two clicks on the same beat within this time start playback there */
const DOUBLE_CLICK_MS = 400;

const syncOffsetYoutubeActionBuffer = new ActionBuffer(200);
const syncOffsetAudioActionBuffer = new ActionBuffer(200);

export default defineComponent({
    /**
     * @type {SocketIOClient.Socket}
     */
    socket: null,

    /**
     * @type {alphaTab.AlphaTabApi}
     */
    api: null,

    audioHandler: null,

    alphaTabYoutubeHandler: null,

    youtubePlayer: null,

    /** @type {Transport} */
    transport: null,

    followCursor: null,

    undoCursorDelay: null,

    components: { NumberField, PracticePanel, TrackMixer, FontAwesomeIcon, BDropdownDivider, BDropdownItem, BDropdown },
    emits: ["setFixedHeader"],
    data() {
        return {
            isLoggedIn: false, serverMode, cueName: "", pendingRange: null,
            title: "",
            artist: "",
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
            scoreWarnings: [],
            showTrackList: false,
            showAudioList: false,
            tab: {},
            playing: false,
            countInSettings: { enabled: false, bars: 1, lapMode: "same", lapBars: 1, subdivide: false },
            enableMetronome: false,
            isCountingIn: false,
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
            showPractice: false,
            enableBackingTrack: true,
            isLooping: false,
            speed: NORMAL_SPEED,
            speedText: formatNumber(NORMAL_SPEED),
            ready: false,
            selectedTrack: 0,
            mixer: new Mixer(),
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
            toolbarAutoHide: false,
            isInitializingAudio: false, // Flag to prevent sync point clearing during audio init
        };
    },
    computed: {
        animatedCursor() {
            return this.setting.cursor === "animated" || this.setting.scrollMode === ScrollMode.Smooth;
        },

        /** Selected bars, zero-based and both included */
        loopBars() {
            return this.playbackRange ? this.getBarMap().barsOf(this.playbackRange) : null;
        },

        currentSection() {
            return this.sections.findLast((section) => section.index <= this.cursor.bar)?.index ?? "";
        },

        writtenTempo() {
            return formatNumber(this.cursor.bpm);
        },

        practiceTempo() {
            return formatNumber(effectiveBpm(this.cursor.bpm, clampSpeed(this.speed)));
        },

        countInPreview() {
            const { enabled, bars, subdivide } = this.countInSettings;
            return enabled ? planCountIn(bars, { ...this.cursor, speed: clampSpeed(this.speed) / 100 }, subdivide) : null;
        },

        /** Why the synthesizer-only options are off, empty when they work */
        synthOnlyReason() {
            if (this.currentAudio === "synth") {
                return "";
            }
            const source = this.currentAudio.startsWith("youtube-") ? "a video" : this.currentAudio === "none" ? "the audio muted" : "a recording";
            return `Not available with ${source}. Choose Synth in the Audio list to use it.`;
        },

        soundingPreset() {
            const track = this.tracks[this.selectedTrack];
            if (!track || !this.presets.length) return this.fontStatus;
            const bank = track.drums ? 128 : 0;
            const preset = this.presets.find(p => p.bank === bank && p.presetNumber === track.program);
            const fallback = track.drums && this.presets.find(p => p.bank === bank && p.presetNumber === 0);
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
        async simpleSyncSecond(newVal, oldVal) {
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
                this.api.player.output.handler = this.alphaTabYoutubeHandler;
                syncOffsetYoutubeActionBuffer.run(() => {
                    if (oldVal !== -1) {
                        this.saveYoutube();
                    }
                });
            } else {
                this.api.player.output.handler = this.audioHandler;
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

            // Hide the cursor when playing
            if (this.setting.cursor === "invisible" || this.setting.cursor === "bar") {
                const cursor = document.querySelector(".at-cursor-beat");
                if (cursor) {
                    if (this.playing) {
                        console.log("Hide cursor");
                        cursor.classList.add("invisible");
                    } else {
                        console.log("Show cursor");
                        cursor.classList.remove("invisible");
                    }
                }
            }

            // Show the bar cursor if enabled
            if (this.setting.cursor === "bar") {
                const barCursor = document.querySelector(".at-cursor-bar");
                if (barCursor) {
                    barCursor.classList.add("enable");
                }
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

            this.setConfig("speed", speed);
            // Rate limit the speed change action
            speedActionBuffer.run(() => {
                if (!this.api) {
                    return;
                }
                this.api.playbackSpeed = speed / 100;
            });
        },

        // Typed by the user. The value is only tidied up when leaving the field.
        speedText(text) {
            if (String(text) !== formatNumber(this.speed)) {
                this.speed = clampSpeed(text);
            }
        },

        // Switch Audio Source
        async currentAudio() {
            console.log("Switching audio to:", this.currentAudio);

            if (!this.api) {
                return;
            }

            this.applyLooping();

            // Save the playback range before switching audio source.
            const range = this.api.playbackRange;
            if (range) {
                this.savedPlaybackRange = { startTick: range.startTick, endTick: range.endTick };
            }

            this.applyLevels();
            if (!this.currentAudio.startsWith("audio-")) this.$refs.audioPlayer?.pause();

            if (this.currentAudio === "synth") {
                await this.initSynth();
            } else if (this.currentAudio === "backingTrack") {
                this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledBackingTrack;
                this.api.updateSettings();
                this.pause();
            } else if (this.currentAudio.startsWith("youtube-")) {
                const videoID = this.currentAudio.substring(8);
                await this.initYoutube(videoID);
            } else if (this.currentAudio.startsWith("audio-")) {
                const filename = this.currentAudio.substring(6);
                await this.initAudio(filename);
            } else if (this.currentAudio === "none") {
                // Workaround: alphaTab.PlayerMode.Disabled is not working, so just mute the volume.
                // applyLevels() does it.
                this.pause();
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
        this.isLoggedIn = await isLoggedIn();
        this.setting = getSetting();
        this.toolbarHidden = this.setting.toolbarAutoHide;
        this.tabID = this.$route.params.id;
        const urlParams = new URLSearchParams(window.location.search);

        try {
            if (!serverMode) {
                const local = await openLocal(this.tabID);
                if (this._isLeaving) return local.dispose();
                this.tab = local.tab;
                this.audioList = local.audioList;
                this.youtubeList = local.youtubeList;
                this.dispose = local.dispose;
                this.scoreURL = URL.createObjectURL(local.score);
                this.pendingRange = this.tab.practice.range;
                this.masterVolume = this.getConfig("masterVolume", this.masterVolume);
                await recordAccess(this.tabID);
            }
            // Override trackID if provided in URL
            const trackParam = urlParams.get("track");
            if (trackParam) {
                const id = parseInt(trackParam);
                if (!isNaN(id)) {
                    this.setConfig("trackID", id);
                }
            }

            // Override audio source if provided in URL
            const audioParam = urlParams.get("audio");
            if (audioParam) {
                this.setConfig("audio", audioParam);
            }

            const trackID = this.getConfig("trackID", -1);

            // Load the AlphaTab
            await this.load(trackID);

            window.addEventListener("keydown", this.keyEvents);

            // Warm up the audio device on first interaction
            window.addEventListener("pointerdown", this.keepAudioDeviceAwake, { once: true });

            // Close open lists when clicking outside
            this._onDocumentClick = (e) => {
                try {
                    // Track list
                    if (this.showTrackList) {
                        const sel = this.$refs.trackSelector;
                        const list = this.$refs.trackList.$el;
                        if (!sel.contains(e.target) && !list.contains(e.target)) {
                            this.showTrackList = false;
                        }
                    }

                    // Audio list
                    if (this.showAudioList) {
                        const sel = this.$refs.audioSelector;
                        const list = this.$refs.audioList;
                        if (!sel.contains(e.target) && !list.contains(e.target)) {
                            this.showAudioList = false;
                        }
                    }
                } catch (err) {
                    console.error(err);
                }
            };
            window.addEventListener("click", this._onDocumentClick);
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
    beforeUnmount() {
        console.log("Before unmount");
        this._isLeaving = true;
        this.destroyContainer();
        this.dispose?.();
        if (this.scoreURL) URL.revokeObjectURL(this.scoreURL);
        window.removeEventListener("keydown", this.keyEvents);
        window.removeEventListener("pointerdown", this.keepAudioDeviceAwake);
        this.closeKeepAwakeContext();

        if (this._onDocumentClick) {
            window.removeEventListener("click", this._onDocumentClick);
            this._onDocumentClick = undefined;
        }

        this.socket?.disconnect();
        this.youtubePlayer?.destroy();
        clearInterval(this.youtubeTimer);
    },
    methods: {
        async load(trackID) {
            if (this.api) {
                this.destroyContainer();
            }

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
            if (this.synthOnlyReason) {
                notify({ type: "warn", title: "Metronome", text: this.synthOnlyReason });
                return;
            }
            this.enableMetronome = !this.enableMetronome;
        },

        /**
         * Turn the loop on or off. Without a selection it starts with the
         * current bar. Turning it off lets the music go on past the selection.
         */
        toggleLoop() {
            if (!this.api || !this.ready) {
                return;
            }
            this.isLooping = !this.isLooping;
            if (!this.isLooping) {
                this.selectionController.clearBars();
            } else if (!this.api.playbackRange) {
                const bar = this.getBarMap().at(this.api.tickPosition);
                if (bar) {
                    this.selectionController.setBars({ from: bar.index, to: bar.index });
                }
            }
        },

        /** Selected bars right now. `loopBars` is updated later, and keys can come faster. */
        currentLoopBars() {
            const range = this.api?.playbackRange;
            return range ? this.getBarMap().barsOf(range) : null;
        },

        /**
         * @param {"from" | "to"} edge
         * @param {number} bar Zero-based bar
         */
        setLoopEdge(edge, bar) {
            const bars = this.currentLoopBars();
            if (bars) {
                // Before playing, the start follows the loop
                this.selectionController.setBars(moveLoopEdge(bars, edge, bar, this.barCount), this.transport.state !== "ready");
            }
        },

        stepLoopEdge(edge, delta) {
            this.setLoopEdge(edge, this.currentLoopBars()?.[edge] + delta);
        },

        updateSections(map) {
            this.sections = map.sections();
            for (const cue of this.tab.cues ?? []) {
                if (cue.bar < map.barCount) this.sections.push({ index: cue.bar, name: cue.label });
            }
            this.sections.sort((a, b) => a.index - b.index);
        },
        async saveCues(cues) {
            try {
                await editSong(this.tabID, data => data.cues = cues);
                this.tab.cues = cues;
                this.cueName = "";
                this.updateSections(this.getBarMap());
            } catch (error) {
                generalError(error);
            }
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
            this.api.tickPosition = tick;
            this.transport.moved();
            this.updateCursorInfo(tick);
        },

        returnToStart() {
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
            this.speedText = formatNumber(this.speed);
        },

        tidySpeedText() {
            if (String(this.speedText) !== formatNumber(this.speed)) {
                this.setSpeed(this.speedText);
            }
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
                extendLoop: () => this.stepLoopEdge("to", 1),
                shortenLoop: () => this.stepLoopEdge("to", -1),
                extendLoopStart: () => this.stepLoopEdge("from", -1),
                shortenLoopStart: () => this.stepLoopEdge("from", 1),
                toggleCountIn: () => this.toggleCountIn(),
                toggleMetronome: () => this.toggleMetronome(),
                faster: () => this.stepTempo(1),
                slower: () => this.stepTempo(-1),
                follow: () => this.resumeFollow(),
                escape: () => {
                    if (this.isCountingIn) {
                        this.pause();
                    } else {
                        this.closeAllList();
                    }
                },
            };
            actions[action]?.();
        },

        /** A click must not take the focus: the next Space would press the button again. */
        keepFocus(e) {
            if (e.target.closest("button")) {
                e.preventDefault();
                if (isTextField(document.activeElement)) {
                    document.activeElement.blur();
                }
            }
        },

        playPause() {
            if (!this.api || !this.ready) {
                return;
            }
            this.transport.toggle();
        },

        play() {
            if (!this.api || !this.ready) {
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
            return this.currentAudio === "none" ? { initial: 0, lap: 0 } : resolveCountInBars(this.countInSettings);
        },

        createTransport() {
            return new Transport(
                {
                    prepare: () => {
                        this.keepAudioDeviceAwake();
                        this.api.settings.player.scrollMode = this.scrollMode;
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
                        this.api.play();
                    },
                    pause: () => this.api.pause(),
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
                    this.isCountingIn = state === "counting";
                    this.playing = state === "counting" || state === "playing";
                },
            );
        },

        playCountIn(bars, from, onFinished) {
            const map = this.getBarMap();
            const bar = map.at(from);
            const plan = planCountIn(
                bars,
                { numerator: bar?.numerator ?? 4, denominator: bar?.denominator ?? 4, bpm: map.tempoAt(from), speed: clampSpeed(this.speed) / 100 },
                this.countInSettings.subdivide,
            );
            const show = (bar, beat) => {
                this.countInProgress = { bar, bars, beat, beatsPerBar: plan.beatsPerBar, durationMs: plan.durationMs };
            };
            show(1, 1);
            countIn.cancel();
            countIn.start(plan, {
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
                    if (range) this.selectionController.setBars(range);
                    if (next) this.api.tickPosition = next.start + position - bar.start;
                }
                this.api.isLooping = this.isLooping && this.getCountInBars().lap === 0;
            }
        },

        /** Changes what is heard, not the score. Drum keys are sounds, not pitches. */
        applyTranspose() {
            const tracks = this.api.score.tracks.filter((track) => !track.staves.some((staff) => staff.isPercussion));
            this.api.changeTrackTranspositionPitch(tracks, this.transpose);
        },

        applyMix() {
            sendMix(this.api, this.mixer.output());
            this.applyLevels();
        },

        /** Levels that do not belong to a track. A video keeps the volume of its own player. */
        applyLevels() {
            const master = this.isMasterMuted || this.currentAudio === "none" ? 0 : this.masterVolume / 100;
            const metronome = this.mixer.metronome / 100;
            this.api.masterVolume = master;
            this.api.metronomeVolume = this.enableMetronome ? metronome : 0;
            setCountInLevel(master * metronome);
        },

        changeMix() {
            this.applyMix();
            this.setConfig("mix", this.mixer.save());
        },

        setMaster(value) {
            this.masterVolume = setMasterVolume(value);
            if (!serverMode) this.setConfig("masterVolume", this.masterVolume);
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
            if (!this.api || !this.ready) {
                return false;
            }

            const playbackRange = this.api.playbackRange;
            if (!playbackRange) {
                return false;
            }

            this.api.tickPosition = playbackRange.startTick;
            this.transport.restart();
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

        /**
         * If a playback range is highlighted, move the cursor to its start.
         * Switching audio sources re-creates the player / external element at
         * position 0, which drags the cursor back to the first bar.
         */
        seekToHighlightedRangeStart() {
            const range = this.api?.playbackRange;
            if (range) {
                this.api.tickPosition = range.startTick;
            }
        },

        /**
         * Play from the first bar containing notes in the current track
         * If offset is provided, play from the first bar containing notes after the offset bar
         */
        playFromFirstBarContainingNotes(offset = 0) {
            if (!this.api || !this.ready) {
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

            this.transport.restart();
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

                let displayResources = {
                    tablatureFont: "bold 14px Arial",
                    barNumberColor: "#6D6D6D",
                };

                if (this.setting.scoreColor === "dark") {
                    displayResources = {
                        ...displayResources,
                        staffLineColor: "#6D6D6D",
                        barSeparatorColor: "#6D6D6D",
                        mainGlyphColor: "#A4A4A4",
                        secondaryGlyphColor: "#A4A4A4",
                        scoreInfoColor: "#A3A3A3",
                        barNumberColor: "#6D6D6D",
                    };
                }

                let layoutMode = undefined;

                if (this.setting.scoreStyle === "horizontal-tab") {
                    layoutMode = alphaTab.LayoutMode.Horizontal;
                    this.$emit("setFixedHeader", true);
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
                        enableAnimatedBeatCursor: this.animatedCursor,
                        enableUserInteraction: true,
                        soundFont: "/soundfont/sonivox.sf2",
                        // Avoid initial scroll jump in scroll mode, which make it unable to see the title
                        scrollMode: ScrollMode.Off,
                        scrollOffsetY: -50,
                        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
                    },
                    display: {
                        staveProfile: this.getStaveProfile(),
                        resources: displayResources,
                        layoutMode,
                        // 0 means as many as fit
                        barsPerRow: this.setting.barsPerRow || -1,
                        scale: this.setting.scale,
                    },
                });

                // Exposing api to window for debugging
                window.api = this.api;

                // Custom selection handles + "click keeps the selection" behavior
                this.selectionController = setupSelection(this.$refs.bassTabContainer, this.api, () => this.getBarMap());

                this.transport = this.createTransport();
                this.applyLatency();
                this.isFollowing = true;
                this.followCursor = setupFollowCursor(this.api, () => this.playing, (isFollowing) => {
                    this.isFollowing = isFollowing;
                });

                this.api.playerPositionChanged.on((e) => this.updateCursorInfo(e.currentTick));

                // When the pause is confirmed, alphaTab goes back to the last beat
                this.api.playerStateChanged.on((e) => {
                    if (e.state === PlayerState.Paused && this.seekAfterPause !== null) {
                        this.api.tickPosition = this.seekAfterPause;
                        this.seekAfterPause = null;
                    }
                });

                // Used for showing/hiding the "Restart" button
                this.api.playbackRangeChanged.on(() => {
                    this.playbackRange = this.api.playbackRange;
                    if (!serverMode && this.ready && !this.savedPlaybackRange && !this.pendingRange) {
                        this.setConfig("range", this.currentLoopBars());
                    }
                });

                // Restore the saved playback range once the new player is ready.
                // A source switch also resets the cursor to the first bar, so
                // put it back at the highlighted range start as well. Only do
                // this right after a source switch (while the range is saved),
                // and on a later tick once the re-initialized player settles.
                this.api.soundFontLoaded.on(() => this.fontStatus = "Sonivox loaded");
                this.api.player?.instance?.worker?.addEventListener("message", ({ data }) => {
                    if (data.cmd === "mytabs.presets") this.presets = data.presets;
                });
                this.api.player?.soundFontLoadFailed.on(() => {
                    this.fontStatus = "SoundFont unavailable";
                    notify({ type: "error", text: "Cannot load Sonivox. Choose another audio source." });
                });
                this.api.playerReady.on(() => {
                    const map = this.getBarMap();
                    if (!this.linearMidi) {
                        this.writtenRoute = map.bars.some((bar, i) => bar.index !== i) ?
                            map.bars.map(bar => bar.index + 1).join(" → ") : "";
                    }
                    this.barCount = map.barCount;
                    this.updateSections(map);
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
                        this.selectionController.setBars(range);
                    }
                    this.pendingRange = null;
                    this.restorePlaybackRange();
                    if (this.savedPlaybackRange) {
                        setTimeout(() => this.seekToHighlightedRangeStart(), 0);
                    }
                });

                // Clicking on the score seeks. When already playing with count-in
                // enabled, restart from the clicked beat with a count-in. A double
                // click starts playing there.
                this.api.beatMouseDown.on((beat) => {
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
                    if (this.playing || isDoubleClick) {
                        this.transport.restart();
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
                    console.log("Score loaded");
                    this.scoreWarnings = [...routeProblems(score), ...scoreWarnings(score)];

                    this.applyColors(score);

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

                    this.api.renderTracks([this.api.score.tracks[trackID]]);

                    // Always show tempo automation on the master bar
                    if (api.score.masterBars.length > 0 && api.score.masterBars[0].tempoAutomations.length > 0) {
                        api.score.masterBars[0].tempoAutomations[0].isVisible = true;
                    }

                    // Get key signature
                    const firstBar = this.api.score.tracks[trackID].staves[0].bars[0];
                    this.keySignature = getKeySignature(firstBar);

                    // Set Audio source
                    this.currentAudio = this.getConfig("audio", "synth");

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
                    const savedCountIn = this.getConfig("countIn", {});
                    this.countInSettings = {
                        enabled: this.getConfig("enableCountIn", false),
                        bars: clampCountInBars(savedCountIn.bars ?? 1),
                        lapMode: ["none", "same", "custom"].includes(savedCountIn.lapMode) ? savedCountIn.lapMode : "same",
                        lapBars: clampCountInBars(savedCountIn.lapBars ?? 1),
                        subdivide: savedCountIn.subdivide === true,
                    };
                    this.transpose = this.getConfig("transpose", 0);

                    // Looping
                    this.isLooping = this.getConfig("isLooping", false);

                    // Speed
                    this.setSpeed(this.getConfig("speed", NORMAL_SPEED));

                    // Scroll Mode
                    // Force Smooth from horizontal tab
                    if (this.setting.scoreStyle === "horizontal-tab") {
                        this.scrollMode = ScrollMode.Smooth;
                    } else {
                        this.scrollMode = this.setting.scrollMode;
                    }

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
                            drums: track.staves.some(s => s.isPercussion),
                            instrument: instrument(track),
                            id: track.index,
                            name,
                            program: track.playbackInfo.program,
                        });
                    });

                    this.selectedTrack = trackID;

                    this.enableBackingTrack = this.hasBackingTrack();

                    this.ready = true;
                    resolve(trackID);
                });

                this.api.playerFinished.on(() => {
                    this.transport.finished(this.isLooping);
                });
            });
        },

        destroyContainer() {
            // Not through the transport: the player is going away
            countIn.cancel();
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
                    console.log(this.setting.noteColor, staff.stringTuning.tunings.length);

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
                                if (this.setting.noteColor !== "none") {
                                    for (const note of beat.notes) {
                                        note.style = new alphaTab.model.NoteStyle();
                                        note.style.colors.set(alphaTab.model.NoteSubElement.GuitarTabFretNumber, stringColors[note.string]);
                                    }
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

            const audioPlayer = this.$refs.audioPlayer;

            // Init the audio handler if not exists
            if (!this.audioHandler) {
                this.audioHandler = {
                    get backingTrackDuration() {
                        const duration = audioPlayer.duration;
                        return Number.isFinite(duration) ? duration * 1000 : 0;
                    },
                    get playbackRate() {
                        return audioPlayer.playbackRate;
                    },
                    set playbackRate(value) {
                        audioPlayer.playbackRate = value;
                    },
                    get masterVolume() {
                        return audioPlayer.volume;
                    },
                    set masterVolume(value) {
                        audioPlayer.volume = value;
                    },
                    seekTo(time) {
                        audioPlayer.currentTime = time / 1000;
                    },
                    play() {
                        audioPlayer.play();
                    },
                    pause() {
                        audioPlayer.pause();
                    },
                };

                let updateTimer = 0;
                const onTimeUpdate = () => {
                    // Synth output lacks updatePosition during source switches
                    this.api?.player?.output?.updatePosition?.(
                        audioPlayer.currentTime * 1000,
                    );
                };

                audioPlayer.addEventListener("timeupdate", onTimeUpdate);
                audioPlayer.addEventListener("seeked", onTimeUpdate);
                audioPlayer.addEventListener("play", () => {
                    window.clearInterval(updateTimer);
                    this.transport?.mediaPlaying();
                    this.api?.play();
                    updateTimer = window.setInterval(onTimeUpdate, 50);
                });

                // state updates
                audioPlayer.addEventListener("pause", () => {
                    // If the audio ended, the "pause" event will also be triggered
                    // Ignore this, because we have "ended" event to handle it
                    if (audioPlayer.ended) {
                        return;
                    }

                    // Already playing again when the event arrives
                    if (!audioPlayer.paused) {
                        return;
                    }

                    // Ignore the pause caused by restarting with a count-in,
                    // otherwise it would cancel the pending count-in playback.
                    if (this.isCountingIn) {
                        return;
                    }

                    console.log("[audioPlayer] paused");
                    this.transport?.mediaPaused();
                    this.api?.pause();
                    window.clearInterval(updateTimer);
                });
                audioPlayer.addEventListener("ended", () => {
                    console.log("[audioPlayer] ended");

                    if (!this.api || !this.transport) {
                        return;
                    }

                    // The recording may end before the loop does
                    if (this.isLooping && this.getCountInBars().lap === 0) {
                        this.api.tickPosition = this.api.playbackRange?.startTick ?? 0;
                        audioPlayer.play();
                        return;
                    }
                    this.transport.finished(this.isLooping);
                    if (!this.isLooping) {
                        this.api.pause();
                        window.clearInterval(updateTimer);
                    }
                });
                audioPlayer.addEventListener("ratechange", () => {
                    this.api.playbackSpeed = audioPlayer.playbackRate;
                });
            }

            // Bug? If change to EnabledExternalMedia, and this.api.updateSettings(), this sync point can not be applied correctly.
            // So it must change to EnabledSynthesizer first, then change to EnabledExternalMedia
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
            this.api.updateSettings();

            let found = false;
            let syncMethod = null;
            let syncData = null;

            // Get offset from audioList
            for (const audio of this.audioList) {
                if (audio.filename === filename) {
                    this.audio = audio;
                    syncMethod = audio.syncMethod;
                    syncData = audio.syncMethod === "advanced" ? audio.advancedSync : audio.simpleSync;

                    if (audio.syncMethod === "advanced") {
                        this.advancedSync(audio.advancedSync);
                    } else {
                        this.simpleSync(audio.simpleSync);
                    }
                    found = true;
                    break;
                }
            }

            // Probably provided an audio file not in the list, switch to synth
            if (!found) {
                this.isInitializingAudio = false;
                notify({
                    type: "error",
                    title: "Error",
                    text: "Audio file not found, fallback to synth.",
                });
                this.currentAudio = "synth";
                return;
            }

            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
            this.api.updateSettings();

            this.api.player.output.handler = this.audioHandler;
            this.applyLevels();

            const path = this.audio.url ?? baseURL + `/api/tab/${this.tabID}/audio/${encodeURIComponent(filename)}`;

            audioPlayer.src = path;
            audioPlayer.load();
            audioPlayer.playbackRate = this.api.playbackSpeed;

            // Switching in an external audio element resets it to position 0,
            // which drags the cursor to the first bar. If a playback range is
            // highlighted, seek the cursor back to its start once the audio is
            // actually loaded (earlier seeks are ignored by the element).
            audioPlayer.addEventListener("loadeddata", () => this.seekToHighlightedRangeStart(), { once: true });
            audioPlayer.addEventListener("canplay", () => this.seekToHighlightedRangeStart(), { once: true });
            if (audioPlayer.readyState >= 1) {
                this.seekToHighlightedRangeStart();
            }

            this.pause();

            // Re-apply sync points after pause() completes (pause triggers playing watcher which calls updateSettings)
            await this.$nextTick();
            if (syncMethod === "advanced") {
                this.advancedSync(syncData);
            } else {
                this.simpleSync(syncData);
            }

            this.isInitializingAudio = false;
        },

        async initYoutube(videoID) {
            this.isInitializingAudio = true;
            this.closeAllList();

            if (!this.youtubePlayer) {
                try {
                    await this.initYoutubePlayer();
                } catch (error) {
                    this.isInitializingAudio = false;
                    this.currentAudio = "synth";
                    generalError(error);
                    return;
                }
            }

            // Bug? If change to EnabledExternalMedia, and this.api.updateSettings(), this sync point can not be applied correctly.
            // So it must change to EnabledSynthesizer first, then change to EnabledExternalMedia
            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
            this.api.updateSettings();

            let found = false;
            let syncMethod = null;
            let syncData = null;

            // Get offset from youtubeList
            for (const yt of this.youtubeList) {
                if (yt.videoID === videoID) {
                    this.youtube = yt;
                    syncMethod = yt.syncMethod;
                    syncData = yt.syncMethod === "advanced" ? yt.advancedSync : yt.simpleSync;

                    if (yt.syncMethod === "advanced") {
                        this.advancedSync(yt.advancedSync);
                    } else {
                        this.simpleSync(yt.simpleSync);
                    }
                    found = true;
                    break;
                }
            }

            // Probably provided a video ID not in the list, switch to synth
            if (!found) {
                this.isInitializingAudio = false;
                notify({
                    type: "error",
                    title: "Error",
                    text: "YouTube video not found, fallback to synth.",
                });
                this.currentAudio = "synth";
                return;
            }

            this.api.settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
            this.api.updateSettings();

            this.api.player.output.handler = this.alphaTabYoutubeHandler;
            this.youtubePlayer.cueVideoById(videoID);
            this.youtubePlayer.setPlaybackRate(this.api.playbackSpeed);
            this.pause();

            // Re-apply sync points after pause() completes (pause triggers playing watcher which calls updateSettings)
            await this.$nextTick();
            if (syncMethod === "advanced") {
                this.advancedSync(syncData);
            } else {
                this.simpleSync(syncData);
            }

            this.isInitializingAudio = false;
        },

        async initYoutubePlayer() {
            const unavailable = new Error("YouTube unavailable. Switching to Synth.");
            const timeout = Promise.withResolvers();
            const ytWarning = setTimeout(() => timeout.reject(unavailable), 15000);

            this.$refs.youtube.innerHTML = "";

            const isScriptLoaded = typeof YT !== "undefined";
            console.log("isScriptLoaded:", isScriptLoaded);

            // Create playerElement inside this.$refs.youtube
            const playerElement = document.createElement("div");
            this.$refs.youtube.appendChild(playerElement);

            if (!isScriptLoaded) {
                const tag = document.createElement("script");
                tag.src = "https://www.youtube.com/player_api";
                const firstScriptTag = document.getElementsByTagName("script")[0];
                firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
                console.log("Loading YouTube API");

                const youtubeApiReady = Promise.withResolvers();
                window.onYouTubePlayerAPIReady = youtubeApiReady.resolve;
                tag.onerror = () => youtubeApiReady.reject(unavailable);
                try {
                    await Promise.race([youtubeApiReady.promise, timeout.promise]);
                } catch (error) {
                    clearTimeout(ytWarning);
                    tag.remove();
                    throw error;
                }
                console.log("YouTube API ready");

                // Now Youtube Script is loaded
                // The YT object is now available globally, even if vue route changed. Be careful.
            } else {
                console.log("YouTube API already loaded");
            }

            const youtubePlayerReady = Promise.withResolvers();
            this.youtubeTimer = 0;
            const player = new YT.Player(playerElement, {
                height: "180",
                width: "320",
                //videoId: videoID,
                playerVars: { "autoplay": 0 }, // we do not want autoplay
                events: {
                    "onReady": (e) => {
                        youtubePlayerReady.resolve();
                    },

                    // when the player state changes we update alphatab accordingly.
                    "onStateChange": (e) => {
                        //
                        switch (e.data) {
                            case YT.PlayerState.PLAYING:
                                this.youtubeTimer = window.setInterval(() => {
                                    this.api?.player?.output?.updatePosition?.(player.getCurrentTime() * 1000);
                                }, 50);
                                this.transport?.mediaPlaying();
                                this.api?.play();
                                break;
                            case YT.PlayerState.ENDED:
                                window.clearInterval(this.youtubeTimer);
                                this.transport?.finished(false);
                                this.api?.stop();
                                break;
                            case YT.PlayerState.PAUSED:
                                window.clearInterval(this.youtubeTimer);
                                // Ignore the pause caused by restarting with a count-in,
                                // otherwise it would cancel the pending count-in playback.
                                if (this.isCountingIn) {
                                    break;
                                }
                                this.transport?.mediaPaused();
                                this.api?.pause();
                                break;
                            default:
                                break;
                        }
                    },
                    "onPlaybackRateChange": (e) => {
                        this.api.playbackSpeed = e.data;
                    },
                    "onError": (e) => {
                        youtubePlayerReady.reject(e);
                    },
                },
            });

            try {
                await Promise.race([youtubePlayerReady.promise, timeout.promise]);
            } catch (error) {
                player.destroy();
                throw error;
            } finally {
                clearTimeout(ytWarning);
            }
            console.log("YouTube Player ready");

            let initialSeek = -1;
            let isSilenced = false;
            const alphaTabYoutubeHandler = {
                get backingTrackDuration() {
                    return player.getDuration() * 1000;
                },
                get playbackRate() {
                    console.log("Get playback rate:", player.getPlaybackRate());
                    return player.getPlaybackRate();
                },
                set playbackRate(value) {
                    console.log("Set playback rate:", value);
                    player.setPlaybackRate(value);
                },
                get masterVolume() {
                    return player.getVolume() / 100;
                },
                // The volume is set in YouTube's own player. Ours only silences it.
                set masterVolume(value) {
                    if ((value === 0) !== isSilenced) {
                        isSilenced = value === 0;
                        isSilenced ? player.mute() : player.unMute();
                    }
                },
                seekTo(time) {
                    if (
                        player.getPlayerState() !== YT.PlayerState.PAUSED &&
                        player.getPlayerState() !== YT.PlayerState.PLAYING
                    ) {
                        initialSeek = time / 1000;
                    } else {
                        player.seekTo(time / 1000);
                    }
                },
                play() {
                    player.playVideo();
                    if (initialSeek >= 0) {
                        player.seekTo(initialSeek);
                        initialSeek = -1;
                    }
                },
                pause() {
                    player.pauseVideo();
                },
            };

            this.youtubePlayer = player;
            this.alphaTabYoutubeHandler = alphaTabYoutubeHandler;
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

        async audioSynth() {
            this.currentAudio = "synth";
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
            this.keyboardStaves = !this.hasStrings && !track.staves.some(s => s.isPercussion) && track.staves.length > 1 ?
                track.staves.filter(s => s.showStandardNotation).length : 0;
            this.api.settings.display.staveProfile = this.hasStrings ? this.getStaveProfile() : StaveProfile.Score;
            this.api.updateSettings();
        },

        updateView(key, value) {
            const track = this.api.score.tracks[this.selectedTrack];
            if (key === "keyboardStaves") {
                track.staves.forEach((staff, i) => staff.showStandardNotation = i < value);
            } else {
                this.setting[key] = value;
                localStorage.setItem("userSetting", JSON.stringify(this.setting));
                this.api.settings.display.scale = this.setting.scale;
                this.api.settings.display.barsPerRow = this.setting.barsPerRow || -1;
                this.overrideHiddenStaves(this.api.score);
            }
            this.applyStaveProfile();
            this.api.renderTracks([track]);
        },

        /** Change the displayed track. The music goes on and the mix stays as it is. */
        changeTrack(trackID) {
            this.selectionController.prepareTrackChange();
            this.selectedTrack = trackID;
            this.applyStaveProfile();
            this.api.renderTracks([this.api.score.tracks[trackID]]);
            this.setConfig("trackID", trackID);

            this.closeAllList();
        },

        showList(type) {
            if (type === "track") {
                this.showTrackList = !this.showTrackList;
                this.showAudioList = false;
                this.showPractice = false;
            } else if (type === "audio") {
                this.showAudioList = !this.showAudioList;
                this.showTrackList = false;
                this.showPractice = false;
            } else if (type === "practice") {
                this.showPractice = !this.showPractice;
                this.showTrackList = false;
                this.showAudioList = false;
            }
        },

        closeAllList() {
            this.showTrackList = false;
            this.showAudioList = false;
            this.showPractice = false;
        },

        edit() {
            this.$router.push(`/tab/${this.tabID}/edit/info`);
        },

        hasBackingTrack() {
            return !!this.api.score.backingTrack;
        },

        setConfig(key, value) {
            if (!serverMode) return this.savePractice({ [key]: value });
            localStorage.setItem(`tab-${this.tabID}-${key}`, JSON.stringify(value));
        },

        savePractice(changes) {
            if (this._isLeaving || !this.tab.practice) return;
            const patch = JSON.parse(JSON.stringify(changes));
            if (Object.keys(patch).every(key => JSON.stringify(this.tab.practice[key]) === JSON.stringify(patch[key]))) return;
            Object.assign(this.tab.practice, patch);
            editSong(this.tabID, data => Object.assign(data.practice, patch)).catch(generalError);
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
                    await editSong(this.tabID, data => {
                        data.youtube.find(y => y.videoID === this.youtube.videoID).simpleSync = this.youtube.simpleSync;
                    });
                    return;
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
                    }),
                });

                await checkFetch(res);
            } catch (e) {
                generalError(e);
            }
        },

        async saveAudio() {
            let res;
            try {
                if (!serverMode) {
                    await editSong(this.tabID, data => {
                        data.media.find(m => m.key === this.audio.key).simpleSync = this.audio.simpleSync;
                    });
                    return;
                }
                res = await fetch(baseURL + `/api/tab/${this.tabID}/audio/${this.audio.filename}`, {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        syncMethod: this.audio.syncMethod,
                        simpleSync: this.audio.simpleSync,
                        advancedSync: this.audio.advancedSync,
                    }),
                });

                await checkFetch(res);
            } catch (e) {
                generalError(e);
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
    <div class="main" :class='{ "light": this.setting.scoreColor === "light" }'>
        <h1>{{ tab.title }}</h1>
        <h2>{{ tab.artist }}</h2>
        <div class="key-signature badge bg-secondary" v-if="keySignature && setting.showKeySignature">
            {{ keySignature }}
        </div>
        <div ref="bassTabContainer" v-pre></div>

        <!-- Just add a margin, don't let youtube player overlay the tab -->
        <div :class='{ "yt-margin": currentAudio.startsWith("youtube-") }'></div>

        <div class="count-in-display" v-if="countInProgress">
            <span class="visually-hidden" role="status">Lead-in: {{ countInProgress.bars }} bars</span>
            <div aria-hidden="true">
                <span class="beat" :class="{ accent: countInProgress.beat === 1 }">{{ countInProgress.beat }}</span>
                <span>of {{ countInProgress.beatsPerBar }}</span>
                <span class="bar">Bar {{ countInProgress.bar }} of {{ countInProgress.bars }}</span>
                <span class="duration">{{ (countInProgress.durationMs / 1000).toFixed(1) }} s</span>
            </div>
            <div class="notice" role="status">{{ countInNotice }}</div>
        </div>

        <button type="button" class="btn btn-primary follow-button" v-if="!isFollowing" @mousedown.prevent @click="resumeFollow()">Follow the cursor</button>

        <dialog ref="scoreView" class="score-view" v-if="ready" @keydown.stop>
            <button type="button" class="btn btn-secondary float-end" @click="$refs.scoreView.close()">Close</button>
            <h4>{{ tracks[selectedTrack].name }}</h4>
            <p>Requested {{ tracks[selectedTrack].instrument }} · Sonivox {{ soundingPreset }}</p>
            <label v-if="hasStrings">Notation
                <select :value="setting.scoreStyle" @change="updateView('scoreStyle', $event.target.value)">
                    <option value="tab">Tablature</option>
                    <option value="score">Staff</option>
                    <option value="score-tab">Both</option>
                    <option value="auto">As written</option>
                    <option value="horizontal-tab">Horizontal tab</option>
                </select>
            </label>
            <label v-if="keyboardStaves">Keyboard staves
                <select :value="keyboardStaves" @change="updateView('keyboardStaves', Number($event.target.value))">
                    <option :value="1">One</option><option :value="2">Two</option>
                </select>
            </label>
            <label>Zoom
                <select :value="setting.scale" @change="updateView('scale', Number($event.target.value))">
                    <option v-for="zoom in [0.5, 0.75, 1, 1.25, 1.5, 2]" :key="zoom" :value="zoom">{{ zoom * 100 }}%</option>
                </select>
            </label>
            <label>Bars per line
                <select :value="setting.barsPerRow" @change="updateView('barsPerRow', Number($event.target.value))">
                    <option :value="0">Automatic</option>
                    <option v-for="n in 8" :key="n" :value="n">{{ n }}</option>
                </select>
            </label>
            <details v-if="!serverMode">
                <summary>Cues</summary>
                <form class="d-flex gap-2 my-2" @submit.prevent="saveCues([...tab.cues, { bar: cursor.bar, label: cueName }])">
                    <input class="form-control" aria-label="Cue name" placeholder="Cue name" maxlength="512" required v-model.trim="cueName">
                    <button class="btn btn-primary" :disabled="!cueName">Add at bar {{ cursor.bar + 1 }}</button>
                </form>
                <div v-for="(cue, index) in tab.cues" :key="index" class="d-flex gap-2 mb-1">
                    <button class="btn btn-secondary" @click="goToSection(cue.bar); $refs.scoreView.close()">{{ cue.bar + 1 }} · {{ cue.label }}</button>
                    <button class="btn btn-outline-danger" @click="saveCues(tab.cues.filter((_, i) => i !== index))">Remove</button>
                </div>
            </details>
            <details v-if="drumHits.length"><summary>Drum legend</summary>
                <div v-for="hit in drumHits" :key="hit">{{ hit }}</div>
            </details>
            <details v-if="writtenRoute"><summary>Written playback order</summary>{{ writtenRoute }}</details>
            <details v-if="scoreWarnings.length"><summary>Score warnings</summary>
                <p v-for="warning in scoreWarnings" :key="warning">{{ warning }}</p>
            </details>
            <details><summary>Technique playback</summary>
                <table><tbody><tr v-for="[name, sound] in techniques" :key="name">
                    <th scope="row">{{ name }}</th><td>{{ sound }}</td>
                </tr></tbody></table>
            </details>
            <p v-if="linearMidi">Rehearsal loop · straight through the selected bars</p>
        </dialog>
        <div class="toolbar" @mousedown="keepFocus" :class='{ "auto-hide": setting.toolbarAutoHide }'>
            <div class="scroll">
                <div class="track-selector selector" ref="trackSelector">
                    <button type="button" class="button" :aria-expanded="showTrackList" title="Tracks and mix" @click='showList("track")'>
                        <span v-if="tracks.length > 0">{{ tracks[selectedTrack].name }}</span>
                        <span v-else>Loading...</span>
                    </button>
                </div>

                <button v-if="ready" type="button" class="btn btn-secondary" @click="$refs.scoreView.showModal()">View</button>
                <div class="audio-selector selector" ref="audioSelector">
                    <button type="button" class="button" :aria-expanded="showAudioList" @click='showList("audio")'>
                        {{ serverMode ? "Audio" : "Media" }}
                    </button>
                </div>

                <select v-if="sections.length > 0" class="form-select section-select" aria-label="Go to section" :value="currentSection"
                    @change="goToSection(Number($event.target.value)); $event.target.value = currentSection; $event.target.blur()">
                    <option value="" disabled>Section</option>
                    <option v-for="section in sections" :key="section.index + section.name" :value="section.index">{{ section.name }}</option>
                </select>

                <button type="button" class="btn btn-secondary" aria-label="Return to the start" title="Return to the start (Backspace)" @click="returnToStart()">
                    <font-awesome-icon :icon='["fas", "backward-step"]' />
                </button>

                <button class="btn btn-warning" @click="playFromHighlightedRange()" v-if="playbackRange">
                    <font-awesome-icon :icon='["fas", "play"]' />
                    Restart
                </button>

                <button class="btn btn-primary" title="Space" @click="playPause" :class="{ active: playing }">
                    <span v-if="!playing">
                        <font-awesome-icon :icon='["fas", "play"]' />
                        Play
                    </span>
                    <span v-else-if="isCountingIn">
                        <font-awesome-icon :icon='["fas", "xmark"]' />
                        Cancel
                    </span>
                    <span v-else>
                        <font-awesome-icon :icon='["fas", "pause"]' />
                        Pause
                    </span>
                </button>
                <button class="btn btn-secondary" title="L" :aria-pressed="isLooping" @click="toggleLoop()" :class="{ active: isLooping }">
                    <font-awesome-icon :icon='["fas", "check"]' v-if="isLooping" />
                    Loop
                </button>
                <div class="loop-bars" v-if="loopBars" role="group" aria-label="Selected bars">
                    <NumberField class="form-control" aria-label="First bar" min="1" :max="loopBars.to + 1" step="1" :value="loopBars.from + 1" @commit='setLoopEdge("from", $event - 1)' />
                    –
                    <NumberField class="form-control" aria-label="Last bar" :min="loopBars.from + 1" :max="barCount" step="1" :value="loopBars.to + 1" @commit='setLoopEdge("to", $event - 1)' />
                </div>
                <button class="btn btn-secondary" title="C" :aria-pressed="countInSettings.enabled" @click="toggleCountIn()" :class="{ active: countInSettings.enabled }">
                    <font-awesome-icon :icon='["fas", "check"]' v-if="countInSettings.enabled" />
                    Count in
                </button>
                <button
                    class="btn btn-secondary metronome"
                    :title='synthOnlyReason || "N"'
                    :aria-pressed="enableMetronome"
                    :aria-disabled="!!synthOnlyReason"
                    @click="toggleMetronome()"
                    :class="{ active: enableMetronome, disabled: !!synthOnlyReason }"
                >
                    <font-awesome-icon :icon='["fas", "check"]' v-if="enableMetronome" />
                    Metronome
                </button>

                <div class="select-percentage">
                    <label for="speed">Speed:</label>
                    <input id="speed" type="number" class="form-control" min="20" max="1000" step="any" v-model="speedText" @change="tidySpeedText()" /> %
                </div>
                <div class="tempo" role="group" aria-label="Tempo">
                    <button type="button" class="btn btn-secondary" aria-label="One BPM slower" title="−" @click="stepTempo(-1)">−</button>
                    <span class="tempo-value" :title="`Written: ${writtenTempo} BPM`">
                        <strong>{{ practiceTempo }}</strong> BPM
                        <small>written {{ writtenTempo }}</small>
                    </span>
                    <button type="button" class="btn btn-secondary" aria-label="One BPM faster" title="+" @click="stepTempo(1)">+</button>
                    <button type="button" class="btn btn-secondary" aria-label="Reset the tempo" title="Reset the tempo" :disabled="speed === 100" @click="setSpeed(100)">
                        <font-awesome-icon :icon='["fas", "rotate-left"]' />
                    </button>
                </div>

                <button type="button" class="btn btn-secondary practice-button" :aria-expanded="showPractice" @click='showList("practice")'>Options</button>

                <div class="btn-edit" v-if="isLoggedIn">
                    <button class="btn btn-secondary" @click="edit()">
                        Edit
                    </button>
                </div>
            </div>

            <PracticePanel
                v-if="showPractice"
                v-model:count-in="countInSettings"
                v-model:transpose="transpose"
                :plan="countInPreview"
                :transpose-blocked="synthOnlyReason"
                :latency="audioLatency"
                @update:latency="setLatency"
                @close="showPractice = false"
            />

            <TrackMixer
                v-if="showTrackList"
                ref="trackList"
                class="list"
                :tracks="tracks"
                :selected="selectedTrack"
                :mixer="mixer"
                :blocked="synthOnlyReason"
                :master="masterVolume"
                :master-muted="isMasterMuted"
                @select="changeTrack"
                @change="changeMix"
                @update:master="setMaster"
                @toggle-master-mute="toggleMasterMute"
                @close="showTrackList = false"
            />

            <div class="audio-list list" v-if="showAudioList" ref="audioList">
                <div class="p-2 text-end list-header">
                    <font-awesome-icon :icon='["fas", "xmark"]' class="me-2 close" @click="showAudioList = false" />
                </div>

                <div class="audio item" @click="audioSynth" :class='{ active: currentAudio === "synth" }'>
                    <div class="name">Synth</div>
                </div>

                <div class="audio item" @click="audioBackingTrack" :class='{ active: currentAudio === "backingTrack" }' v-if="enableBackingTrack">
                    <div class="name">Embedded Backing Track</div>
                </div>

                <div class="audio item" @click="audioYoutube(youtube.videoID)" v-for="youtube in youtubeList" :key="youtube.videoID" :class='{ active: currentAudio === "youtube-" + youtube.videoID }'>
                    <div class="name">Youtube: {{ youtube.videoID }}</div>
                </div>

                <div class="audio item" @click="audioFile(audio.filename)" v-for="audio in audioList" :key="audio.filename" :class='{ active: currentAudio === "audio-" + audio.filename }'>
                    <div class="name">{{ audio.filename }}</div>
                </div>

                <!-- No Audio -->
                <div
                    class="audio item"
                    @click='currentAudio = "none";
                    closeAllList()'
                    :class='{ active: currentAudio === "none" }'
                >
                    <div class="name">No Audio (Mute)</div>
                </div>

                <div class="ms-4 me-4 mt-3 mb-3" v-if="isLoggedIn">
                    <router-link :to="`/tab/${tab.id}/edit/audio`">Add Youtube or Audio File...</router-link>
                </div>
            </div>

            <!-- USE v-show, because youtube player is not vue  -->
            <div v-show='currentAudio.startsWith("youtube-") || currentAudio.startsWith("audio-")' class="player-container">
                <!-- Simple sync edit -->
                <div class="sync-offset ps-3 pe-3 p-2" v-if='syncMethod === "simple" && isLoggedIn && setting.showSyncOffset'>
                    Sync Offset: <input type="number" class="form-control" min="-100000" max="100000" step="0.1" v-model="simpleSyncSecond" /> s
                </div>

                <!-- Youtube Player -->
                <div v-show='currentAudio.startsWith("youtube-")'>
                    <div ref="youtube" class="player"></div>
                </div>

                <!-- Audio Player -->
                <audio ref="audioPlayer" class="player" controls v-show='currentAudio.startsWith("audio-")' hidden></audio>
            </div>
        </div>
    </div>
</template>

<style scoped lang="scss">
@import "../styles/vars.scss";

$toolbar-height: 60px;
$youtube-height: 200px;

// Light Score

.main {
    width: 95%;
    color: #d6d6d6;
    margin: 0 auto $toolbar-height auto;

    &.light {
        background-color: #f1f1f1;
        padding-top: 30px;

        h1,
        h2 {
            color: #333;
        }
    }
}

.yt-margin {
    width: 1px;
    height: $youtube-height !important;
}

.count-in-display {
    position: fixed;
    bottom: $toolbar-height + 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1002;
    padding: 10px 22px;
    border-radius: 6px;
    background-color: rgba(50, 57, 62, 0.95);
    color: white;
    text-align: center;
    white-space: nowrap;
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

.follow-button {
    position: fixed;
    bottom: $toolbar-height + 20px;
    right: 20px;
    z-index: 1001;
}

.score-view {
    max-width: min(28rem, 95vw);
    max-height: 85vh;
    padding: 1rem;
    border: 0;
    border-radius: .5rem;
    overflow-wrap: anywhere;
    label {
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        margin-bottom: .75rem;
    }
}

.toolbar {
    backdrop-filter: blur(10px);
    border-bottom: 1px solid #3c3b40;
    position: fixed;
    bottom: 0;
    left: 0;
    width: 100%;
    // Above the cursor and the selection handles, for the lists and the panel
    z-index: 1003;

    .light & {
        background-color: rgba(33, 37, 41, 0.8);
    }

    &.auto-hide {
        transition: transform 0.3s;
        transform: translateY(calc(100% - 5px));

        &:hover, &:focus-within {
            transform: translateY(0);
        }
    }

    // Allow horizontal scroll
    .scroll {
        padding: 8px 15px;
        display: flex;
        align-items: center;
        flex-grow: 4;
        column-gap: 10px;
        // The lists open outside this row, so scrolling it does not cut them
        overflow-x: auto;
        scrollbar-width: thin;

        > * {
            flex-shrink: 0;
        }

        .metronome.disabled {
            // It explains why when pressed
            pointer-events: auto;
        }

        button:focus-visible,
        input:focus-visible,
        select:focus-visible {
            outline: 3px solid #7cb9ff;
            outline-offset: 1px;
        }

        .section-select {
            width: auto;
            max-width: 150px;
        }

        #speed {
            width: 84px;
        }

        .loop-bars,
        .tempo {
            display: flex;
            align-items: center;
            gap: 4px;

            input {
                width: 68px;
            }
        }

        .tempo-value {
            min-width: 92px;
            text-align: center;
            line-height: 1.1;

            small {
                display: block;
                color: #b4babf;
            }
        }

        .btn-edit {
            flex-grow: 1;
            text-align: right;
        }

        .button,
        .btn {
            height: 44px;
            white-space: nowrap;
        }

        .btn-secondary {
            &.active {
                //background-color: lighten($primary, 10%);
            }
        }

        .close {
            cursor: pointer;
            &:hover {
                color: white;
            }
        }
    }

    .player-container {
        position: absolute;
        bottom: 100%;
        right: 0;
        display: flex;

        // align bottom
        align-items: flex-end;

        white-space: nowrap;

        .player {
            height: 180px;
        }

        .sync-offset {
            color: white;
            display: flex;
            align-items: center;
            background-color: $dark1;

            input {
                margin: 0 5px;
                background-color: #32393e;
                border: 1px solid #555b60;
                color: white;
            }
        }
    }
}

.youtube {
    margin-top: 20px;
}

h1 {
    text-align: center;
    font-size: 45px;
    font-weight: 300;
    line-height: 45px;
    word-break: break-word;
}

h2 {
    text-align: center;
    margin-bottom: 0;
}

$color: #32393e;
$padding: 20px;

.selector {
    .button {
        cursor: pointer;
        border: 0;
        color: inherit;
        padding: 10px 15px;
        border-radius: 3px;
        background-color: $color;
        user-select: none;
        transition: background-color 0.2s;
        white-space: nowrap;

        &:hover {
            background-color: lighten($color, 10%);
        }
    }
}

.list {
    position: absolute;
    background-color: $color;
    box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
    backdrop-filter: blur(10px);
    border-radius: 3px;
    bottom: $toolbar-height;
    left: 15px;
    min-width: 400px;
    overflow: scroll;
    max-height: calc(100vh - 90px);

    z-index: 1;

    .list-header {
        position: sticky;
        top: 0;
        background-color: $color;
        border-bottom: 1px solid darken($color, 5%);
    }

    .item {
        cursor: pointer;
        display: flex;
        align-items: center;
        border-bottom: 1px solid darken($color, 5%);

        &.active {
            background-color: lighten($color, 8%);
        }

        .name {
            flex-grow: 1;
            font-weight: bold;
            padding: $padding;
            height: 100%;
            border-right: 1px solid darken($color, 5%);

            &:hover {
                background-color: lighten($color, 2%);
            }
        }
    }
}

.audio-selector {
    position: relative;
}

.track-selector {
    position: relative;
}

.select-percentage {
    display: flex;
    align-items: center;
    gap: 4px;

    input {
        min-width: 90px;
        border: 0;
    }
}

.mobile {
    h1 {
        font-size: 20px;
    }

    h2 {
        font-size: 16px;
    }

    .list {
        width: 100%;
        left: 0;
    }

    .toolbar {
        .scroll {
            overflow-x: scroll;
        }

        .player-container {
            .sync-offset {
                display: none;
            }
        }
    }

    .speed {
        input {
            width: 100px;
        }
    }
}

.key-signature {
    position: absolute;
    margin-left: 30px;
}
</style>
