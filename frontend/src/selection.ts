import * as alphaTab from "@coderline/alphatab";
import { play } from "@foleyjs/core";
import { type BarMap, type LoopRange, moveLoopEdgeToNote, type NoteSpan } from "./practice/bar-map.ts";

type Beat = alphaTab.model.Beat;
type AlphaTabApi = alphaTab.AlphaTabApi;
type PlaybackHighlightChangeEventArgs = alphaTab.PlaybackHighlightChangeEventArgs;
const PlayerState = alphaTab.synth.PlayerState;

/**
 * Internal alphaTab fields used to tell a plain click apart from a drag and to
 * compute repeat-aware ticks. They are not part of the public API, but are the
 * same internals the alphaTab maintainers' own selection-handle demo relies on.
 */
interface SelectionInternals {
    _selectionStart?: { beat: Beat; bounds?: unknown };
    _selectionEnd?: { beat: Beat; bounds?: unknown };
    _tickCache?: {
        getMasterBarStart(masterBar: unknown): number;
        getBeatStart(beat: Beat): number;
    };
    _currentBeat?: Beat | null;
    _player?: { state: alphaTab.synth.PlayerState };
}

export interface SelectionController {
    /** Undo everything this module did to the player */
    clear(): void;
    /** Select from a note or bar to another, both included. By default playback goes on if it is already inside. */
    setLoop(range: LoopRange, keepPosition?: boolean): void;
    /** Move an end to the next note of the displayed track (1) or to the previous one (-1). */
    stepNote(edge: "from" | "to", delta: 1 | -1, keepPosition?: boolean): void;
    /** Remove the selection. Playback goes on from where it is. */
    clearLoop(): void;
    prepareTrackChange(): void;
    /** Whether the beat is inside the locked selection (all beats when unlocked). */
    isWithinSelection(beat: Beat): boolean;
}

export interface SelectionEvents {
    /** The musician made or extended a loop on the score */
    onCreated(): void;
    /** The musician took it away on the score */
    onCleared(): void;
}

type DragType = "start" | "end";

function getRelativePosition(parent: HTMLElement, e: MouseEvent | PointerEvent) {
    const parentPos = parent.getBoundingClientRect();
    const parentLeft = parentPos.left + parent.ownerDocument.defaultView.pageXOffset;
    const parentTop = parentPos.top + parent.ownerDocument.defaultView.pageYOffset;
    return {
        relX: e.pageX - parentLeft,
        relY: e.pageY - parentTop,
    };
}

/** Pixels next to the edge between two notes that still belong to the other one */
const EDGE_PX = 12;
/** A handle held still trembles less than this */
const DRAG_START_PX = 6;

/** The note that a handle would take in: the one under the pointer, unless it is on the far edge of it. */
function getBeatFromEvent(container: HTMLElement, api: AlphaTabApi, type: DragType, e: MouseEvent | PointerEvent): Beat | undefined {
    const { relX, relY } = getRelativePosition(container, e);
    const beat = api.boundsLookup?.getBeatAtPos(relX, relY);
    if (!beat) {
        return undefined;
    }
    const bounds = api.boundsLookup!.findBeat(beat);
    if (!bounds) {
        return undefined;
    }
    const { realBounds, visualBounds } = bounds;
    const barBounds = bounds.barBounds.masterBarBounds.realBounds;
    if (type === "start") {
        const isLast = beat.index === beat.voice.beats.length - 1;
        const end = isLast ? barBounds.x + barBounds.w : realBounds.x + realBounds.w;
        const gap = end - (visualBounds.x + visualBounds.w);
        return relX > end - Math.min(EDGE_PX, gap / 2) ? beat.nextBeat ?? beat : beat;
    }
    const start = beat.index === 0 ? barBounds.x : realBounds.x;
    const gap = visualBounds.x - start;
    return relX < start + Math.min(EDGE_PX, gap / 2) ? beat.previousBeat ?? beat : beat;
}

function isSameLoop(a: LoopRange, b: LoopRange): boolean {
    return a.from === b.from && a.to === b.to && a.start === b.start && a.end === b.end;
}

function getBeatTick(api: AlphaTabApi, beat: Beat): number {
    const internal = api as unknown as SelectionInternals;
    const tickCache = internal._tickCache;
    const masterBar = beat.voice?.bar?.masterBar;
    if (tickCache?.getMasterBarStart && masterBar) {
        return tickCache.getMasterBarStart(masterBar) + beat.playbackStart;
    }
    return beat.absolutePlaybackStart;
}

