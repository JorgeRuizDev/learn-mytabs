<script setup lang="ts">
/**
 * Writing the Guitar Pro file of a song (F12–F17, phase 9), over the rehearsal view: the
 * bottom bar, the chords, the mixer and the synthesizer stay as they are while writing.
 * Apart from the project editor (/tab/:id/edit), which keeps sync, cues, pitch and strumming.
 *
 * The draft lives in this browser and is saved on every change. The song keeps its score
 * file until the musician uses the draft as its score or saves it as a new arrangement.
 */
import { clamp } from "@/shared/math.ts";
import { APP_NAME } from "@/shared/brand.ts";
import * as alphaTab from "@coderline/alphatab";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { useRouter } from "vue-router";
import { notify } from "@kyvg/vue3-notification";
import { generalError } from "../../../app/app.ts";
import CommandPalette, { type Command } from "./CommandPalette.vue";
import FretDiagram from "./FretDiagram.vue";
import ToolIcon from "./ToolIcon.vue";
import * as chords from "../chords.ts";
import { inspectScore, replaceScore } from "../../library/import-tab.ts";
import { noteName } from "@/shared/music/pitch.ts";
import { saveFile } from "@/shared/download.ts";
import { duplicateSong, library } from "../../library/library.ts";
import { isTextField } from "../../player/shortcuts.ts";
import { type Action, actionById, actionForKey, ACTIONS, keyLabel, keyOf, keysOf } from "../actions.ts";
import { deleteDraft, type Draft, draftKey, listDrafts, packJson, saveDraft, unpackJson } from "../drafts.ts";
import { History, type State } from "../history.ts";
import * as ops from "../score-ops.ts";
import * as fx from "../score-effects.ts";
import * as form from "../score-form.ts";
import * as mk from "../score-marks.ts";
import { DEFAULT_FAVORITES, DEFAULT_ROWS, TOOL_ROWS, type ToolButton, toolButton } from "../toolbar.ts";
import type { Outcome, Place, Selection } from "../score-ops.ts";

type Score = alphaTab.model.Score;
type SaveState = "unchanged" | "pending" | "saving" | "saved" | "failed";

const props = defineProps<{
    api: alphaTab.AlphaTabApi;
    /** The element around the drawn score, where the cursor is drawn */
    host: HTMLElement;
    songId: string;
    /** The track the view shows first */
    track: number;
    playing: boolean;
    /** Height of the page header over the score, when it is fixed there: the bar sticks under it */
    headerHeight: number;
}>();
const emit = defineEmits<{
    /** Draw this score in the view, in place of the one it has */
    render: [score: Score];
    /** Show this track */
    track: [index: number];
    rehearse: [];
}>();

const router = useRouter();
const id = props.songId;
const settings = new alphaTab.Settings();
const INVERT_KEY = "score-editor-invert-duration";
const HEAR_KEY = "score-editor-hear";
/** Time to type the second digit of a fret, in ms (Q10) */
const SECOND_DIGIT = 1200;

// Not reactive: alphaTab owns these objects. `version` tells the page that they changed.
let score: Score | null = null;
let json = "";
let clipboard: Map<string, unknown>[] = [];
let barClip: form.BarClip | null = null;
let lastClip: "beats" | "bars" | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pendingDigit: { place: Place; value: number; time: number } | null = null;
const history = new History<Selection>();
const version = ref(0);

const loading = ref(true);
const loadError = ref("");
const song = reactive({ title: "", scoreKey: "", filename: "" });
/** The score file the draft started from: the current one, or an earlier one opened apart */
const base = reactive({ key: "", filename: "", json: "" });
const otherDrafts = shallowRef<Draft[]>([]);
const recovered = ref("");
const selection = ref<Selection>({ place: { track: 0, staff: 0, voice: 0, bar: 0, beat: 0, string: 1 }, anchor: null });
const message = reactive({ text: "", error: false });
const saveState = ref<SaveState>("unchanged");
const saveError = ref("");
const savedAt = ref("");
const invertDuration = ref(localStorage.getItem(INVERT_KEY) !== "false");
const hear = ref(localStorage.getItem(HEAR_KEY) !== "false");
const palette = ref<"search" | "context" | null>(null);
const pinned = ref(false);
const confirming = ref<"apply" | "applyCopy" | "discard" | null>(null);
const showHelp = ref(false);
const showProblems = ref(false);
const busy = ref(false);
const pendingText = ref("");
const menuOpen = ref(false);

interface Field {
    key: string;
    label: string;
    type: "text" | "number" | "select" | "textarea";
    value: string;
    options?: { value: string; label: string }[];
    hint?: string;
}
const prompt = ref<{ title: string; text?: string; fields: Field[]; submit: (values: Record<string, string>) => boolean | void } | null>(null);
const promptForm = ref<HTMLFormElement>();

const cellBox = ref<HTMLElement>();
/** Editing, clicks and keys are the writer's; playing, they are rehearsal's (M switches) */
const MODE_KEY = "tabula:writer-mode";
const mode = ref<"edit" | "play">(localStorage.getItem(MODE_KEY) === "play" ? "play" : "edit");
/** Rows of the writing bar that are shown: each one goes on and off by its name */
const ROWS_KEY = "tabula:writer-rows";
const shownRows = ref<string[]>((() => {
    try {
        const saved = JSON.parse(localStorage.getItem(ROWS_KEY) ?? "null");
        return Array.isArray(saved) ? saved.filter((id) => TOOL_ROWS.some((row) => row.id === id)) : [...DEFAULT_ROWS];
    } catch {
        return [...DEFAULT_ROWS];
    }
})());
/** Without the texts only the icons show, and each row takes less room */
const LABELS_KEY = "tabula:writer-labels";
const showLabels = ref(localStorage.getItem(LABELS_KEY) !== "off");
function setLabels(on: boolean) {
    showLabels.value = on;
    localStorage.setItem(LABELS_KEY, on ? "on" : "off");
}
/** Buttons kept in the side bar, added with a right click or by dragging them there */
const FAVORITES_KEY = "tabula:writer-favorites";
const favorites = ref<string[]>((() => {
    try {
        const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null");
        return Array.isArray(saved) ? saved.filter((id) => toolButton(id)) : [...DEFAULT_FAVORITES];
    } catch {
        return [...DEFAULT_FAVORITES];
    }
})());
const favoriteButtons = computed(() => favorites.value.map((id) => toolButton(id)!));
function saveFavorites(ids: string[]) {
    favorites.value = ids;
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids));
}
function setFavorite(id: string, on: boolean, at = favorites.value.length) {
    const rest = favorites.value.filter((item) => item !== id);
    if (on) rest.splice(Math.min(at, rest.length), 0, id);
    saveFavorites(rest);
    say(on ? `${actionById.get(id)?.label} is in the favorites` : "Taken out of the favorites");
}

/** The menu of a right click on a button */
const favoriteMenu = ref<{ x: number; y: number; id: string } | null>(null);
function openFavoriteMenu(e: MouseEvent, id: string) {
    e.preventDefault();
    favoriteMenu.value = { x: Math.min(e.clientX, innerWidth - 230), y: Math.min(e.clientY, innerHeight - 60), id };
    nextTick(() => document.querySelector<HTMLElement>(".favorite-menu button")?.focus());
}
function closeFavoriteMenuNow() {
    favoriteMenu.value = null;
}
function closeFavoriteMenu(e: Event) {
    if ((e.target as HTMLElement).closest?.(".favorite-menu")) return;
    favoriteMenu.value = null;
}

// Dragging a button: from a row to the favorites, or a favorite to another place or out of them
const DRAG_TYPE = "application/x-tabula-action";
const dragging = ref<{ id: string; fromFavorites: boolean } | null>(null);
const dropAt = ref<number | null>(null);
function onToolDragStart(e: DragEvent, id: string, fromFavorites = false) {
    dragging.value = { id, fromFavorites };
    e.dataTransfer?.setData(DRAG_TYPE, id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "copyMove";
}
function onToolDragEnd(e: DragEvent) {
    // A favorite dropped out of the bar is taken out
    if (dragging.value?.fromFavorites && e.dataTransfer?.dropEffect === "none") setFavorite(dragging.value.id, false);
    dragging.value = null;
    dropAt.value = null;
}
function onFavoritesDragOver(e: DragEvent) {
    if (!dragging.value) return;
    e.preventDefault();
    const buttons = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".fav")];
    const index = buttons.findIndex((button) => {
        const rect = button.getBoundingClientRect();
        return e.clientY < rect.top + rect.height / 2;
    });
    dropAt.value = index < 0 ? buttons.length : index;
    if (e.dataTransfer) e.dataTransfer.dropEffect = dragging.value.fromFavorites ? "move" : "copy";
}
function onFavoritesDrop(e: DragEvent) {
    e.preventDefault();
    const id = e.dataTransfer?.getData(DRAG_TYPE) || dragging.value?.id;
    if (id && toolButton(id)) {
        let at = dropAt.value ?? favorites.value.length;
        const before = favorites.value.indexOf(id);
        if (before >= 0 && before < at) at--;
        setFavorite(id, true, at);
    }
    // Dropped on the bar: dragend must not take it out
    if (dragging.value) dragging.value = { ...dragging.value, fromFavorites: false };
    dropAt.value = null;
}

/** The click on a button of the bar: the focus goes back to the score, so the keys keep writing */
function onToolClick(e: MouseEvent, id: string) {
    (e.currentTarget as HTMLElement).blur();
    run(id);
}
/** The bar does not take the focus, but its buttons can still be dragged */
function keepFocus(e: MouseEvent) {
    if (!(e.target as HTMLElement).closest("[draggable='true']")) e.preventDefault();
}

function toggleRow(id: string) {
    const rows = shownRows.value.includes(id) ? shownRows.value.filter((item) => item !== id) : TOOL_ROWS.map((row) => row.id).filter((item) => item === id || shownRows.value.includes(item));
    shownRows.value = rows;
    localStorage.setItem(ROWS_KEY, JSON.stringify(rows));
}

// The glyphs of the buttons are drawn with the music font of the score

const overlay = reactive({ cell: null as null | Rect, selected: [] as Rect[], scales: [] as { x: number; y: number; mark: chords.ScaleMark; label: string }[] });

/** Adding or editing a chord, with the ways of playing it */
const chordDialog = ref<{ name: string; diagram: boolean; place: Place } | null>(null);
/** Inserting a scale diagram */
const scaleDialog = ref<{ root: number; scale: string; position: number; place: Place } | null>(null);

/** Open notes from the lowest string of the track of the cursor */
const tuning = computed(() => {
    version.value;
    return score ? [...ops.staffOf(score, place.value).tuning].reverse() : [];
});
const chordChoices = computed(() => chordDialog.value && tuning.value.length >= 3 ? chords.fingerings(chordDialog.value.name, tuning.value).slice(0, 12) : []);
const chordUnknown = computed(() => !!chordDialog.value?.name.trim() && !chords.parseChord(chordDialog.value.name));
interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

// ---------------------------------------------------------------- What the page shows

const place = computed(() => selection.value.place);

const info = computed(() => {
    version.value;
    if (!score) return null;
    const { track, staff: staffIndex, bar, voice, beat: beatIndex, string } = place.value;
    const staff = score.tracks[track].staves[staffIndex];
    const beat = ops.beatOf(score, place.value);
    const strings = ops.stringCount(staff);
    const note = ops.noteOf(score, place.value);
    const master = score.masterBars[bar];
    return {
        strings,
        stringName: strings ? noteName(ops.openNote(staff, string)).replace(/-?\d+$/, "") : "",
        line: strings - string + 1,
        bar: bar + 1,
        bars: score.masterBars.length,
        beat: beatIndex + 1,
        beats: staff.bars[bar].voices[voice]?.beats.length ?? 0,
        voice: voice + 1,
        figure: beat ? `${ops.durationName(beat.duration)}${".".repeat(beat.dots)}${beat.tupletNumerator > 0 ? ` (${beat.tupletNumerator}:${beat.tupletDenominator})` : ""}` : "",
        content: !beat ? "" : beat.isEmpty ? "empty" : beat.isRest ? "rest" : note ? `fret ${note.fret}` : `${beat.notes.length} note${beat.notes.length > 1 ? "s" : ""}`,
        hasNote: !!note,
        meter: `${master.timeSignatureNumerator}/${master.timeSignatureDenominator}`,
        anacrusis: score.masterBars[0].isAnacrusis,
        track: score.tracks[track].name || `Track ${track + 1}`,
    };
});

/** What the cursor has on, for the buttons of the note bar */
const marks = computed(() => {
    version.value;
    const beat = score && ops.beatOf(score, place.value);
    const note = score && ops.noteOf(score, place.value);
    const master = score?.masterBars[place.value.bar];
    const { model } = alphaTab;
    return {
        duration: beat?.duration,
        dot: (beat?.dots ?? 0) > 0,
        triplet: beat?.tupletNumerator === 3,
        rest: !!beat?.isRest && !beat.isEmpty,
        tie: !!note?.isTieDestination,
        dead: !!note?.isDead,
        ghost: !!note?.isGhost,
        palmMute: !!note?.isPalmMute,
        letRing: !!note?.isLetRing,
        hammer: !!note?.isHammerPullOrigin,
        slide: !!note && note.slideOutType !== model.SlideOutType.None,
        bend: !!note && note.bendType !== model.BendType.None,
        vibrato: !!note && note.vibrato !== model.VibratoType.None,
        accent: note?.accentuated === model.AccentuationType.Normal,
        heavyAccent: note?.accentuated === model.AccentuationType.Heavy,
        staccato: !!note?.isStaccato,
        harmonic: !!note && note.harmonicType !== model.HarmonicType.None,
        pickDown: beat?.pickStroke === model.PickStroke.Down,
        pickUp: beat?.pickStroke === model.PickStroke.Up,
        tremolo: !!beat?.tremoloSpeed,
        grace: !!beat && beat.graceType !== model.GraceType.None,
        chord: !!beat?.chordId,
        text: !!beat?.text,
        scale: !!chords.readScale(beat?.text),
        section: !!master?.section,
        repeatStart: !!master?.isRepeatStart,
        repeatEnd: (master?.repeatCount ?? 0) > 0,
        tempo: (master?.tempoAutomations.length ?? 0) > 0,
        ...(score ? mk.marksAt(score, place.value) : {}),
    };
});

/** Which buttons of the writing bar are on at the cursor */
const pressed = computed<Record<string, boolean>>(() => {
    const m = marks.value as Record<string, unknown>;
    const on: Record<string, boolean> = {};
    for (const d of ops.DURATIONS) on[`duration${d}`] = m.duration === d;
    const same = [
        "heavyAccent",
        "dot",
        "triplet",
        "rest",
        "tie",
        "dead",
        "ghost",
        "palmMute",
        "letRing",
        "hammer",
        "slide",
        "bend",
        "vibrato",
        "accent",
        "staccato",
        "harmonic",
        "pickDown",
        "pickUp",
        "chord",
        "scale",
        "section",
        "repeatStart",
        "repeatEnd",
        "tempo",
        "tenuto",
        "stringNumber",
        "leftFinger",
        "rightFinger",
        "ottava8va",
        "ottava8vb",
        "stemsUp",
        "stemsDown",
        "simile",
        "simileDouble",
        "direction",
        "tripletFeel",
    ];
    for (const id of same) on[id] = !!m[id];
    on.tremolo16 = !!m.tremolo;
    on.graceBefore = !!m.grace;
    on.text = !!m.text && !m.scale;
    return on;
});

/** What a button says when the pointer is on it: the action and its key */
function buttonTitle(button: ToolButton): string {
    const item = actionById.get(button.action);
    if (!item) return button.text;
    const keys = keysOf(item, invertDuration.value).map((key) => keyLabel(key));
    return keys.length ? `${item.label} (${keys[0]})` : item.label;
}

const problems = computed(() => {
    version.value;
    if (!score) return [];
    return ops.durationProblems(score, place.value.track, place.value.staff);
});

const selectionSize = computed(() => {
    version.value;
    const sel = selection.value;
    if (!score) return 0;
    if (sel.picks?.length && !sel.anchor) return sel.picks.length;
    return sel.anchor ? ops.selectedBeats(score, sel).length : 0;
});

const changed = computed(() => {
    version.value;
    return !!json && json !== base.json;
});

const onOtherBase = computed(() => !!base.key && base.key !== song.scoreKey);