/**
 * Selection UI for the AlphaTab score. A selection goes from a note to another (R13):
 * - Once a range is selected it is locked: dragging the score can no longer
 *   replace it, and a plain click only seeks the cursor without clearing it.
 * - Shift + click takes it to that note, or makes one from the cursor.
 * - Start/end drag handles at the highlight edges move the locked range by notes.
 * - A close button (top-right of the last bar) clears it.
 */
export function setupSelection(container: HTMLElement, api: AlphaTabApi, getBarMap: () => BarMap, events: SelectionEvents): SelectionController {
    const internals = api as unknown as SelectionInternals;

    const wrapper = document.createElement("div");
    wrapper.className = "at-selection-handles";

    function addElement(className: string): HTMLElement {
        const element = document.createElement("div");
        element.className = className;
        wrapper.appendChild(element);
        return element;
    }

    // alphaTab draws no highlight for a single beat, so this one covers it
    const singleBeatHighlight = addElement("at-selection-single");
    const startHandle = addElement("at-selection-handle at-selection-handle-start");
    const endHandle = addElement("at-selection-handle at-selection-handle-end");
    const closeButton = addElement("at-selection-close");

    container.appendChild(wrapper);

    const originalApply = api.applyPlaybackRangeFromHighlight;

    /** The locked selection that must not be replaced by a new score drag. */
    let locked: LoopRange | null = null;
    /** What a handle drag would select if released now */
    let preview: LoopRange | null = null;
    let dragging: DragType | undefined;
    /** Where a handle was grabbed, until it really moves */
    let grabbedAt: { x: number; y: number } | null = null;
    /** True while a mouse gesture on the score (down..up) is in progress. */
    let isScoreDrag = false;

    function spanOf(beat: Beat): NoteSpan {
        const played = api.tickCache?.getRelativeBeatPlaybackRange(beat);
        const barLength = beat.voice.bar.masterBar.calculateDuration();
        const start = Math.max(0, played?.startTick ?? beat.playbackStart);
        const end = played?.endTick ?? beat.playbackStart + beat.playbackDuration;
        return { bar: beat.voice.bar.index, start, end: Math.min(barLength, Math.max(end, start + 1)), barLength };
    }

    /** First and last beat of the range, in the displayed track. */
    function edgeBeats(range: LoopRange): [Beat, Beat] | null {
        const bars = api.tracks[0]?.staves[0]?.bars;
        const { start, end } = range;
        const firstBeats = bars?.[range.from]?.voices[0].beats;
        const lastBeats = bars?.[range.to]?.voices[0].beats;
        // Another track may have no note right there
        const first = start === undefined ? firstBeats?.[0] : firstBeats?.find((beat) => spanOf(beat).end > start);
        const last = end === undefined ? lastBeats?.at(-1) : lastBeats?.findLast((beat) => spanOf(beat).start < end);
        return first && last ? [first, last] : null;
    }

    function highlight(range: LoopRange) {
        const beats = edgeBeats(range);
        if (beats) {
            api.highlightPlaybackRange(beats[0], beats[1]);
        }
    }

    function hideHandles() {
        for (const element of [singleBeatHighlight, startHandle, endHandle, closeButton]) {
            element.classList.remove("active");
        }
    }

    function place(element: HTMLElement, x: number, y: number, w?: number, h?: number) {
        element.classList.add("active");
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        if (w !== undefined) {
            element.style.width = `${w}px`;
        }
        if (h !== undefined) {
            element.style.height = `${h}px`;
        }
    }

    function showHandles(range: LoopRange) {
        const first = api.boundsLookup?.findMasterBarByIndex(range.from);
        const last = api.boundsLookup?.findMasterBarByIndex(range.to);
        if (!first || !last) {
            hideHandles();
            return;
        }

        const beats = edgeBeats(range);
        const firstNote = range.start !== undefined && beats ? api.boundsLookup!.findBeat(beats[0]) : null;
        const lastNote = range.end !== undefined && beats ? api.boundsLookup!.findBeat(beats[1]) : null;
        const startX = (firstNote ?? first).realBounds.x;
        const endBounds = (lastNote ?? last).realBounds;
        const endX = endBounds.x + endBounds.w;
        place(startHandle, startX, first.visualBounds.y, undefined, first.visualBounds.h);
        place(endHandle, endX, last.visualBounds.y, undefined, last.visualBounds.h);
        place(closeButton, endX - 26, last.visualBounds.y - 28);

        if (beats && beats[0] === beats[1]) {
            place(singleBeatHighlight, startX, first.visualBounds.y, endX - startX, first.visualBounds.h);
        } else {
            singleBeatHighlight.classList.remove("active");
        }
    }

    function onHighlightChanged(e: PlaybackHighlightChangeEventArgs) {
        if (dragging && preview) {
            showHandles(preview);
            return;
        }

        if (isScoreDrag) {
            if (locked) {
                // A locked selection is frozen: cancel any drag preview so the
                // committed highlight stays put while dragging over the score.
                const beats = edgeBeats(locked);
                const isUnchanged = !beats || beats[0] === beats[1] ? !e.startBeat : e.startBeat === beats[0] && e.endBeat === beats[1];
                if (!isUnchanged) {
                    highlight(locked);
                }
            } else {
                hideHandles();
            }
            return;
        }

        // Commits, ranges set from outside and redraws: the player knows the range
        locked = api.playbackRange ? getBarMap().loopOf(api.playbackRange) : null;
        if (locked) {
            showHandles(locked);
        } else {
            hideHandles();
        }
    }

    api.playbackRangeHighlightChanged.on(onHighlightChanged);

    function onBeatMouseDown() {
        isScoreDrag = true;
    }
    function onBeatMouseUp() {
        isScoreDrag = false;
    }
    api.beatMouseDown.on(onBeatMouseDown);
    api.beatMouseUp.on(onBeatMouseUp);

    function setLoop(range: LoopRange, keepPosition = true) {
        const ticks = getBarMap().ticksOf(range);
        if (!ticks) {
            return;
        }
        const position = api.tickPosition;
        isScoreDrag = false;
        // This also moves the player to the start of the range
        api.playbackRange = ticks;
        if (keepPosition && position > ticks.startTick && position < ticks.endTick) {
            api.tickPosition = position;
        }
        // alphaTab only repeats after a redraw what was highlighted explicitly
        highlight(range);
    }

    function clearLoop() {
        isScoreDrag = false;
        api.playbackRange = null;
        internals._selectionStart = undefined;
        internals._selectionEnd = undefined;
        api.clearPlaybackRangeHighlight();
    }

    /** Both notes included, in any order. */
    function rangeBetween(a: Beat, b: Beat): LoopRange | null {
        const [first, last] = getBeatTick(api, a) <= getBeatTick(api, b) ? [a, b] : [b, a];
        const bars = { from: spanOf(first).bar, to: spanOf(last).bar };
        const from = moveLoopEdgeToNote(bars, "from", spanOf(first));
        return from && moveLoopEdgeToNote(from, "to", spanOf(last));
    }

    /** The note of the displayed track at the cursor. */
    function beatAtCursor(): Beat | undefined {
        const bar = getBarMap().at(api.tickPosition);
        const beats = bar && api.tracks[0]?.staves[0]?.bars[bar.index]?.voices[0].beats;
        return beats?.find((beat) => spanOf(beat).end > api.tickPosition - bar!.start) ?? beats?.at(-1);
    }

    /** Take the loop to a note. Before it, the start moves. Anywhere else, the end. */
    function extendTo(beat: Beat) {
        let range: LoopRange | null;
        if (locked) {
            const { bar, start } = spanOf(beat);
            const isBefore = bar < locked.from || (bar === locked.from && start < (locked.start ?? 0));
            range = withNote(locked, isBefore ? "from" : "to", beat);
        } else {
            const here = beatAtCursor();
            range = here ? rangeBetween(here, beat) : null;
        }
        if (range) {
            setLoop(range);
            events.onCreated();
        }
    }

    // Before alphaTab, which would take it for a click that moves the cursor
    function onShiftClick(e: MouseEvent) {
        // Where the score is being written, clicks on it are not for the loop
        if (!e.shiftKey || e.button !== 0 || wrapper.contains(e.target as Node) || !api.settings.player.enableUserInteraction) {
            return;
        }
        const { relX, relY } = getRelativePosition(container, e);
        const beat = api.boundsLookup?.getBeatAtPos(relX, relY);
        if (beat) {
            e.preventDefault();
            e.stopPropagation();
            extendTo(beat);
        }
    }
    container.addEventListener("mousedown", onShiftClick, true);

    /** Wrap alphaTab's selection commit, called when a mouse gesture on the score ends. */
    api.applyPlaybackRangeFromHighlight = function (this: AlphaTabApi) {
        const start = internals._selectionStart?.beat;
        const end = internals._selectionEnd?.beat;

        if (start && end && start !== end) {
            if (locked) {
                highlight(locked);
            } else {
                const range = rangeBetween(start, end);
                if (range) {
                    setLoop(range, false);
                    events.onCreated();
                }
            }
            return;
        }

        // Plain click (or zero-length drag): seek only, never clear.
        if (start) {
            if (!isWithinSelection(start)) {
                // Clicked outside the locked range: ignore it, keep the
                // selection, and give audible feedback that it's blocked.
                play("error");
                highlight(locked!);
                return;
            }
            internals._currentBeat = null;
            const tickCache = internals._tickCache;
            if (internals._player?.state === PlayerState.Paused && tickCache) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (api as any)._cursorUpdateTick?.(tickCache.getBeatStart(start), false, 1);
            }
            api.tickPosition = getBeatTick(api, start);
        }
        if (locked) {
            highlight(locked);
        }
    };

    function isWithinSelection(beat: Beat): boolean {
        if (!locked) {
            return true;
        }
        const { bar, start, end } = spanOf(beat);
        return bar >= locked.from && bar <= locked.to && (bar > locked.from || end > (locked.start ?? 0)) && (bar < locked.to || start < (locked.end ?? Infinity));
    }

    /** With the end on a note, or on the last one left if it would cross the other end. */
    function withNote(range: LoopRange, edge: "from" | "to", beat: Beat): LoopRange {
        const next = moveLoopEdgeToNote(range, edge, spanOf(beat));
        if (next) {
            return next;
        }
        const limit = edgeBeats(range)?.[edge === "from" ? 1 : 0];
        return limit && moveLoopEdgeToNote(range, edge, spanOf(limit)) || range;
    }

    function stepNote(edge: "from" | "to", delta: 1 | -1, keepPosition = true) {
        const current = locked && edgeBeats(locked)?.[edge === "from" ? 0 : 1];
        const beat = delta > 0 ? current?.nextBeat : current?.previousBeat;
        if (locked && beat) {
            setLoop(withNote(locked, edge, beat), keepPosition);
        }
    }

    function onPointerDown(type: DragType, e: PointerEvent) {
        e.preventDefault();
        if (!locked) {
            return;
        }
        dragging = type;
        grabbedAt = { x: e.clientX, y: e.clientY };
        preview = locked;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        document.body.classList.add("at-selection-handle-drag");
    }

    function onPointerMove(e: PointerEvent) {
        if (!dragging || !preview) {
            return;
        }
        e.preventDefault();
        if (grabbedAt && Math.hypot(e.clientX - grabbedAt.x, e.clientY - grabbedAt.y) < DRAG_START_PX) {
            return;
        }
        grabbedAt = null;
        const beat = getBeatFromEvent(container, api, dragging, e);
        if (!beat) {
            return;
        }
        const edge = dragging === "start" ? "from" : "to";
        const next = withNote(preview, edge, beat);
        if (!isSameLoop(next, preview)) {
            preview = next;
            highlight(preview);
        }
    }

    function onPointerUp(e: PointerEvent) {
        if (!dragging || !preview) {
            return;
        }
        e.preventDefault();
        const range = preview;
        dragging = undefined;
        preview = null;
        document.body.classList.remove("at-selection-handle-drag");
        if (!locked || !isSameLoop(range, locked)) {
            setLoop(range);
        }
    }

    for (
        const [handle, type] of [
            [startHandle, "start"],
            [endHandle, "end"],
        ] as const
    ) {
        handle.addEventListener("pointerdown", (e) => onPointerDown(type, e));
        handle.addEventListener("pointermove", onPointerMove);
        handle.addEventListener("pointerup", onPointerUp);
        handle.addEventListener("pointercancel", onPointerUp);
    }

    closeButton.addEventListener("pointerdown", (e) => e.preventDefault());
    closeButton.addEventListener("click", () => {
        clearLoop();
        events.onCleared();
    });

    // The renderer reuses its previous beat objects on redraw. Those objects
    // belong to the old track, so rebind only the highlight after layout.
    function restoreHighlight() {
        api.postRenderFinished.off(restoreHighlight);
        if (locked) highlight(locked);
    }

    return {
        prepareTrackChange() {
            if (!locked) return;
            internals._selectionStart = undefined;
            internals._selectionEnd = undefined;
            hideHandles();
            api.postRenderFinished.off(restoreHighlight);
            api.postRenderFinished.on(restoreHighlight);
        },
        isWithinSelection,
        setLoop,
        stepNote,
        clearLoop,
        clear() {
            api.postRenderFinished.off(restoreHighlight);
            api.playbackRangeHighlightChanged.off(onHighlightChanged);
            api.beatMouseDown.off(onBeatMouseDown);
            api.beatMouseUp.off(onBeatMouseUp);
            api.applyPlaybackRangeFromHighlight = originalApply;
            document.body.classList.remove("at-selection-handle-drag");
            container.removeEventListener("mousedown", onShiftClick, true);
            wrapper.remove();
        },
    };
}