const saveLabel = computed(() =>
    ({
        unchanged: onOtherBase.value ? "Draft of an earlier file" : "No changes",
        pending: "Not saved yet",
        saving: "Saving…",
        saved: `Draft saved${savedAt.value ? ` at ${new Date(savedAt.value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`,
        failed: "Not saved",
    })[saveState.value]
);

function say(text: string, error = false) {
    message.text = text;
    message.error = error;
}

// ---------------------------------------------------------------- Loading

async function load() {
    try {
        const { data, files } = await library.loadSong(id);
        Object.assign(song, { title: data.title, scoreKey: data.score.key, filename: data.score.filename });
        document.title = `Write · ${data.title} – ${APP_NAME}`;
        const bytes = new Uint8Array(await files.get(data.score.key)!.arrayBuffer());
        const original = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
        const settled = ops.settle(original, settings);
        Object.assign(base, { key: data.score.key, filename: data.score.filename, json: settled.json });
        score = settled.score;
        json = settled.json;

        const drafts = await listDrafts(id);
        const mine = drafts.find((draft) => draft.base === data.score.key);
        otherDrafts.value = drafts.filter((draft) => draft !== mine);
        const shown = score.tracks[props.track] ? props.track : Math.max(score.tracks.findIndex((track) => ops.stringCount(track.staves[0]) > 0), 0);
        let start: Place = { track: shown, staff: 0, voice: 0, bar: 0, beat: 0, string: 1 };
        if (mine) {
            const draft = await openDraft(mine);
            start = { ...((draft.place as Place) ?? start), track: shown };
            recovered.value = `Draft recovered from ${new Date(mine.savedAt).toLocaleString()}`;
        }
        selection.value = { place: ops.clampPlace(score, start), anchor: null };
        loading.value = false;
        version.value++;
        render();
    } catch (e) {
        loadError.value = e instanceof Error ? e.message : String(e);
        loading.value = false;
    }
}

async function openDraft(draft: Draft): Promise<Draft> {
    json = await unpackJson(draft.score);
    score = alphaTab.model.JsonConverter.jsonToScore(json, settings);
    savedAt.value = draft.savedAt;
    saveState.value = "saved";
    return draft;
}

/** Edit a draft made on an earlier score file. The current draft, if any, stays saved. */
async function openOtherDraft(draft: Draft) {
    await flushSave();
    const current = { key: base.key, json: base.json };
    try {
        await openDraft(draft);
    } catch (e) {
        return generalError(e);
    }
    // There is no copy of that earlier file here: the draft is compared with itself
    Object.assign(base, { key: draft.base, filename: draft.baseFilename, json: draft.base === song.scoreKey ? current.json : "" });
    otherDrafts.value = (await listDrafts(id)).filter((item) => item.key !== draft.key);
    history.clear();
    selection.value = { place: ops.clampPlace(score!, (draft.place as Place) ?? place.value), anchor: null };
    recovered.value = `Editing a draft of ${draft.baseFilename}, saved ${new Date(draft.savedAt).toLocaleString()}. The song now has another score file.`;
    afterChange(false);
}

// ---------------------------------------------------------------- The view

/**
 * The view draws the score of the draft. The new sound puts the player back at the start:
 * once it is ready, it goes back to where it was, and plays on if it was playing.
 */
function render() {
    if (!score) return;
    const api = props.api;
    const wasPlaying = props.playing;
    const tick = api.tickPosition;
    emit("render", score);
    let registering = true;
    const goOn = () => {
        if (registering) return;
        api.playerReady.off(goOn);
        // After the view's own handling of the new sound
        setTimeout(() => {
            if (wasPlaying) {
                api.tickPosition = tick;
                if (api.playerState !== alphaTab.synth.PlayerState.Playing) api.play();
            } else {
                // Stopped, it starts from the cursor, which may have moved with the change
                seekToCursor(tick);
            }
        }, 0);
    };
    api.playerReady.on(goOn);
    registering = false;
}

/** The beat as the view has it, which is the score of the draft once it was drawn */
function renderedBeat(p: Place): alphaTab.model.Beat | undefined {
    return props.api.score?.tracks[p.track]?.staves[p.staff]?.bars[p.bar]?.voices[p.voice]?.beats[p.beat];
}

function drawCursor(scroll = false) {
    const lookup = props.api.boundsLookup;
    const surface = props.host.querySelector<HTMLElement>(".at-surface");
    if (!lookup?.isFinished || !surface || !score || props.api.score !== score) {
        overlay.cell = null;
        overlay.selected = [];
        return;
    }
    const hostBox = props.host.getBoundingClientRect();
    const surfaceBox = surface.getBoundingClientRect();
    const dx = surfaceBox.left - hostBox.left;
    const dy = surfaceBox.top - hostBox.top;
    const strings = Math.max(ops.stringCount(ops.staffOf(score, place.value)), 1);
    const box = (p: Place, cell: boolean): Rect | null => {
        const beat = renderedBeat(p);
        const bounds = beat && lookup.findBeat(beat);
        if (!bounds) return null;
        const top = bounds.barBounds.realBounds;
        const width = clamp(bounds.visualBounds.w + 6, 18, 34);
        const x = dx + bounds.onNotesX - width / 2;
        if (!cell) return { x, y: dy + top.y - 4, w: width, h: top.h + 8 };
        const tab = tabLines(bounds, strings);
        const gap = tab.gap;
        const y = dy + tab.top + gap * (strings - p.string) - Math.min(gap, 16) / 2 - 2;
        return { x, y, w: width, h: Math.min(gap, 16) + 4 };
    };
    overlay.cell = box(place.value, true);
    overlay.selected = [];
    // Scale diagrams over their beats, in the track of the cursor
    overlay.scales = [];
    const staff = ops.staffOf(score, place.value);
    for (const bar of staff.bars) {
        for (const beat of bar.voices[0]?.beats ?? []) {
            const mark = chords.readScale(beat.text);
            const bounds = mark && lookup.findBeat(renderedBeat({ ...place.value, bar: bar.index, voice: 0, beat: beat.index })!);
            if (!mark || !bounds) continue;
            overlay.scales.push({ x: dx + bounds.visualBounds.x + 4, y: dy + bounds.barBounds.realBounds.y - 72, mark, label: beat.text!.slice(chords.SCALE_PREFIX.length) });
        }
    }
    for (const pick of selection.value.picks ?? []) {
        const rect = box({ ...place.value, ...pick }, true);
        if (rect) overlay.selected.push(rect);
    }
    if (selection.value.anchor) {
        const [from, to] = ops.selectedRange(selection.value);
        for (const item of ops.positions(ops.staffOf(score, place.value), place.value.voice)) {
            if (ops.comparePositions(item, from) < 0 || ops.comparePositions(item, to) > 0) continue;
            const rect = box({ ...place.value, ...item }, false);
            if (rect) overlay.selected.push(rect);
        }
    }
    if (scroll) nextTick(() => cellBox.value?.scrollIntoView({ block: "nearest", inline: "nearest" }));
}

/**
 * Where the strings of the tablature are drawn, in the coordinates of the score. Score and tab
 * draw the same bar twice: the tablature is the lower one, and its lines end at its bottom.
 */
function tabLines(bounds: alphaTab.rendering.BeatBounds, strings: number): { top: number; gap: number } {
    const resources = props.api.settings.display.resources as unknown as { engravingSettings?: { tabLineSpacing?: number } };
    const gap = (resources.engravingSettings?.tabLineSpacing ?? 13) * props.api.settings.display.scale;
    const bars = bounds.barBounds.masterBarBounds.bars.filter((item) => item.bar === bounds.barBounds.bar);
    const tab = bars.reduce((lowest, item) => item.realBounds.y > lowest.realBounds.y ? item : lowest, bounds.barBounds).realBounds;
    return { top: tab.y + tab.h - gap * (strings - 1), gap };
}

/** The beat and string under the pointer, in the score of the draft */
function placeAt(e: MouseEvent): Place | null {
    const lookup = props.api.boundsLookup;
    const surface = props.host.querySelector<HTMLElement>(".at-surface");
    if (!lookup?.isFinished || !surface || !score || props.api.score !== score) return null;
    if ((e.target as HTMLElement).closest("button, a, input, select, .modal-shade")) return null;
    const rect = surface.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = lookup.getBeatAtPos(x, y);
    if (!beat) return null;
    const bounds = lookup.findBeat(beat);
    const track = beat.voice.bar.staff.track.index;
    const staff = ops.staffOf(score, { track, staff: beat.voice.bar.staff.index });
    const strings = ops.stringCount(staff);
    let string = place.value.string;
    if (bounds && strings > 1) {
        const tab = tabLines(bounds, strings);
        const line = Math.round((y - tab.top) / tab.gap);
        string = strings - Math.min(Math.max(line, 0), strings - 1);
    }
    return ops.clampPlace(score, { track, staff: beat.voice.bar.staff.index, bar: beat.voice.bar.index, voice: beat.voice.index, beat: beat.index, string });
}

/** Where a drag over the score started, and whether it went on to another beat */
let dragFrom: Place | null = null;
let dragged = false;

function onHostPointerDown(e: PointerEvent) {
    dragged = false;
    if (mode.value === "play") return void (dragFrom = null);
    dragFrom = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey ? placeAt(e) : null;
}

/** Dragging over the score selects the beats it goes over */
function onHostPointerMove(e: PointerEvent) {
    if (!dragFrom || !(e.buttons & 1)) return;
    const target = placeAt(e);
    if (!target || target.track !== dragFrom.track || target.staff !== dragFrom.staff) return;
    if (!dragged && target.bar === dragFrom.bar && target.beat === dragFrom.beat) return;
    dragged = true;
    window.getSelection()?.removeAllRanges();
    pendingDigit = null;
    pendingText.value = "";
    selection.value = { place: { ...target, voice: dragFrom.voice }, anchor: { bar: dragFrom.bar, beat: dragFrom.beat } };
    drawCursor();
}

function onHostPointerUp() {
    dragFrom = null;
}

/**
 * A click places the cursor on the beat and on the string closest to it. Shift+click selects
 * from the cursor to there; Ctrl+click picks or drops that note, to change several at once.
 */
function onHostClick(e: MouseEvent) {
    if (mode.value === "play") return;
    if (dragged) {
        dragged = false;
        return;
    }
    const target = placeAt(e);
    if (!target || !score) return;
    const sameTrack = target.track === place.value.track && target.staff === place.value.staff;
    if (target.track !== place.value.track) emit("track", target.track);
    pendingDigit = null;
    pendingText.value = "";
    const sel = selection.value;
    if ((e.ctrlKey || e.metaKey) && sameTrack) {
        // The notes selected so far become picks, the cursor's one too
        const before = sel.picks?.length && !sel.anchor ? sel.picks : ops.selectedNotes(score, sel).filter((at) => ops.noteOf(score!, at)).map(({ bar, beat, string }) => ({ bar, beat, string }));
        const at = { ...target, voice: place.value.voice };
        const picks = ops.togglePick({ ...sel, picks: before }, { bar: at.bar, beat: at.beat, string: at.string });
        selection.value = { place: at, anchor: null, picks };
        say(picks.length ? `${picks.length} picked note${picks.length > 1 ? "s" : ""}` : "Selection cleared");
    } else if (e.shiftKey && sameTrack) {
        selection.value = { place: { ...target, voice: place.value.voice }, anchor: sel.anchor ?? { bar: place.value.bar, beat: place.value.beat } };
    } else {
        selection.value = { place: target, anchor: null };
        // The note clicked sounds, to hear what is written there
        const note = ops.noteOf(score, target);
        if (note && hear.value && !props.playing && e.detail <= 1) {
            try {
                props.api.playNote(note);
            } catch {
                // The sound font is still loading
            }
        }
    }
    drawCursor();
}

/** A double click takes the playback there, also while it plays, and the cursor stays to write */
function onHostDoubleClick(e: MouseEvent) {
    if (mode.value === "play") return;
    const target = placeAt(e);
    const beat = target && renderedBeat(target);
    const cache = props.api.tickCache;
    if (!beat || !cache) return;
    try {
        props.api.tickPosition = cache.getBeatStart(beat);
        say(`Playback from bar ${target.bar + 1}`);
    } catch {
        // The sound of the new score is still being made
    }
}

/** The playback starts where the cursor is */
function seekToCursor(fallback?: number) {
    if (props.playing) return;
    const beat = renderedBeat(place.value);
    const cache = props.api.tickCache;
    try {
        if (beat && cache) props.api.tickPosition = cache.getBeatStart(beat);
        else if (fallback !== undefined) props.api.tickPosition = fallback;
    } catch {
        // The sound of the new score is still being made
        if (fallback !== undefined) props.api.tickPosition = fallback;
    }
}

/** Play the beat of the cursor, as it is written (R27) */
function audition() {
    if (!hear.value || props.playing || !score) return;
    const beat = ops.beatOf(score, place.value);
    if (!beat || beat.isRest || !beat.notes.length) return;
    try {
        props.api.playBeat(beat);
    } catch {
        // The sound font is still loading
    }
}

// ---------------------------------------------------------------- Changes

function snapshot(): State<Selection> {
    return { json, selection: JSON.parse(JSON.stringify(selection.value)) };
}

/**
 * Apply one operation as one step of the history. A failed one changes nothing and says why.
 * @param merge Join the previous step, for the second digit of a fret
 */
function commit(label: string, run: (score: Score) => Outcome, options: { merge?: boolean; listen?: boolean } = {}): boolean {
    if (!score || busy.value) return false;
    const before = snapshot();
    let outcome: Outcome;
    try {
        outcome = run(score);
    } catch (e) {
        // Whatever it touched goes back
        score = alphaTab.model.JsonConverter.jsonToScore(json, settings);
        say(e instanceof Error ? e.message : String(e), true);
        render();
        return false;
    }
    if (outcome.error) {
        say(outcome.error, true);
        return false;
    }
    const settled = ops.settle(outcome.score ?? score, settings);
    score = settled.score;
    json = settled.json;
    history.record(before, label, options.merge);
    const next = outcome.place ? ops.clampPlace(score, outcome.place) : ops.clampPlace(score, place.value);
    const kept = outcome.anchor === undefined;
    selection.value = { place: next, anchor: kept ? selection.value.anchor : outcome.anchor ?? null, picks: kept ? selection.value.picks : undefined };
    say(label);
    afterChange();
    if (next.track !== props.track) emit("track", next.track);
    if (options.listen) audition();
    return true;
}

function afterChange(save = true) {
    version.value++;
    render();
    if (save) scheduleSave();
}

async function undo() {
    if (busy.value) return;
    busy.value = true;
    try {
        const label = history.undoLabel;
        const state = await history.undo(snapshot());
        if (!state) return say("Nothing to undo", true);
        restore(state);
        say(`Undone: ${label}`);
    } finally {
        busy.value = false;
    }
}

async function redo() {
    if (busy.value) return;
    busy.value = true;
    try {
        const label = history.redoLabel;
        const state = await history.redo(snapshot());
        if (!state) return say("Nothing to redo", true);
        restore(state);
        say(`Redone: ${label}`);
    } finally {
        busy.value = false;
    }
}

function restore(state: State<Selection>) {
    json = state.json;
    score = alphaTab.model.JsonConverter.jsonToScore(json, settings);
    selection.value = { place: ops.clampPlace(score, state.selection.place), anchor: state.selection.anchor };
    pendingDigit = null;
    pendingText.value = "";
    afterChange();
    if (place.value.track !== props.track) emit("track", place.value.track);
}

// ---------------------------------------------------------------- Draft (R36)

function scheduleSave() {
    saveState.value = "pending";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(), 700);
}

async function save(): Promise<boolean> {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!score) return true;
    const key = draftKey(id, base.key);
    saveState.value = "saving";
    try {
        if (!changed.value && base.json) {
            // Back to the file as it is: there is no draft to keep
            await deleteDraft(key);
            saveState.value = "unchanged";
            return true;
        }
        const saved = await saveDraft({ song: id, base: base.key, baseFilename: base.filename, score: await packJson(json), place: JSON.parse(JSON.stringify(place.value)) });
        savedAt.value = saved.savedAt;
        // Only after the browser wrote it
        saveState.value = saveTimer ? "pending" : "saved";
        saveError.value = "";
        return true;
    } catch (e) {
        saveState.value = "failed";
        saveError.value = e instanceof Error ? e.message : String(e);
        return false;
    }
}

async function flushSave(): Promise<boolean> {
    if (saveState.value === "pending" || saveState.value === "failed") return await save();
    return true;
}

function exportBytes(): Uint8Array {
    return new alphaTab.exporter.Gp7Exporter().export(score!, settings);
}

function draftFilename() {
    return song.filename.replace(/\.[^.]+$/, "") + ".gp";
}

function download() {
    if (!score) return;
    saveFile(new Blob([exportBytes() as Uint8Array<ArrayBuffer>]), draftFilename());
}

async function downloadDraft(draft: Draft) {
    try {
        const other = alphaTab.model.JsonConverter.jsonToScore(await unpackJson(draft.score), settings);
        saveFile(new Blob([new alphaTab.exporter.Gp7Exporter().export(other, settings) as Uint8Array<ArrayBuffer>]), draft.baseFilename.replace(/\.[^.]+$/, "") + " (draft).gp");
    } catch (e) {
        generalError(e);
    }
}

async function downloadOriginal() {
    const { data, files } = await library.loadSong(id);
    saveFile(files.get(data.score.key)!, data.score.filename);
}

/** The draft becomes the score of this song, or of a copy of it (F17) */
async function applyDraft(copy: boolean) {
    if (!score) return;
    confirming.value = null;
    busy.value = true;
    try {
        const file = new File([exportBytes() as Uint8Array<ArrayBuffer>], draftFilename());
        const inspection = await inspectScore(file);
        const target = copy ? await duplicateSong(id) : id;
        const waiting = await replaceScore(target, file, inspection);
        await deleteDraft(draftKey(id, base.key));
        const extra = waiting ? ` ${waiting} cue${waiting > 1 ? "s and patterns wait" : " or pattern waits"} for a new place in rehearsal.` : "";
        if (copy) {
            notify({ type: "success", text: `Saved as a new arrangement.${extra}` });
            history.clear();
            await router.push(`/tab/${target}/write`);
            return;
        }
        const { data } = await library.loadSong(id);
        Object.assign(song, { scoreKey: data.score.key, filename: data.score.filename });
        Object.assign(base, { key: data.score.key, filename: data.score.filename, json });
        saveState.value = "unchanged";
        recovered.value = "";
        notify({ type: "success", text: `The draft is now the score of this song.${extra}` });
        version.value++;
    } catch (e) {
        generalError(e);
    } finally {
        busy.value = false;
    }
}

async function discardDraft() {
    confirming.value = null;
    clearTimeout(saveTimer);
    try {
        await deleteDraft(draftKey(id, base.key));
    } catch (e) {
        return generalError(e);
    }
    history.clear();
    recovered.value = "";
    saveState.value = "unchanged";
    loading.value = true;
    await load();
    say("Draft discarded. The score is the file of the song");
}

async function discardOther(draft: Draft) {
    if (!confirm(`Discard the draft of ${draft.baseFilename} saved ${new Date(draft.savedAt).toLocaleString()}? It cannot be recovered.`)) return;
    await deleteDraft(draft.key).catch(generalError);
    otherDrafts.value = otherDrafts.value.filter((item) => item.key !== draft.key);
}

// ---------------------------------------------------------------- Moving and selecting

function moveTo(p: Partial<Place>, extend = false) {
    if (!score) return;
    const anchor = extend ? selection.value.anchor ?? { bar: place.value.bar, beat: place.value.beat } : null;
    selection.value = { place: ops.clampPlace(score, { ...place.value, ...p }), anchor };
    pendingDigit = null;
    pendingText.value = "";
    drawCursor(true);
    seekToCursor();
}

function moveBeat(offset: number, extend = false) {
    const next = ops.step(ops.staffOf(score!, place.value), place.value.voice, place.value, offset);
    if (next) return moveTo(next, extend);
    if (offset > 0 && !extend) {
        // From the last beat of the track a new bar is added
        if (place.value.bar === score!.masterBars.length - 1) {
            commit("Bar added at the end", ops.appendBar);
            return moveTo({ bar: place.value.bar + 1, beat: 0 });
        }
    }
    say(offset > 0 ? "This is the last beat" : "This is the first beat", true);
}

function moveBar(offset: number, extend = false) {
    const bar = place.value.bar + offset;
    if (bar < 0 || bar >= score!.masterBars.length) return say(offset > 0 ? "This is the last bar" : "This is the first bar", true);
    if (!extend) return moveTo({ bar, beat: 0 });
    // By bars: the cursor goes to the end of the next bar, or the start of the previous one
    const beats = ops.voiceOf(score!, { ...place.value, bar })?.beats.length ?? 1;
    moveTo({ bar, beat: offset > 0 ? beats - 1 : 0 }, true);
}

function moveString(offset: number) {
    const strings = ops.stringCount(ops.staffOf(score!, place.value));
    const string = place.value.string + offset;
    if (string < 1 || string > strings) return say(offset > 0 ? "This is the highest string" : "This is the lowest string", true);
    moveTo({ string }, false);
}

function selectAll() {
    const list = ops.positions(ops.staffOf(score!, place.value), place.value.voice);
    const last = list[list.length - 1];
    selection.value = { place: { ...place.value, ...last }, anchor: list[0] };
    drawCursor();
    say(`${list.length} beats selected`);
}

function switchVoice(voice: number) {
    if (!score) return;
    const target = { ...place.value, voice };
    if (ops.staffOf(score, target).bars.some((bar) => bar.voices.length <= voice)) {
        if (!commit(`Voice ${voice + 1} added`, (s) => ops.ensureVoice(s, target, voice))) return;
    }
    selection.value = { place: ops.clampPlace(score!, target), anchor: null };
    version.value++;
    drawCursor();
    say(`Voice ${voice + 1}`);
}

/** The view shows another track: the cursor goes there */
watch(() => props.track, (track) => {
    if (!score || track === place.value.track || !score.tracks[track]) return;
    selection.value = { place: ops.clampPlace(score, { ...place.value, track, staff: 0, voice: 0 }), anchor: null };
    version.value++;
});

// ---------------------------------------------------------------- Questions

function ask(title: string, fields: Field[], submit: (values: Record<string, string>) => boolean | void, text?: string) {
    prompt.value = { title, fields, submit, text };
    nextTick(() => promptForm.value?.querySelector<HTMLElement>("input, select")?.focus());
}

function submitPrompt() {
    const current = prompt.value;
    if (!current) return;
    const values = Object.fromEntries(current.fields.map((field) => [field.key, String(field.value).trim()]));
    prompt.value = null;
    // A failed change says why and leaves the question closed: the values are in the message
    current.submit(values);
}

const integer = (value: string) => /^-?\d+$/.test(value) ? Number(value) : NaN;

/** A note as E2, F#3, Bb1 or a MIDI number */
function parseNote(text: string): number {
    if (/^\d+$/.test(text)) return Number(text);
    const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(text);
    if (!match) return NaN;
    const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    return (Number(match[3]) + 1) * 12 + steps[match[1].toUpperCase()] + (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0);
}

const tuningText = (tuning: number[]) => tuning.map((note) => noteName(note)).join(" ");

function askTrack(index: number | null) {
    if (!score) return;
    const presetOptions = Object.entries(form.TRACK_PRESETS).map(([key, preset]) => ({ value: key, label: preset.name }));
    if (index === null) {
        return ask("Add a track", [
            { key: "preset", label: "Instrument", type: "select", value: "guitar", options: presetOptions },
            { key: "name", label: "Name (empty: the instrument)", type: "text", value: "" },
        ], ({ preset, name }) => {
            const setup = { ...form.TRACK_PRESETS[preset] };
            if (name) setup.name = name;
            return commit(`Track ${setup.name} added`, (s) => form.addTrack(s, setup, settings));
        });
    }
    const track = score.tracks[index];
    const staff = track.staves[0];
    ask(`Track ${track.name || index + 1}`, [
        { key: "name", label: "Name", type: "text", value: track.name },
        { key: "program", label: "Sound (MIDI program 0–127)", type: "number", value: String(track.playbackInfo.program) },
        { key: "tuning", label: "Strings, highest first", type: "text", value: tuningText(staff.tuning), hint: "Notes such as E4 B3 G3 D3 A2 E2. Strings added go below." },
        { key: "capo", label: "Capo fret", type: "number", value: String(staff.capo) },
    ], ({ name, program, tuning, capo }) => {
        const notes = tuning.split(/[\s,]+/).filter(Boolean).map(parseNote);
        if (notes.some(Number.isNaN)) return say("Write each string as a note such as E2 or F#3", true);
        return commit(`Track ${name} changed`, (s) => form.setupTrack(s, index, { name, program: integer(program), tuning: notes, capo: integer(capo) }));
    });
}

// ---------------------------------------------------------------- Actions

const target = computed(() => {
    version.value;
    if (selection.value.picks?.length && !selection.value.anchor) return `${selectionSize.value} picked notes`;
    if (selection.value.anchor) return `${selectionSize.value} selected beats`;
    if (!info.value) return "";
    return info.value.hasNote ? `the note on string ${info.value.line}` : `beat ${info.value.beat} of bar ${info.value.bar}`;
});

/** Why an action cannot run now, null when it can */
function unavailable(item: Action): string | null {
    version.value;
    if (!score || !info.value) return "The score is loading";
    const strings = info.value.strings;
    switch (item.id) {
        case "undo":
            return history.canUndo ? null : "Nothing to undo";
        case "redo":
            return history.canRedo ? null : "Nothing to redo";
        case "paste":
            return clipboard.length || barClip ? null : "Copy or cut beats or bars first";
        case "fillRests":
            return problems.value.some((p) => p.bar === place.value.bar && p.voice === place.value.voice && p.actual < p.expected) ? null : "Nothing is missing in this bar";
        case "deleteBar":
            return score.masterBars.length > 1 ? null : "A score keeps at least one bar";
        case "deleteTrack":
            return score.tracks.length > 1 ? null : "A score keeps at least one track";
        case "trackSettings":
            return score.tracks[place.value.track].staves[0].isPercussion ? "Drum tracks keep their kit" : null;
        case "fret":
            return strings ? null : "This track has no strings";
        case "apply":
        case "applyCopy":
        case "discard":
            return changed.value || onOtherBase.value ? null : "There are no changes";
    }
    if (item.scope === "note") {
        if (!strings) return "This track has no strings";
        if (info.value.hasNote) return null;
        // A technique can go on the selected notes, wherever the cursor is
        const sel = selection.value;
        const selected = (NOTE_MARKS[item.id] || ON_SELECTED_NOTES.has(item.id)) && (sel.anchor || sel.picks?.length) && ops.selectedNotes(score, sel).some((at) => ops.noteOf(score!, at));
        return selected || (item.id === "deleteNote" && sel.picks?.length) ? null : "There is no note on this string";
    }
    return null;
}

const commands = computed<Command[]>(() => {
    version.value;
    const mode = palette.value;
    return ACTIONS.filter((item) => mode !== "context" || item.context).map((item) => ({
        id: item.id,
        label: item.label,
        keys: keysOf(item, invertDuration.value).map((key) => keyLabel(key)),
        disabled: unavailable(item),
    }));
});

const helpGroups = computed(() => {
    const names: Record<string, string> = {
        view: "Cursor and view",
        selection: "Selection, rhythm and beat techniques",
        note: "Notes and techniques",
        beat: "Beats, chords and texts",
        bar: "Bars and form",
        track: "Tracks",
        edit: "Undo",
    };
    return Object.entries(names).map(([scope, name]) => ({
        name,
        items: ACTIONS.filter((item) =>
            item.scope === scope && !/^(duration|tuplet\d|voice\d)/.test(item.id) || (scope === "beat" && item.id === "tuplet3") || (scope === "view" && item.id === "voice1")
        ).map((item) => ({
            label: item.id === "voice1" ? "Voice 1 to 4" : item.id === "tuplet3" ? "Group of 2 to 9" : item.label,
            keys: item.id === "voice1"
                ? keyLabel("Ctrl+Alt+1–4")
                : item.id === "tuplet3"
                ? keyLabel("Ctrl+Alt+Shift+2–9")
                : keysOf(item, invertDuration.value).map((key) => keyLabel(key)).join(" · ") || "No shortcut",
        })),
    }));
});

function setInvert(value: boolean) {
    invertDuration.value = value;
    localStorage.setItem(INVERT_KEY, String(value));
}

function setHear(value: boolean) {
    hear.value = value;
    localStorage.setItem(HEAR_KEY, String(value));
    say(value ? "The notes sound while writing" : "The notes are silent while writing");
}

function typeDigit(digit: number) {
    const now = performance.now();
    const p = place.value;
    const last = ops.maxFret(ops.staffOf(score!, p));
    const same = pendingDigit && pendingDigit.place.bar === p.bar && pendingDigit.place.beat === p.beat && pendingDigit.place.string === p.string && pendingDigit.place.voice === p.voice &&
        pendingDigit.place.track === p.track;
    if (same && pendingDigit!.value > 0 && now - pendingDigit!.time < SECOND_DIGIT && pendingDigit!.value * 10 + digit <= last) {
        const value = pendingDigit!.value * 10 + digit;
        pendingDigit = null;
        pendingText.value = "";
        commit(`Fret ${value}`, (s) => ops.setFret(s, p, value), { merge: true, listen: true });
        return;
    }
    if (commit(`Fret ${digit}`, (s) => ops.setFret(s, p, digit), { listen: true })) {
        pendingDigit = digit > 0 && digit * 10 <= last ? { place: { ...p }, value: digit, time: now } : null;
        pendingText.value = pendingDigit ? `${digit}… type another digit for ${digit}0–${Math.min(digit * 10 + 9, last)}` : "";
    }
}

/** Changes that act on the note or the beat of the cursor, and how they are named */
const NOTE_CHANGES: Record<string, [string, (s: Score, p: Place) => Outcome]> = {
    noteLeft: ["Note moved back", (s, p) => ops.moveInTime(s, p, -1)],
    noteRight: ["Note moved forward", (s, p) => ops.moveInTime(s, p, 1)],
    noteUpPitch: ["String above, same pitch", (s, p) => ops.moveToString(s, p, 1, "pitch")],
    noteDownPitch: ["String below, same pitch", (s, p) => ops.moveToString(s, p, -1, "pitch")],
    noteUpFret: ["String above, same fret", (s, p) => ops.moveToString(s, p, 1, "fret")],
    noteDownFret: ["String below, same fret", (s, p) => ops.moveToString(s, p, -1, "fret")],
    fretUp: ["One fret up", (s, p) => ops.shiftFret(s, p, 1)],
    fretDown: ["One fret down", (s, p) => ops.shiftFret(s, p, -1)],
    octaveUp: ["One octave up", (s, p) => ops.shiftFret(s, p, 12)],
    octaveDown: ["One octave down", (s, p) => ops.shiftFret(s, p, -12)],
    triplet: ["Triplet", (s, p) => ops.toggleTuplet(s, p, 3)],
    tie: ["Tie", (s, p) => ops.toggleTie(s, p)],
    tieBeat: ["Beat tied", (s, p) => fx.toggleTieBeat(s, p)],
    fermata: ["Fermata", (s, p) => ops.toggleFermata(s, p)],
    insertBefore: ["Beat inserted before", (s, p) => ops.insertBeat(s, p, false)],
    insertAfter: ["Beat inserted after", (s, p) => ops.insertBeat(s, p, true)],
    fillRests: ["Bar completed with rests", (s, p) => ops.fillRests(s, p)],
    fixBar: ["Bar length fixed", (s, p) => form.fixBarDuration(s, p)],
    dead: ["Dead note", (s, p) => ops.toggleNoteFlag(s, p, "isDead")],
    ghost: ["Ghost note", (s, p) => ops.toggleNoteFlag(s, p, "isGhost")],
    palmMute: ["Palm mute", (s, p) => ops.toggleNoteFlag(s, p, "isPalmMute")],
    letRing: ["Let ring", (s, p) => ops.toggleNoteFlag(s, p, "isLetRing")],
    staccato: ["Staccato", (s, p) => ops.toggleNoteFlag(s, p, "isStaccato")],
    accent: ["Accent", (s, p) => ops.toggleAccent(s, p, false)],
    heavyAccent: ["Heavy accent", (s, p) => ops.toggleAccent(s, p, true)],
    hammer: ["Hammer-on or pull-off", (s, p) => ops.toggleHammer(s, p)],
    slide: ["Slide", (s, p) => ops.toggleSlide(s, p)],
    slideShift: ["Slide with a new attack", (s, p) => fx.toggleSlideOut(s, p, "shift")],
    slideInBelow: ["Slide in from below", (s, p) => fx.toggleSlideIn(s, p, true)],
    slideInAbove: ["Slide in from above", (s, p) => fx.toggleSlideIn(s, p, false)],
    slideOutDown: ["Slide out downwards", (s, p) => fx.toggleSlideOut(s, p, "outDown")],
    slideOutUp: ["Slide out upwards", (s, p) => fx.toggleSlideOut(s, p, "outUp")],
    trill: ["Trill", (s, p) => fx.toggleTrill(s, p)],
    harmonic: ["Natural harmonic", (s, p) => fx.toggleHarmonic(s, p, "natural")],
    artificialHarmonic: ["Artificial harmonic", (s, p) => fx.toggleHarmonic(s, p, "artificial")],
    vibrato: ["Vibrato", (s, p) => ops.toggleVibrato(s, p, false)],
    wideVibrato: ["Wide vibrato", (s, p) => ops.toggleVibrato(s, p, true)],
    duplicateBar: ["Bar copied over the next one", (s, p) => form.duplicateBarInTrack(s, p, settings)],
};

/** Whether a note has the technique of a change: these go on every selected note at once */
const NOTE_MARKS: Record<string, (note: alphaTab.model.Note) => boolean> = (() => {
    const { model } = alphaTab;
    return {
        dead: (n) => n.isDead,
        ghost: (n) => n.isGhost,
        palmMute: (n) => n.isPalmMute,
        letRing: (n) => n.isLetRing,
        staccato: (n) => n.isStaccato,
        accent: (n) => n.accentuated === model.AccentuationType.Normal,
        heavyAccent: (n) => n.accentuated === model.AccentuationType.Heavy,
        hammer: (n) => n.isHammerPullOrigin,
        slide: (n) => n.slideOutType === model.SlideOutType.Legato,
        slideShift: (n) => n.slideOutType === model.SlideOutType.Shift,
        slideOutDown: (n) => n.slideOutType === model.SlideOutType.OutDown,
        slideOutUp: (n) => n.slideOutType === model.SlideOutType.OutUp,
        slideInBelow: (n) => n.slideInType === model.SlideInType.IntoFromBelow,
        slideInAbove: (n) => n.slideInType === model.SlideInType.IntoFromAbove,
        trill: (n) => n.trillValue >= 0,
        harmonic: (n) => n.harmonicType === model.HarmonicType.Natural,
        artificialHarmonic: (n) => n.harmonicType === model.HarmonicType.Artificial,
        vibrato: (n) => n.vibrato === model.VibratoType.Slight,
        wideVibrato: (n) => n.vibrato === model.VibratoType.Wide,
    };
})();

/** Marks that go on the selected notes by themselves (score-marks) */
const ON_SELECTED_NOTES = new Set(["tenuto", "stringNumber", "leftFinger", "rightFinger"]);

/** The change on each selected note. It is done if it can be done on one of them. */
function onEveryNote(s: Score, sel: Selection, change: (s: Score, p: Place) => Outcome, only?: (p: Place) => boolean): Outcome {
    let error: string | undefined;
    let done = false;
    for (const at of ops.selectedNotes(s, sel)) {
        if (!ops.noteOf(s, at) || (only && !only(at))) continue;
        const outcome = change(s, at);
        if (outcome.error) error ??= outcome.error;
        else done = true;
    }
    return done ? {} : { error: error ?? "Select notes first: rests take no technique" };
}

/** On for all the selected notes, or off for all when they all had it */
function toggleOnNotes(s: Score, sel: Selection, has: (note: alphaTab.model.Note) => boolean, change: (s: Score, p: Place) => Outcome): Outcome {
    const notes = ops.selectedNotes(s, sel).filter((at) => ops.noteOf(s, at));
    const allOn = notes.length > 0 && notes.every((at) => has(ops.noteOf(s, at)!));
    return onEveryNote(s, sel, change, (at) => has(ops.noteOf(s, at)!) === allOn);
}

/** Changes that act on every selected beat */
const BEAT_CHANGES: Record<string, [string, (s: Score, sel: Selection) => Outcome]> = {
    shorter: ["Shorter figure", (s, sel) => ops.stepDuration(s, sel, false)],
    longer: ["Longer figure", (s, sel) => ops.stepDuration(s, sel, true)],
    dot: ["Dot", (s, sel) => ops.toggleDots(s, sel, 1)],
    doubleDot: ["Double dot", (s, sel) => ops.toggleDots(s, sel, 2)],
    rest: ["Rest", (s, sel) => ops.makeRests(s, sel)],
    graceBefore: ["Grace note before the beat", (s, sel) => fx.toggleGrace(s, sel, false)],
    graceOn: ["Grace note on the beat", (s, sel) => fx.toggleGrace(s, sel, true)],
    crescendo: ["Crescendo", (s, sel) => fx.toggleCrescendo(s, sel, false)],
    decrescendo: ["Diminuendo", (s, sel) => fx.toggleCrescendo(s, sel, true)],
    whammy: ["Whammy bar dive", (s, sel) => fx.toggleWhammy(s, sel)],
    barVibrato: ["Vibrato with the bar", (s, sel) => fx.toggleBeatVibrato(s, sel, false)],
    wideBarVibrato: ["Wide vibrato with the bar", (s, sel) => fx.toggleBeatVibrato(s, sel, true)],
    tremolo8: ["Tremolo picking in eighths", (s, sel) => fx.toggleTremolo(s, sel, 1)],
    tremolo16: ["Tremolo picking in sixteenths", (s, sel) => fx.toggleTremolo(s, sel, 2)],
    tremolo32: ["Tremolo picking in thirty-seconds", (s, sel) => fx.toggleTremolo(s, sel, 3)],
    wahOpen: ["Wah open", (s, sel) => fx.toggleWah(s, sel, true)],
    wahClosed: ["Wah closed", (s, sel) => fx.toggleWah(s, sel, false)],
    pickDown: ["Downstroke", (s, sel) => fx.togglePickStroke(s, sel, true)],
    pickUp: ["Upstroke", (s, sel) => fx.togglePickStroke(s, sel, false)],
    brushDown: ["Strum down", (s, sel) => fx.toggleBrush(s, sel, "brushDown")],
    brushUp: ["Strum up", (s, sel) => fx.toggleBrush(s, sel, "brushUp")],
    arpeggioDown: ["Arpeggio down", (s, sel) => fx.toggleBrush(s, sel, "arpeggioDown")],
    arpeggioUp: ["Arpeggio up", (s, sel) => fx.toggleBrush(s, sel, "arpeggioUp")],
    rasgueado: ["Rasgueado", (s, sel) => fx.toggleRasgueado(s, sel)],
    tap: ["Tapping", (s, sel) => fx.toggleBeatFlag(s, sel, "tap")],
    slap: ["Slap", (s, sel) => fx.toggleBeatFlag(s, sel, "slap")],
    pop: ["Pop", (s, sel) => fx.toggleBeatFlag(s, sel, "pop")],
    deadSlap: ["Dead slap", (s, sel) => fx.toggleBeatFlag(s, sel, "deadSlapped")],
    golpeFinger: ["Golpe with a finger", (s, sel) => fx.toggleGolpe(s, sel, false)],
    golpeThumb: ["Golpe with the thumb", (s, sel) => fx.toggleGolpe(s, sel, true)],
    clone: ["Repeated to the end of the bar", (s, sel) => ops.cloneToBarEnd(s, sel, settings)],
};

/** Ones that sound when they are done, to hear what changed */
const HEARD = new Set(["noteUpPitch", "noteDownPitch", "noteUpFret", "noteDownFret", "fretUp", "fretDown", "octaveUp", "octaveDown", "dead", "ghost", "harmonic", "artificialHarmonic", "bend"]);

function run(idOf: string) {
    if (!score) return;
    const item = actionById.get(idOf);
    const why = item && unavailable(item);
    if (why && idOf !== "fret") return say(why, true);
    const p = place.value;
    const sel = selection.value;
    const [fromBar, toBar] = form.selectedBars(sel);
    if (!idOf.startsWith("fret")) {
        pendingDigit = null;
        pendingText.value = "";
    }
    const tuplet = /^tuplet(\d)$/.exec(idOf);
    const duration = /^duration(\d+)$/.exec(idOf);
    const voice = /^voice(\d)$/.exec(idOf);
    if (tuplet) return commit(`Group of ${tuplet[1]}`, (s) => ops.toggleTuplet(s, p, Number(tuplet[1])));
    if (duration) return commit(`Figure 1/${duration[1]}`, (s) => ops.setDuration(s, sel, Number(duration[1])));
    if (voice) return switchVoice(Number(voice[1]) - 1);
    if (NOTE_CHANGES[idOf]) {
        const [label, change] = NOTE_CHANGES[idOf];
        const has = NOTE_MARKS[idOf];
        // A technique goes on every selected note; the other changes act on the cursor
        if (has && ops.selectedNotes(score!, sel).length > 1) return commit(label, (s) => toggleOnNotes(s, sel, has, change), { listen: HEARD.has(idOf) });
        return commit(label, (s) => change(s, p), { listen: HEARD.has(idOf) });
    }
    const dynamicName = /^dynamic-(\w+)$/.exec(idOf);
    if (dynamicName) return commit(`Dynamics ${dynamicName[1]}`, (s) => fx.setDynamics(s, sel, dynamicName[1] as fx.Dynamic));
    const ottava = /^ottava(\w+)$/.exec(idOf);
    if (ottava) return commit(ottava[1], (s) => mk.toggleOttava(s, sel, ottava[1] as mk.OttavaName));
    if (BEAT_CHANGES[idOf]) {
        const [label, change] = BEAT_CHANGES[idOf];
        return commit(label, (s) => change(s, sel));
    }
    const bars = fromBar === toBar ? `bar ${fromBar + 1}` : `bars ${fromBar + 1}–${toBar + 1}`;
    switch (idOf) {
        case "previousBeat":
            return moveBeat(-1);
        case "nextBeat":
            return moveBeat(1);
        case "stringUp":
            return moveString(1);
        case "stringDown":
            return moveString(-1);
        case "previousBar":
            return moveBar(-1);
        case "nextBar":
            return moveBar(1);
        case "firstBeat":
            return moveTo({ beat: 0 });
        case "lastBeat":
            return moveTo({ beat: info.value!.beats - 1 });
        case "selectLeft":
            return moveBeat(-1, true);
        case "selectRight":
            return moveBeat(1, true);
        case "selectBarLeft":
            return moveBar(-1, true);
        case "selectBarRight":
            return moveBar(1, true);
        case "selectAll":
            return selectAll();
        case "undo":
            return undo();
        case "redo":
            return redo();
        case "deleteNote":
            if (sel.picks?.length && !sel.anchor) {
                return commit("Notes deleted", (s) => {
                    const outcome = onEveryNote(s, sel, (score, at) => ops.deleteNote(score, at));
                    return outcome.error ? outcome : { anchor: null };
                });
            }
            if (sel.anchor) return commit("Notes deleted", (s) => ops.makeRests(s, sel));
            return commit("Note deleted", (s) => ops.deleteNote(s, p));
        case "deleteNoteBack":
            if (commit("Note deleted", (s) => ops.deleteNote(s, p))) moveBeat(-1);
            return;
        case "deleteBeat":
            return commit(sel.anchor ? "Beats deleted" : "Beat deleted", (s) => ops.deleteBeats(s, sel));
        case "transpose":
            return ask("Transpose the selection", [{ key: "semitones", label: "Semitones (negative goes down)", type: "number", value: "2" }], ({ semitones }) => {
                const value = integer(semitones);
                return commit(`Transposed ${value > 0 ? "+" : ""}${value}`, (s) => form.transpose(s, sel.anchor ? sel : { place: p, anchor: { bar: p.bar, beat: p.beat } }, value));
            });
        case "copy":
            clipboard = ops.copyBeats(score, sel);
            lastClip = "beats";
            return say(`${clipboard.length} beat${clipboard.length > 1 ? "s" : ""} copied`);
        case "cut": {
            const copied = ops.copyBeats(score, sel);
            if (commit("Cut", (s) => ops.makeRests(s, sel))) {
                clipboard = copied;
                lastClip = "beats";
            }
            return;
        }
        case "copyBars":
            barClip = form.copyBars(score, fromBar, toBar);
            lastClip = "bars";
            return say(`${bars[0].toUpperCase()}${bars.slice(1)} copied, in every track`);
        case "cutBars": {
            const copied = form.copyBars(score, fromBar, toBar);
            if (commit(`${bars[0].toUpperCase()}${bars.slice(1)} cut`, (s) => form.deleteBars(s, fromBar, toBar))) {
                barClip = copied;
                lastClip = "bars";
            }
            return;
        }
        case "paste":
            if (lastClip === "bars" && barClip) {
                const clip = barClip;
                return commit(`${clip.bars.length} bar${clip.bars.length > 1 ? "s" : ""} pasted`, (s) => form.pasteBars(s, p.bar, clip, settings));
            }
            if (!clipboard.length) return say("Copy or cut beats or bars first", true);
            return commit("Pasted", (s) => pasteHere(s, p, false));
        case "duplicateBars":
            return commit(
                `${bars[0].toUpperCase()}${bars.slice(1)} duplicated`,
                (s) => ({ ...form.duplicateBars(s, fromBar, toBar, settings), place: { ...p, bar: toBar + 1, beat: 0 }, anchor: null }),
            );
        case "insertBarBefore":
            return commit("Bar inserted before", (s) => ({ ...form.insertBars(s, p.bar), place: { ...p, beat: 0 }, anchor: null }));
        case "insertBarAfter":
            return commit("Bar inserted after", (s) => ({ ...form.insertBars(s, p.bar + 1), place: { ...p, bar: p.bar + 1, beat: 0 }, anchor: null }));
        case "deleteBar":
            return commit(`${bars[0].toUpperCase()}${bars.slice(1)} deleted`, (s) => ({ ...form.deleteBars(s, fromBar, toBar), place: { ...p, bar: fromBar, beat: 0 }, anchor: null }));
        case "appendBar":
            return commit("Bar added at the end", ops.appendBar);
        case "anacrusis":
            return commit(score.masterBars[0].isAnacrusis ? "The first bar is complete again" : "The first bar is a pickup", ops.toggleAnacrusis);
        case "timeSignature": {
            const master = score.masterBars[p.bar];
            return ask(
                `Time signature from bar ${p.bar + 1}`,
                [
                    { key: "numerator", label: "Beats per bar", type: "number", value: String(master.timeSignatureNumerator) },
                    {
                        key: "denominator",
                        label: "Beat value",
                        type: "select",
                        value: String(master.timeSignatureDenominator),
                        options: [1, 2, 4, 8, 16, 32].map((value) => ({ value: String(value), label: `1/${value}` })),
                    },
                ],
                ({ numerator, denominator }) => commit(`Time signature ${numerator}/${denominator}`, (s) => form.setTimeSignature(s, p.bar, integer(numerator), integer(denominator))),
                "It lasts until the next change. Bars that no longer fit are shown so that you complete them.",
            );
        }
        case "tempo": {
            const master = score.masterBars[p.bar];
            const current = master.tempoAutomations[0]?.value ?? (p.bar === 0 ? score.tempo : "");
            return ask(
                `Tempo from bar ${p.bar + 1}`,
                [{ key: "bpm", label: "Quarter notes per minute (empty takes it out)", type: "number", value: String(current) }],
                ({ bpm }) => commit(bpm ? `Tempo ${bpm}` : "Tempo change taken out", (s) => form.setTempo(s, p.bar, bpm ? Number(bpm) : null)),
            );
        }
        case "section":
            return ask(
                `Section at bar ${p.bar + 1}`,
                [{ key: "text", label: "Name, such as Verse or Chorus (empty takes it out)", type: "text", value: score.masterBars[p.bar].section?.text ?? "" }],
                ({ text }) => commit(text ? `Section ${text}` : "Section taken out", (s) => form.setSection(s, p.bar, text)),
            );
        case "doubleBar":
            return commit("Double bar line", (s) => form.toggleDoubleBar(s, p.bar));
        case "repeatStart":
            return commit("Start of repeat", (s) => form.toggleRepeatStart(s, p.bar));
        case "repeatEnd": {
            const count = score.masterBars[p.bar].repeatCount;
            return ask(
                `End of repeat at bar ${p.bar + 1}`,
                [{ key: "times", label: "Times it is played in all (0 takes it out)", type: "number", value: String(count || 2) }],
                ({ times }) => commit(integer(times) ? `Played ${times} times` : "End of repeat taken out", (s) => form.setRepeatEnd(s, p.bar, integer(times))),
            );
        }
        case "endings": {
            const mask = score.masterBars[p.bar].alternateEndings;
            const passes = [1, 2, 3, 4, 5, 6, 7, 8].filter((pass) => mask & (1 << (pass - 1)));
            return ask(
                `Alternate endings at bar ${p.bar + 1}`,
                [{ key: "passes", label: "Passes that play this bar, such as 1 or 1,2 (empty takes them out)", type: "text", value: passes.join(",") }],
                ({ passes }) => {
                    const list = passes.split(/[\s,]+/).filter(Boolean).map(integer);
                    return commit(list.length ? `Ending ${list.join(", ")}` : "Endings taken out", (s) => form.setAlternateEndings(s, p.bar, list));
                },
            );
        }
        case "bend": {
            const note = ops.noteOf(score, p)!;
            const kinds = [
                { value: "bend", label: "Bend" },
                { value: "bendRelease", label: "Bend and release" },
                { value: "release", label: "Release" },
                { value: "prebend", label: "Pre-bend" },
                { value: "", label: "No bend" },
            ];
            return ask("Bend", [
                { key: "kind", label: "Kind", type: "select", value: note.bendType === alphaTab.model.BendType.None ? "bend" : "", options: kinds },
                {
                    key: "amount",
                    label: "Amount",
                    type: "select",
                    value: "4",
                    options: [{ value: "1", label: "¼ tone" }, { value: "2", label: "½ tone" }, { value: "4", label: "Full tone" }, { value: "6", label: "1½ tones" }, {
                        value: "8",
                        label: "2 tones",
                    }],
                },
            ], ({ kind, amount }) => commit(kind ? "Bend" : "Bend taken out", (s) => fx.setBend(s, p, (kind || null) as fx.BendKind | null, integer(amount)), { listen: true }));
        }
        case "dynamics":
            return ask(
                "Dynamics",
                [{ key: "value", label: "From soft to loud", type: "select", value: "mf", options: fx.DYNAMICS.map((value) => ({ value, label: value })) }],
                ({ value }) => commit(`Dynamics ${value}`, (s) => fx.setDynamics(s, sel, value as fx.Dynamic)),
            );
        case "chord":
        case "fingerings": {
            const beat = ops.beatOf(score, p);
            const staff = ops.staffOf(score, p);
            const chord = beat?.chordId ? staff.chords?.get(beat.chordId) : null;
            chordDialog.value = { name: fx.chordNameAt(score, p) ?? "", diagram: chord?.showDiagram ?? false, place: { ...p } };
            return nextTick(() => document.querySelector<HTMLInputElement>(".chord-dialog input")?.focus());
        }
        case "detectChord":
            return commit("Chord named from the notes", (s) => fx.detectChordAt(s, sel.anchor ? sel : { place: p, anchor: null }));
        case "fingering":
        case "previousFingering": {
            let label = "";
            if (
                commit("Fingering", (s) => {
                    const outcome = fx.nextFingering(s, p, idOf === "fingering" ? 1 : -1);
                    label = outcome.label ?? "";
                    return outcome;
                }, { listen: true })
            ) say(label);
            return;
        }
        case "scale": {
            const current = chords.readScale(ops.beatOf(score, p)?.text);
            const lowest = tuning.value[0] ?? 40;
            scaleDialog.value = { root: current?.root ?? lowest % 12, scale: current?.scale ?? "minorPentatonic", position: current?.position ?? 5, place: { ...p } };
            return nextTick(() => document.querySelector<HTMLElement>(".scale-dialog select")?.focus());
        }
        case "lyrics": {
            const current = fx.readLyrics(score, p.track);
            return ask("Lyrics of the track", [
                {
                    key: "text",
                    label: "Words, one for each beat with notes",
                    type: "textarea",
                    value: current.text,
                    hint: "A hyphen splits a word in syllables (to-ge-ther). Empty takes the lyrics out.",
                },
                { key: "start", label: "From bar", type: "number", value: String(current.text ? current.startBar + 1 : p.bar + 1) },
            ], ({ text, start }) => commit(text ? "Lyrics written" : "Lyrics taken out", (s) => fx.setLyrics(s, p.track, text, integer(start) - 1)));
        }
        case "text":
            return ask(
                "Annotation over the beat",
                [{ key: "text", label: "Text (empty takes it out)", type: "text", value: ops.beatOf(score, p)?.text ?? "" }],
                ({ text }) => commit(text ? "Annotation written" : "Annotation taken out", (s) => fx.setText(s, p, text)),
            );
        case "pasteInsert":
            if (lastClip === "bars" && barClip) {
                const clip = barClip;
                return commit(`${clip.bars.length} bar${clip.bars.length > 1 ? "s" : ""} inserted`, (s) => form.pasteBars(s, p.bar, clip, settings, true));
            }
            if (!clipboard.length) return say("Copy or cut beats or bars first", true);
            return commit("Pasted making room", (s) => pasteHere(s, p, true));
        case "pasteRhythm":
            if (!clipboard.length) return say("Copy beats first: their rhythm is pasted", true);
            return commit("Rhythm pasted", (s) => pasteRhythm(s, p));
        case "lyric":
            return ask(
                "Lyrics of the beat",
                [{ key: "text", label: "Syllable or word sung here (empty takes it out)", type: "text", value: ops.beatOf(score, p)?.lyrics?.[0] ?? "" }],
                ({ text }) => commit(text ? "Lyrics written" : "Lyrics taken out", (s) => fx.setLyric(s, p, text)),
            );
        case "addTrack":
            return askTrack(null);
        case "trackSettings":
            return askTrack(p.track);
        case "duplicateTrack":
            return commit("Track duplicated", (s) => form.duplicateTrack(s, p.track, settings));
        case "deleteTrack":
            if (!confirm(`Delete the track ${info.value!.track} and all its notes? Undo brings it back.`)) return;
            return commit(`Track ${info.value!.track} deleted`, (s) => form.deleteTrack(s, p.track));
        case "hearNotes":
            return setHear(!hear.value);
        case "tenuto":
            return commit("Tenuto", (s) => mk.toggleTenuto(s, sel));
        case "stringNumber":
            return commit("String number", (s) => mk.toggleStringNumber(s, sel));
        case "leftFinger":
        case "rightFinger": {
            const hand = idOf === "leftFinger" ? "left" : "right";
            const note = ops.noteOf(score, p);
            const current = note ? (hand === "left" ? note.leftHandFinger : note.rightHandFinger) : -2;
            return ask(
                hand === "left" ? "Finger of the fretting hand" : "Finger of the picking hand",
                [{ key: "finger", label: "Finger", type: "select", value: String(current < 0 ? 1 : current), options: mk.FINGERS.map((f) => ({ value: String(f.value), label: f.label })) }],
                ({ finger }) => commit(Number(finger) < 0 ? "Fingering taken out" : "Fingering", (s) => mk.setFinger(s, sel, hand, Number(finger))),
            );
        }
        case "stemsUp":
            return commit("Stems up", (s) => mk.setStems(s, sel, "up"));
        case "stemsDown":
            return commit("Stems down", (s) => mk.setStems(s, sel, "down"));
        case "stemsAuto":
            return commit("Stems as laid out", (s) => mk.setStems(s, sel, null));
        case "clef": {
            const C = alphaTab.model.Clef;
            const clefs = [{ value: C.G2, label: "Treble (G)" }, { value: C.F4, label: "Bass (F)" }, { value: C.C3, label: "Alto (C3)" }, { value: C.C4, label: "Tenor (C4)" }, {
                value: C.Neutral,
                label: "Neutral",
            }];
            return ask(
                `Clef from bar ${p.bar + 1}`,
                [{ key: "clef", label: "Clef", type: "select", value: String(ops.staffOf(score, p).bars[p.bar].clef), options: clefs.map((c) => ({ value: String(c.value), label: c.label })) }],
                ({ clef }) => commit("Clef", (s) => mk.setClef(s, p, Number(clef))),
                "It lasts until the next change, in this track. The tablature does not change.",
            );
        }
        case "keySignature": {
            const bar = ops.staffOf(score, p).bars[p.bar];
            const minor = bar.keySignatureType === alphaTab.model.KeySignatureType.Minor;
            return ask(
                `Key signature from bar ${p.bar + 1}`,
                [
                    { key: "mode", label: "Mode", type: "select", value: minor ? "minor" : "major", options: [{ value: "major", label: "Major" }, { value: "minor", label: "Minor" }] },
                    {
                        key: "key",
                        label: "Key",
                        type: "select",
                        value: String(bar.keySignature),
                        options: mk.KEYS.map((k) => ({
                            value: String(k.value),
                            label: `${k.major} major / ${k.minor} minor (${k.value === 0 ? "no" : Math.abs(k.value)}${k.value < 0 ? "♭" : k.value > 0 ? "♯" : ""})`,
                        })),
                    },
                ],
                ({ key, mode }) => commit("Key signature", (s) => mk.setKeySignature(s, p.bar, Number(key), mode === "minor")),
                "It lasts until the next change, in every track.",
            );
        }
        case "tripletFeel":
            return ask(
                `Triplet feel from bar ${p.bar + 1}`,
                [{
                    key: "feel",
                    label: "Feel",
                    type: "select",
                    value: String(score.masterBars[p.bar].tripletFeel),
                    options: mk.TRIPLET_FEELS.map((f) => ({ value: String(f.value), label: f.label })),
                }],
                ({ feel }) => commit("Triplet feel", (s) => mk.setTripletFeel(s, p.bar, Number(feel))),
                "It lasts until the next change, and it is heard.",
            );
        case "simile":
            return commit("Repeat the bar before", (s) => mk.toggleSimile(s, p, false));
        case "simileDouble":
            return commit("Repeat the two bars before", (s) => mk.toggleSimile(s, p, true));
        case "direction":
            return ask(
                `Segno, coda or jump at bar ${p.bar + 1}`,
                [{ key: "direction", label: "Mark (the same again takes it out)", type: "select", value: "1", options: mk.DIRECTIONS.map((d) => ({ value: String(d.value), label: d.label })) }],
                ({ direction }) => commit(mk.DIRECTIONS.find((d) => String(d.value) === direction)!.label, (s) => mk.toggleDirection(s, p.bar, Number(direction))),
            );
        case "tuplet":
            return ask(
                "Group of notes in the time of this beat",
                [{ key: "count", label: "Notes in the group", type: "select", value: "5", options: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ value: String(n), label: String(n) })) }],
                ({ count }) => run(`tuplet${count}`),
            );
        case "rehearse":
            return emit("rehearse");
        case "mode":
            return setMode(mode.value === "edit" ? "play" : "edit");
        case "commands":
            return openPalette("search");
        case "contextBar":
            return openPalette("context");
        case "escape":
            if (favoriteMenu.value) return closeFavoriteMenuNow();
            if (palette.value) return closePalette();
            if (sel.anchor || sel.picks?.length) {
                selection.value = { place: p, anchor: null };
                drawCursor();
                return say("Selection cleared");
            }
            return;
        case "download":
            return download();
        case "apply":
        case "applyCopy":
        case "discard":
            confirming.value = idOf;
            return;
    }
}

/** The copied beats from the cursor; when the track ends first, bars are added for them */
function pasteHere(s: Score, p: Place, insert: boolean): Outcome {
    let outcome = ops.pasteBeats(s, p, clipboard, settings, insert);
    if (outcome.needBars) {
        form.insertBars(s, s.masterBars.length, outcome.needBars);
        outcome = { ...ops.pasteBeats(s, p, clipboard, settings, insert), structural: true };
    }
    return outcome;
}

/** The figures of the copied beats on the beats from the cursor, which keep their notes */
function pasteRhythm(s: Score, p: Place): Outcome {
    const staff = ops.staffOf(s, p);
    const list = ops.positions(staff, p.voice);
    const start = list.findIndex((item) => item.bar === p.bar && item.beat === p.beat);
    const targets = list.slice(start, start + clipboard.length);
    targets.forEach((item, i) => {
        const beat = ops.beatOf(s, { ...p, ...item })!;
        const copied = clipboard[i];
        beat.duration = copied.get("duration") as number;
        beat.dots = copied.get("dots") as number;
        beat.tupletNumerator = (copied.get("tupletnumerator") as number) ?? -1;
        beat.tupletDenominator = (copied.get("tupletdenominator") as number) ?? -1;
    });
    return {};
}

function saveChord(diagram: boolean) {
    const dialog = chordDialog.value;
    if (!dialog) return;
    chordDialog.value = null;
    const name = chords.chordName(dialog.name) ?? dialog.name.trim();
    commit(name ? `Chord ${name}` : "Chord taken out", (s) => fx.editChord(s, dialog.place, name, diagram));
}

function chooseFingering(frets: number[]) {
    const dialog = chordDialog.value;
    if (!dialog) return;
    chordDialog.value = null;
    const name = chords.chordName(dialog.name) ?? dialog.name.trim();
    commit(`${name}, played ${frets.map((fret) => fret < 0 ? "x" : fret).join(" ")}`, (s) => fx.applyFingering(s, dialog.place, name, frets), { listen: true });
}

function detectInDialog() {
    if (!score || !chordDialog.value) return;
    const name = fx.chordNameAt(score, chordDialog.value.place);
    if (name) chordDialog.value.name = name;
    else say("The notes of this beat do not make a chord that can be named", true);
}

function saveScale(remove = false) {
    const dialog = scaleDialog.value;
    if (!dialog) return;
    scaleDialog.value = null;
    const mark = remove ? null : { root: Number(dialog.root), scale: dialog.scale, position: Number(dialog.position) };
    commit(mark ? `Scale ${chords.NOTE_NAMES[mark.root]} ${chords.SCALES[mark.scale].label}` : "Scale diagram taken out", (s) => fx.setScale(s, dialog.place, mark));
}

function openPalette(mode: "search" | "context") {
    palette.value = palette.value === mode && mode === "search" ? null : mode;
}

function closePalette() {
    palette.value = pinned.value && palette.value === "context" ? "context" : null;
}

function runFromPalette(idOf: string) {
    const keep = palette.value === "context" && pinned.value;
    if (!keep) palette.value = null;
    (document.activeElement as HTMLElement | null)?.blur?.();
    run(idOf);
}

function setPinned(value: boolean) {
    pinned.value = value;
    if (!value) closePalette();
}

/**
 * The keys of the editor, before those of rehearsal (N04). A focused field or dialog keeps
 * them. Space is left to rehearsal: it plays from the cursor with its count-in and speed.
 * @returns whether the editor took the key
 */
function handleKey(e: KeyboardEvent): boolean {
    if (loading.value || loadError.value || !score) return false;
    if (e.defaultPrevented || isTextField(e.target) || confirming.value || showHelp.value || prompt.value || chordDialog.value || scaleDialog.value) return false;
    if ((e.target as HTMLElement | null)?.closest?.(".palette")) return false;
    const key = keyOf(e);
    // Buttons and links keep their own keys
    if ((key === "Space" || key === "Enter") && (e.target as HTMLElement | null)?.closest?.("button, a, select, summary")) return false;
    const item = actionForKey(key, invertDuration.value);
    if (!item || item.id === "play") return false;
    // Playing, only the keys that switch the mode or leave are the writer's
    if (mode.value === "play" && item.id !== "mode" && item.id !== "rehearse") return false;
    // Escape with nothing to close here goes on to rehearsal
    if (item.id === "escape" && !palette.value && !selection.value.anchor && !selection.value.picks?.length) return false;
    e.preventDefault();
    if (e.repeat && !/Arrow/.test(key) && !["Backspace", "Delete", "+", "-"].includes(key)) return true;
    if (item.id === "fret") {
        typeDigit(Number(key));
        return true;
    }
    run(item.id);
    return true;
}

/**
 * Playing, the score is clicked, dragged and looped as in rehearsal. Back to editing, the
 * cursor goes to the beat where the player is, so a click while playing also moves it.
 */
function setMode(next: "edit" | "play") {
    if (mode.value === next) return;
    mode.value = next;
    localStorage.setItem(MODE_KEY, next);
    props.api.settings.player.enableUserInteraction = next === "play" && userInteraction;
    if (next === "play") {
        seekToCursor();
        say("Listening: click, drag and loop as in rehearsal. M goes back to writing");
    } else {
        const beat = playerBeat();
        if (beat && score) {
            const string = place.value.string;
            selection.value = {
                place: ops.clampPlace(score, {
                    track: beat.voice.bar.staff.track.index,
                    staff: beat.voice.bar.staff.index,
                    bar: beat.voice.bar.index,
                    voice: beat.voice.index,
                    beat: beat.index,
                    string,
                }),
                anchor: null,
            };
        }
        say("Writing");
    }
    nextTick(() => drawCursor(next === "edit"));
}

/** The beat of the draft under the player cursor */
function playerBeat(): alphaTab.model.Beat | null {
    const api = props.api;
    if (!score || api.score !== score) return null;
    try {
        const found = api.tickCache?.findBeat(new Set([place.value.track]), api.tickPosition);
        return found?.beat ?? null;
    } catch {
        return null;
    }
}

function onBeforeUnload(e: BeforeUnloadEvent) {
    if (saveState.value === "pending" || saveState.value === "saving" || saveState.value === "failed") {
        save();
        e.preventDefault();
    }
}

/** Before leaving: true when the draft is safe */
async function confirmLeave(): Promise<boolean> {
    if (await flushSave()) return true;
    return confirm(`The draft could not be saved (${saveError.value}). Leave anyway and lose the last changes? Download a copy first to keep them.`);
}

const redraw = () => drawCursor();
const onRendered = () => drawCursor(false);
let lazyLoading = true;

/** Where the header of the song ends: the top block of the writer stays under it */
let userInteraction = true;

onMounted(() => {
    // The cursor is drawn in the coordinates of the score
    if (getComputedStyle(props.host).position === "static") props.host.style.position = "relative";
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("resize", redraw);
    props.host.addEventListener("click", onHostClick);
    props.host.addEventListener("dblclick", onHostDoubleClick);
    window.addEventListener("pointerdown", closeFavoriteMenu);
    window.addEventListener("resize", closeFavoriteMenuNow);
    props.host.addEventListener("pointerdown", onHostPointerDown);
    props.host.addEventListener("pointermove", onHostPointerMove);
    window.addEventListener("pointerup", onHostPointerUp);
    props.api.postRenderFinished.on(onRendered);
    // Clicks and drags on the score are the writer's: the loop of rehearsal is not made with them
    userInteraction = props.api.settings.player.enableUserInteraction;
    props.api.settings.player.enableUserInteraction = mode.value === "play" && userInteraction;
    // Drawn in parts as they come into view, each change would leave the score blank for a moment
    lazyLoading = props.api.settings.core.enableLazyLoading;
    props.api.settings.core.enableLazyLoading = false;
    load();
});

onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener("resize", redraw);
    props.host.removeEventListener("click", onHostClick);
    props.host.removeEventListener("dblclick", onHostDoubleClick);
    window.removeEventListener("pointerdown", closeFavoriteMenu);
    window.removeEventListener("resize", closeFavoriteMenuNow);
    props.host.removeEventListener("pointerdown", onHostPointerDown);
    props.host.removeEventListener("pointermove", onHostPointerMove);
    window.removeEventListener("pointerup", onHostPointerUp);
    props.api.postRenderFinished.off(onRendered);
    props.api.settings.player.enableUserInteraction = userInteraction;
    props.api.settings.core.enableLazyLoading = lazyLoading;
    clearTimeout(saveTimer);
    if (saveState.value === "pending") save();
});

defineExpose({ handleKey, confirmLeave });

const durations = ops.DURATIONS;

/** The tests reach the editor here */
(window as unknown as { scoreEditor?: unknown }).scoreEditor = {
    get score() {
        return score;
    },
    get json() {
        return json;
    },
    get selection() {
        return selection.value;
    },
    get api() {
        return props.api;
    },
    run,
    typeDigit,
};
</script>

<template>
    <div class="score-writer" :class="{ 'has-context': palette === 'context', playing: mode === 'play' }" :style="{ '--writer-top': `${headerHeight}px` }">
        <div class="writer-top">
            <div class="writer-head" role="toolbar" aria-label="Writing the score">
                <div class="mode" role="radiogroup" aria-label="Mode (M)">
                    <button type="button" role="radio" :aria-checked="mode === 'edit'" title="Write: clicks and keys write the score (M)"
                        @click="setMode('edit')"><font-awesome-icon icon="pen" /> Write</button>
                    <button type="button" role="radio" :aria-checked="mode === 'play'" title="Listen: click, drag and loop as in rehearsal (M)"
                        @click="setMode('play')"><font-awesome-icon icon="headphones" /> Listen</button>
                </div>
                <div class="state" :class="saveState" role="status" aria-live="polite">
                    <span>{{ saveLabel }}</span>
                    <template v-if="saveState === 'failed'">
                        <button type="button" class="btn btn-sm btn-warning" @click="save()">Retry</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary" @click="download()">Download a copy</button>
                    </template>
                </div>
                <div class="status" v-if="info">
                    <span>{{ info.track }}</span>
                    <span>Bar <strong>{{ info.bar }}</strong>/{{ info.bars }} ({{ info.meter }}{{ info.bar === 1 && info.anacrusis ? ", pickup" : "" }})</span>
                    <span>Beat <strong>{{ info.beat }}</strong>/{{ info.beats }}</span>
                    <span v-if="info.strings">String <strong>{{ info.line }}</strong> ({{ info.stringName }})</span>
                    <span>Voice {{ info.voice }}</span>
                    <span>{{ info.figure }} · {{ info.content }}</span>
                    <span v-if="selectionSize">{{ selectionSize }} selected</span>
                    <span v-if="pendingText" class="pending">{{ pendingText }}</span>
                </div>
                <span class="message" :class="{ error: message.error }" role="status" aria-live="polite" :title="message.text">{{ message.text }}</span>
                <div class="actions" v-if="!loading && !loadError">
                    <button type="button" class="btn btn-sm" :disabled="!history.canUndo || busy" :title="`Undo ${history.undoLabel} (Ctrl+Z)`" aria-label="Undo" @click="undo()" :key="`u${version}`">
                        <font-awesome-icon icon="rotate-left" />
                    </button>
                    <button type="button" class="btn btn-sm" :disabled="!history.canRedo || busy" :title="`Redo ${history.redoLabel} (Ctrl+Y)`" aria-label="Redo" @click="redo()" :key="`r${version}`">
                        <font-awesome-icon icon="rotate-right" />
                    </button>
                    <button type="button" class="btn btn-sm" title="Keys of the editor" aria-label="Keys of the editor" @click="showHelp = true"><font-awesome-icon icon="circle-question" /></button>
                    <div class="menu" @focusout="($event.relatedTarget as Node | null) && !($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node) && (menuOpen = false)">
                        <button type="button" class="btn btn-sm btn-primary" :aria-expanded="menuOpen" aria-haspopup="menu" :disabled="busy"
                            @click="menuOpen = !menuOpen">Draft <font-awesome-icon icon="chevron-down" /></button>
                        <ul v-if="menuOpen" class="menu-list" role="menu" @click="menuOpen = false" @keydown.escape.stop="menuOpen = false">
                            <li><button role="menuitem" type="button" @click="download()">Download as .gp</button></li>
                            <li><button role="menuitem" type="button" :disabled="!!unavailable(actionById.get('apply')!)" @click="run('apply')">Use as the score of this song…</button></li>
                            <li><button role="menuitem" type="button" :disabled="!!unavailable(actionById.get('applyCopy')!)" @click="run('applyCopy')">Save as a new arrangement…</button></li>
                            <li><button role="menuitem" type="button" class="danger" :disabled="!!unavailable(actionById.get('discard')!)" @click="run('discard')">Discard the draft…</button></li>
                        </ul>
                    </div>
                </div>
            </div>
            <!-- The note bar, under the head and apart from the player: what the cursor has, and the usual changes -->
            <div class="note-bar" :class="{ off: mode === 'play', 'icons-only': !showLabels }" role="toolbar" aria-label="Writing" :aria-disabled="mode === 'play'" :inert="mode === 'play'"
                v-if="!loading && !loadError"
                @mousedown="keepFocus">
                <div class="row-switch">
                    <div class="chips" role="group" aria-label="Rows shown">
                        <button v-for="row in TOOL_ROWS" :key="row.id" type="button" class="chip" :aria-pressed="shownRows.includes(row.id)" :title="`Show or hide the ${row.label} row`"
                            @click="toggleRow(row.id)">{{ row.label }}</button>
                    </div>
                    <div class="tools-end">
                        <button type="button" class="tb" :aria-pressed="showLabels" title="Show the names beside the icons" @click="setLabels(!showLabels)">Aa <span class="tx">Names</span></button>
                        <div class="voices" role="group" aria-label="Voice">
                            <span class="row-name">Voice</span>
                            <button v-for="v in 4" :key="v" type="button" class="tb voice" :aria-pressed="place.voice === v - 1" :title="`Voice ${v} (Ctrl+Alt+${v})`"
                                @click="switchVoice(v - 1)">{{ v }}</button>
                        </div>
                        <button type="button" class="tb" :aria-pressed="hear" :title="hear ? 'The notes sound while writing' : 'The notes are silent while writing'"
                            aria-label="Hear the notes while writing"
                            @click="setHear(!hear)">
                            <font-awesome-icon icon="headphones" />
                        </button>
                        <button type="button" class="tb" :title="`Invert + and − (now + is ${invertDuration ? 'shorter' : 'longer'})`" @click="setInvert(!invertDuration)">+/−</button>
                        <button type="button" class="tb" title="Track: add, change or delete" @click="run('trackSettings')"><font-awesome-icon icon="guitar" /> <span class="tx">Track</span></button>
                        <button type="button" class="tb" title="Search every action (Ctrl+K)"
                            @click="openPalette('search')"><font-awesome-icon icon="magnifying-glass" /> <span class="tx">All</span></button>
                    </div>
                </div>
                <div v-for="row in TOOL_ROWS.filter((item) => shownRows.includes(item.id))" :key="row.id" class="tool-row" role="group" :aria-label="row.label">
                    <span class="row-name">{{ row.label }}</span>
                    <button v-for="button in row.buttons" :key="button.action" type="button" class="tb"
                        :class="{ unavailable: !!unavailable(actionById.get(button.action)!) }"
                        :aria-pressed="button.action in pressed ? pressed[button.action] : undefined"
                        :aria-label="actionById.get(button.action)?.label"
                        :title="buttonTitle(button) + (unavailable(actionById.get(button.action)!) ? ` · ${unavailable(actionById.get(button.action)!)}` : '')"
                        draggable="true" @dragstart="onToolDragStart($event, button.action)" @dragend="onToolDragEnd" @contextmenu="openFavoriteMenu($event, button.action)"
                        @click="onToolClick($event, button.action)">
                        <ToolIcon :button="button" />
                        <span v-if="button.text && button.text !== button.icon" class="tx">{{ button.action === "timeSignature" && info ? info.meter : button.text }}</span>
                    </button>
                </div>
            </div>
        </div>

        <nav v-if="!loading && !loadError" class="favorites" :class="{ target: !!dragging, off: mode === 'play' }" aria-label="Favorite buttons" :inert="mode === 'play'"
            @mousedown="keepFocus"
            @dragover="onFavoritesDragOver" @dragleave="dropAt = null" @drop="onFavoritesDrop">
            <span class="fav-title" title="Favorites: right click a button, or drag it here"><font-awesome-icon icon="star" /></span>
            <template v-for="(button, index) in favoriteButtons" :key="button.action">
                <span v-if="dropAt === index" class="drop-mark"></span>
                <button type="button" class="tb fav" :class="{ unavailable: !!unavailable(actionById.get(button.action)!) }"
                    :aria-pressed="button.action in pressed ? pressed[button.action] : undefined" :aria-label="actionById.get(button.action)?.label"
                    :title="buttonTitle(button)" draggable="true" @dragstart="onToolDragStart($event, button.action, true)" @dragend="onToolDragEnd"
                    @contextmenu="openFavoriteMenu($event, button.action)" @click="onToolClick($event, button.action)">
                    <ToolIcon :button="button" />
                </button>
            </template>
            <span v-if="dropAt === favoriteButtons.length" class="drop-mark"></span>
            <span v-if="!favoriteButtons.length" class="fav-hint">Right click or drag a button here</span>
        </nav>
        <div v-if="favoriteMenu" class="favorite-menu" role="menu" :style="{ left: `${favoriteMenu.x}px`, top: `${favoriteMenu.y}px` }" @keydown.esc.stop="closeFavoriteMenuNow">
            <button v-if="!favorites.includes(favoriteMenu.id)" type="button" role="menuitem" @click="setFavorite(favoriteMenu.id, true); closeFavoriteMenuNow()">
                <font-awesome-icon icon="star" /> Add to favorites
            </button>
            <button v-else type="button" role="menuitem" @click="setFavorite(favoriteMenu.id, false); closeFavoriteMenuNow()">
                <font-awesome-icon :icon="['far', 'star']" /> Take out of favorites
            </button>
        </div>

        <div v-if="loading" class="banner">Opening the draft…</div>
        <div v-else-if="loadError" class="banner warn">{{ loadError }}</div>
        <template v-else>
            <div v-if="recovered" class="banner">{{ recovered }} <button type="button" class="btn-close btn-sm" aria-label="Hide" @click="recovered = ''"></button></div>
            <div v-for="draft in otherDrafts" :key="draft.key" class="banner warn">
                <span>There is a draft made on an earlier score file, <strong>{{ draft.baseFilename }}</strong>, saved {{ new Date(draft.savedAt).toLocaleString() }}. It was kept as it was.</span>
                <span class="buttons">
                    <button type="button" class="btn btn-sm btn-outline-secondary" @click="openOtherDraft(draft)">Open it apart</button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" @click="downloadDraft(draft)">Download as .gp</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" @click="discardOther(draft)">Discard…</button>
                </span>
            </div>
            <div v-if="info && !info.strings" class="banner warn">This track has no strings. It can be heard and its bars changed here; its notes are written in a later version of the editor.</div>
            <div class="problems" v-if="problems.length">
                <button type="button" class="link" :aria-expanded="showProblems" @click="showProblems = !showProblems">
                    {{ problems.length }} bar{{ problems.length > 1 ? "s do" : " does" }} not fill the meter
                    <font-awesome-icon :icon="showProblems ? 'chevron-up' : 'chevron-down'" />
                </button>
                <template v-if="showProblems">
                    <ul>
                        <li v-for="problem in problems.slice(0, 12)" :key="`${problem.bar}-${problem.voice}`">
                            <button type="button" class="link" @click="moveTo({ bar: problem.bar, beat: 0, voice: problem.voice })">{{ ops.describeProblem(problem) }}</button>
                            <button v-if="problem.actual < problem.expected" type="button" class="btn btn-sm btn-outline-secondary"
                                @click="moveTo({ bar: problem.bar, beat: 0, voice: problem.voice }); run('fillRests')">Complete with rests</button>
                        </li>
                        <li v-if="problems.length > 12">And {{ problems.length - 12 }} more</li>
                    </ul>
                    <p class="hint">The draft is saved as it is. A first bar shorter on purpose is a pickup: Alt+Shift+A.</p>
                </template>
            </div>
        </template>

        <Teleport :to="host">
            <div v-show="mode === 'edit'" class="writer-overlay" aria-hidden="true">
                <div v-for="(rect, i) in overlay.selected" :key="i" class="selected" :style="{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }"></div>
                <div v-for="(item, i) in overlay.scales" :key="`scale${i}`" class="scale" :style="{ left: `${item.x}px`, top: `${item.y}px` }">
                    <FretDiagram :strings="tuning.length" :dots="chords.scaleDots(item.mark, tuning)" :from="item.mark.position" :label="item.label" />
                </div>
                <div v-if="overlay.cell" ref="cellBox" class="cell"
                    :style="{ left: `${overlay.cell.x}px`, top: `${overlay.cell.y}px`, width: `${overlay.cell.w}px`, height: `${overlay.cell.h}px` }"></div>
            </div>
        </Teleport>

        <CommandPalette v-if="palette" :commands="commands" :mode="palette" :target="target" :pinned="pinned" @run="runFromPalette" @close="closePalette" @pin="setPinned" />

        <div v-if="prompt" class="modal-shade" @keydown.stop="($event.key === 'Escape') && (prompt = null)" @click.self="prompt = null">
            <form ref="promptForm" class="confirm" role="dialog" aria-modal="true" :aria-label="prompt.title" @submit.prevent="submitPrompt()">
                <h2>{{ prompt.title }}</h2>
                <p v-if="prompt.text">{{ prompt.text }}</p>
                <label v-for="field in prompt.fields" :key="field.key" class="field">
                    <span>{{ field.label }}</span>
                    <select v-if="field.type === 'select'" v-model="field.value" class="form-select">
                        <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
                    </select>
                    <textarea v-else-if="field.type === 'textarea'" v-model="field.value" class="form-control" rows="6"></textarea>
                    <input v-else v-model="field.value" class="form-control" :type="field.type" :inputmode="field.type === 'number' ? 'numeric' : undefined">
                    <small v-if="field.hint">{{ field.hint }}</small>
                </label>
                <div class="buttons">
                    <template v-if="prompt.title.startsWith('Track ')">
                        <button type="button" class="btn btn-outline-secondary me-auto" @click="prompt = null; run('addTrack')">Add a track…</button>
                        <button type="button" class="btn btn-outline-secondary" @click="prompt = null; run('duplicateTrack')">Duplicate</button>
                        <button type="button" class="btn btn-outline-danger" @click="prompt = null; run('deleteTrack')">Delete…</button>
                    </template>
                    <button type="button" class="btn btn-secondary" @click="prompt = null">Cancel</button>
                    <button type="submit" class="btn btn-primary">OK</button>
                </div>
            </form>
        </div>

        <div v-if="chordDialog" class="modal-shade" @keydown.stop="($event.key === 'Escape') && (chordDialog = null)" @click.self="chordDialog = null">
            <form class="confirm chord-dialog" role="dialog" aria-modal="true" aria-label="Chord" @submit.prevent="saveChord(chordDialog.diagram)">
                <h2>Chord at bar {{ chordDialog.place.bar + 1 }}, beat {{ chordDialog.place.beat + 1 }}</h2>
                <label class="field">
                    <span>Name, such as Am7, Cmaj7 or D/F#</span>
                    <span class="name-row">
                        <input v-model="chordDialog.name" class="form-control" autocomplete="off">
                        <button type="button" class="btn btn-outline-secondary" title="Name it from the notes of the beat (Shift+A)" @click="detectInDialog()">Detect</button>
                    </span>
                    <small v-if="chordUnknown">This name is written as it is, but its fingerings cannot be found.</small>
                </label>
                <label class="check"><input v-model="chordDialog.diagram" type="checkbox"> Show its diagram over the score</label>
                <div v-if="chordChoices.length" class="choices">
                    <span>Write it in the beat, played as (Alt+F goes through them later):</span>
                    <div class="grid">
                        <button v-for="(frets, i) in chordChoices" :key="i" type="button" class="choice" :title="frets.map((fret) => fret < 0 ? 'x' : fret).join(' ')"
                            @click="chooseFingering(frets)">
                            <FretDiagram :strings="tuning.length" :frets="frets"
                                :label="`${chords.chordName(chordDialog.name) ?? chordDialog.name} ${frets.map((fret) => fret < 0 ? 'x' : fret).join(' ')}`" />
                        </button>
                    </div>
                </div>
                <div class="buttons">
                    <button type="button" class="btn btn-outline-danger me-auto" @click="chordDialog.name = ''; saveChord(false)">Remove</button>
                    <button type="button" class="btn btn-secondary" @click="chordDialog = null">Cancel</button>
                    <button type="submit" class="btn btn-primary">Name only</button>
                </div>
            </form>
        </div>

        <div v-if="scaleDialog" class="modal-shade" @keydown.stop="($event.key === 'Escape') && (scaleDialog = null)" @click.self="scaleDialog = null">
            <form class="confirm scale-dialog" role="dialog" aria-modal="true" aria-label="Scale diagram" @submit.prevent="saveScale()">
                <h2>Scale diagram</h2>
                <p>It is written over the beat, so it stays in the Guitar Pro file as a text.</p>
                <div class="scale-fields">
                    <label class="field"><span>Root</span>
                        <select v-model.number="scaleDialog.root" class="form-select">
                            <option v-for="(name, i) in chords.NOTE_NAMES" :key="name" :value="i">{{ name }}</option>
                        </select>
                    </label>
                    <label class="field"><span>Scale</span>
                        <select v-model="scaleDialog.scale" class="form-select">
                            <option v-for="(item, key) in chords.SCALES" :key="key" :value="key">{{ item.label }}</option>
                        </select>
                    </label>
                    <label class="field"><span>From fret</span>
                        <input v-model.number="scaleDialog.position" class="form-control" type="number" min="0" max="20">
                    </label>
                </div>
                <FretDiagram class="preview" :strings="tuning.length" :from="Number(scaleDialog.position)"
                    :dots="chords.scaleDots({ root: Number(scaleDialog.root), scale: scaleDialog.scale, position: Number(scaleDialog.position) }, tuning)" label="Preview" />
                <div class="buttons">
                    <button type="button" class="btn btn-outline-danger me-auto" @click="saveScale(true)">Remove</button>
                    <button type="button" class="btn btn-secondary" @click="scaleDialog = null">Cancel</button>
                    <button type="submit" class="btn btn-primary">OK</button>
                </div>
            </form>
        </div>

        <div v-if="confirming" class="modal-shade" @keydown.stop @click.self="confirming = null">
            <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
                <template v-if="confirming === 'discard'">
                    <h2 id="confirm-title">Discard the draft?</h2>
                    <p>Every change of this draft is lost. The score file of the song stays as it is.</p>
                    <div class="buttons">
                        <button type="button" class="btn btn-secondary" @click="confirming = null" autofocus>Keep the draft</button>
                        <button type="button" class="btn btn-danger" @click="discardDraft()">Discard</button>
                    </div>
                </template>
                <template v-else>
                    <h2 id="confirm-title">{{ confirming === "apply" ? "Use the draft as the score of this song?" : "Save the draft as a new arrangement?" }}</h2>
                    <p v-if="confirming === 'apply'">The song will have a new Guitar Pro file made from the draft. Cues and strumming patterns follow the bars that did not change.</p>
                    <p v-else>A copy of this song is made with the draft as its score. This song keeps its file.</p>
                    <p class="warn-text">
                        The new file is written by alphaTab: sounds, mixer settings and styles of the original file may be lost.
                        <template v-if="confirming === 'apply'">This song does not keep its earlier file yet: download it first to keep it.</template>
                    </p>
                    <p v-if="onOtherBase" class="warn-text">This draft started from an earlier file ({{ base.filename }}). Its changes replace the file the song has now.</p>
                    <div class="buttons">
                        <button v-if="confirming === 'apply'" type="button" class="btn btn-outline-secondary me-auto" @click="downloadOriginal()">Download the current file</button>
                        <button type="button" class="btn btn-secondary" @click="confirming = null" autofocus>Cancel</button>
                        <button type="button" class="btn btn-primary" @click="applyDraft(confirming === 'applyCopy')">{{ confirming === "apply" ? "Use as the score" : "Save as new" }}</button>
                    </div>
                </template>
            </div>
        </div>

        <div v-if="showHelp" class="modal-shade" @keydown.stop="($event.key === 'Escape') && (showHelp = false)" @click.self="showHelp = false">
            <div class="confirm help" role="dialog" aria-modal="true" aria-label="Keys of the editor">
                <header>
                    <h2>Keys of the editor</h2>
                    <button type="button" class="btn-close" aria-label="Close" @click="showHelp = false" autofocus></button>
                </header>
                <p>
                    Click a string of a beat or move with the arrows, then type the fret. Two digits in a row on the same cell make a fret of 10 or more. Space plays from the cursor with the
                    count-in, speed and loop of rehearsal. Ctrl+K finds any action, Shift+Enter shows those for the cursor.
                </p>
                <section v-for="group in helpGroups" :key="group.name">
                    <h3>{{ group.name }}</h3>
                    <dl>
                        <template v-for="item in group.items" :key="item.label">
                            <dt>{{ item.keys }}</dt>
                            <dd>{{ item.label }}</dd>
                        </template>
                    </dl>
                </section>
            </div>
        </div>
    </div>
</template>

<style scoped lang="scss">
.score-writer {
    --palette-bottom: calc(var(--bar-height, 84px) + 12px);
    /* Its parts go in the page itself, so the top block can stay in view over the whole score */
    display: contents;
}
/* The head and the note bar stay on top of the score, apart from the player at the bottom */
.writer-top {
    /* The left side stays free for the favorites, from the top down to the rehearsal bar */
    margin-left: 52px;
    position: sticky;
    top: var(--writer-top, 0px);
    z-index: 15;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
}
.mode {
    display: inline-flex;
    border: 1px solid var(--edge);
    border-radius: 7px;
    overflow: hidden;
    button {
        display: inline-flex;
        gap: 6px;
        align-items: center;
        padding: 3px 10px;
        border: 0;
        background: none;
        color: var(--ink);
        font-weight: 600;
        font-size: 0.85rem;
        &[aria-checked="true"] {
            background: var(--ink);
            color: var(--surface);
        }
        & + button {
            border-left: 1px solid var(--edge);
        }
    }
}
.writer-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 14px;
    padding: 6px 16px;
    font-size: 0.88rem;
}
.badge-writing {
    font-weight: 700;
    color: var(--accent);
}
.state {
    display: flex;
    gap: 6px;
    align-items: center;
    color: var(--muted);
    &.failed {
        color: #e5534b;
        font-weight: 600;
    }
}
.status {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    color: var(--muted);
    strong {
        color: var(--ink);
    }
    .pending {
        color: var(--accent);
    }
}
/* It takes the room left and is cut, so a message never moves the bar or the score */
.message {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-align: right;
    color: var(--ink);
    &.error {
        color: #e5534b;
    }
}
.actions {
    display: flex;
    gap: 4px;
    align-items: center;
    .btn:not(.btn-primary) {
        color: var(--ink);
        border: 1px solid var(--line);
    }
}
.menu {
    position: relative;
    .menu-list {
        position: absolute;
        right: 0;
        top: calc(100% + 4px);
        z-index: 25;
        list-style: none;
        margin: 0;
        padding: 4px;
        min-width: 260px;
        background: var(--surface);
        border: 1px solid var(--edge);
        border-radius: 6px;
        box-shadow: 0 8px 24px rgb(0 0 0 / 35%);
        button {
            width: 100%;
            text-align: left;
            background: none;
            border: 0;
            border-radius: 4px;
            padding: 6px 10px;
            color: var(--ink);
            &:hover:not(:disabled),
            &:focus-visible {
                background: var(--raised);
            }
            &:disabled {
                opacity: 0.5;
            }
            &.danger {
                color: #e5534b;
            }
        }
    }
}
.banner {
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    margin: 8px 16px 0;
    padding: 8px 12px;
    border-radius: 6px;
    background: var(--raised);
    font-size: 0.9rem;
    &.warn {
        border-left: 4px solid #d9a441;
    }
    .buttons {
        display: flex;
        gap: 6px;
    }
}
.problems {
    margin: 8px 16px 0;
    padding: 6px 12px;
    border-radius: 6px;
    background: var(--raised);
    border-left: 4px solid #d9a441;
    font-size: 0.9rem;
    ul {
        list-style: none;
        margin: 6px 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    li {
        display: flex;
        gap: 10px;
        align-items: center;
    }
    .hint {
        margin: 0;
        color: var(--muted);
    }
}
.link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--ink);
    text-decoration: underline;
}
.writer-overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 3;
    .cell {
        position: absolute;
        border: 2px solid #1f8fff;
        border-radius: 4px;
        background: rgb(31 143 255 / 14%);
        scroll-margin: 140px 40px;
    }
    .selected {
        position: absolute;
        background: rgb(31 143 255 / 16%);
    }
    .scale {
        position: absolute;
        padding: 2px;
        border-radius: 4px;
        background: rgb(255 255 255 / 85%);
        color: #141414;
    }
}
.chord-dialog {
    width: min(640px, calc(100vw - 24px));
    .name-row {
        display: flex;
        gap: 6px;
        input {
            flex: 1;
            min-width: 0;
        }
        .btn {
            flex: none;
            white-space: nowrap;
        }
    }
    .grid {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 6px;
    }
    .choice {
        padding: 4px;
        border: 1px solid var(--line);
        border-radius: 6px;
        background: none;
        color: var(--ink);
        &:hover,
        &:focus-visible {
            border-color: var(--accent);
            background: var(--raised);
        }
    }
}
.check {
    display: flex;
    gap: 8px;
    align-items: center;
    input {
        width: 18px;
        height: 18px;
        margin: 0;
        accent-color: var(--ink);
    }
}
.scale-fields {
    display: flex;
    gap: 10px;
    > * {
        flex: 1;
    }
}
.preview {
    align-self: center;
    transform: scale(1.6);
    margin: 20px 0;
}
.note-bar {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 16px 6px;
    /* With many rows shown, the bar scrolls by itself and the score stays in view */
    max-height: 40dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    border-top: 1px solid var(--line);
    /* Playing, it stays where it is, so the score does not move */
    &.off {
        opacity: 0.35;
        pointer-events: none;
    }
    &.icons-only .tool-row .tx {
        display: none;
    }
}
.row-switch {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
    padding: 2px 0;
    .chips,
    .tools-end,
    .voices {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 2px;
    }
    .tools-end {
        gap: 2px 6px;
    }
}
/* Favorites: a column on the left side, as the right one may have the video */
.favorites {
    position: fixed;
    left: 6px;
    top: calc(var(--writer-top, 0px) + 8px);
    max-height: calc(100dvh - var(--writer-top, 0px) - var(--bar-height, 0px) - 24px);
    z-index: 16;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    width: 46px;
    padding: 6px 3px;
    overflow-y: auto;
    scrollbar-width: none;
    background: var(--surface);
    border: 1px solid var(--edge);
    border-radius: 10px;
    box-shadow: 0 2px 10px rgb(0 0 0 / 12%);
    &.target {
        border-color: var(--accent);
        border-style: dashed;
    }
    &.off {
        opacity: 0.35;
        pointer-events: none;
    }
    .fav-title {
        color: var(--muted, #888);
        font-size: 0.75rem;
        padding-bottom: 2px;
    }
    .fav {
        width: 38px;
        justify-content: center;
        padding: 0;
    }
    .fav-hint {
        writing-mode: vertical-rl;
        color: var(--muted, #888);
        font-size: 0.72rem;
        padding: 6px 0;
    }
    .drop-mark {
        flex: none;
        width: 30px;
        height: 3px;
        border-radius: 2px;
        background: var(--accent);
    }
}
.favorite-menu {
    position: fixed;
    z-index: 1040;
    background: var(--raised);
    border: 1px solid var(--edge);
    border-radius: 8px;
    padding: 4px;
    box-shadow: 0 4px 14px rgb(0 0 0 / 20%);
    button {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 6px 12px;
        border: 0;
        border-radius: 6px;
        background: none;
        color: var(--ink);
        font-size: 0.85rem;
        white-space: nowrap;
        &:hover,
        &:focus-visible {
            background: var(--surface);
        }
    }
}
.chip {
    padding: 2px 10px;
    border: 1px solid var(--edge);
    border-radius: 999px;
    background: none;
    color: var(--ink);
    font-size: 0.8rem;
    font-weight: 600;
    &[aria-pressed="true"] {
        background: var(--ink);
        border-color: var(--ink);
        color: var(--surface);
    }
}
/* A row of one group: when it does not fit it goes on in the next line, so every button stays in view */
.tool-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    padding-top: 3px;
    border-top: 1px dashed var(--line);
}
.row-name {
    flex: none;
    width: 86px;
    color: var(--muted, #888);
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
}
.voices .row-name {
    width: auto;
    margin-right: 4px;
}
.tb {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 30px;
    height: 32px;
    padding: 0 7px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--ink);
    font-size: 0.8rem;
    font-weight: 600;
    white-space: nowrap;
    &:hover {
        background: var(--raised);
    }
    &[aria-pressed="true"] {
        background: var(--accent);
        color: var(--surface);
    }
    &.unavailable {
        opacity: 0.45;
    }
    .tx {
        font-size: 0.76rem;
    }
}
.modal-shade {
    position: fixed;
    inset: 0;
    z-index: 1050;
    background: rgb(0 0 0 / 55%);
    display: flex;
    align-items: center;
    justify-content: center;
}
.confirm {
    width: min(520px, calc(100vw - 24px));
    max-height: 85dvh;
    overflow: auto;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--edge);
    border-radius: 8px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    h2 {
        font-size: 1.15rem;
        margin: 0;
    }
    p {
        margin: 0;
    }
    .field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        small {
            color: var(--muted);
        }
    }
    .warn-text {
        color: #d9a441;
    }
    .buttons {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        flex-wrap: wrap;
    }
    &.help {
        width: min(760px, calc(100vw - 24px));
    }
    header {
        display: flex;
        justify-content: space-between;
        align-items: center;
    }
    h3 {
        font-size: 1rem;
        margin-top: 8px;
    }
    dl {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 4px 14px;
        margin: 0;
    }
    dt {
        color: var(--accent);
        font-weight: 600;
        white-space: nowrap;
    }
    dd {
        margin: 0;
    }
}
</style>
