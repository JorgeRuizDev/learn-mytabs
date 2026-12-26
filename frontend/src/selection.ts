import * as alphaTab from "@coderline/alphatab";
import { play } from "@foleyjs/core";
import { type BarMap, type BarRange, moveLoopEdge } from "./practice/bar-map.ts";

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
    /** Select whole bars, both ends included. By default playback goes on if it is already inside. */
    setBars(range: BarRange, keepPosition?: boolean): void;
    /** Remove the selection. Playback goes on from where it is. */
    clearBars(): void;
    prepareTrackChange(): void;
    /** Whether the beat is inside the locked selection (all beats when unlocked). */
    isWithinSelection(beat: Beat): boolean;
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

/**
 * Find the beat under the pointer. Mirrors the alphaTab playground example:
 * only snap to a beat when the pointer is over its whitespace area so the
 * handles feel like they grab the beat boundary.
 */
function getBeatFromEvent(container: HTMLElement, api: AlphaTabApi, e: MouseEvent | PointerEvent): Beat | undefined {
    const { relX, relY } = getRelativePosition(container, e);
    const beat = api.boundsLookup?.getBeatAtPos(relX, relY);
    if (!beat) {
        return undefined;
    }
    const bounds = api.boundsLookup!.findBeat(beat);
    if (!bounds) {
        return undefined;
    }
    const visualBoundsEnd = bounds.visualBounds.x + bounds.visualBounds.w;
    const realBoundsEnd = bounds.realBounds.x + bounds.realBounds.w;
    if (relX < visualBoundsEnd || relX > realBoundsEnd) {
        return undefined;
    }
    return beat;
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
 * Selection UI for the AlphaTab score. A selection is made of whole bars (R13):
 * - Once a range is selected it is locked: dragging the score can no longer
 *   replace it, and a plain click only seeks the cursor without clearing it.
 * - Start/end drag handles at the highlight edges move the locked range.
 * - A close button (top-right of the last bar) clears it.
 */
export function setupSelection(container: HTMLElement, api: AlphaTabApi, getBarMap: () => BarMap): SelectionController {
    const internals = api as unknown as SelectionInternals;

    const wrapper = document.createElement("div");
    wrapper.className = "at-selection-handles";

    function addElement(className: string): HTMLElement {
        const element = document.createElement("div");
        element.className = className;
        wrapper.appendChild(element);
        return element;
    }

    // alphaTab draws no highlight when the bar has a single beat, so this one covers it
    const singleBeatHighlight = addElement("at-selection-single");
    const startHandle = addElement("at-selection-handle at-selection-handle-start");
    const endHandle = addElement("at-selection-handle at-selection-handle-end");
    const closeButton = addElement("at-selection-close");

    container.appendChild(wrapper);

    const originalApply = api.applyPlaybackRangeFromHighlight;

    /** The locked selection that must not be replaced by a new score drag. */
    let locked: BarRange | null = null;
    /** What a handle drag would select if released now */
    let preview: BarRange | null = null;
    let dragging: DragType | undefined;
    /** True while a mouse gesture on the score (down..up) is in progress. */
    let isScoreDrag = false;

    function barIndexOf(beat: Beat): number {
        return beat.voice.bar.index;
    }

    /** First and last beat of the range, in the displayed track. */
    function edgeBeats(range: BarRange): [Beat, Beat] | null {
        const bars = api.tracks[0]?.staves[0]?.bars;
        const first = bars?.[range.from]?.voices[0].beats[0];
        const last = bars?.[range.to]?.voices[0].beats.at(-1);
        return first && last ? [first, last] : null;
    }

    function highlightBars(range: BarRange) {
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

    function showHandles(range: BarRange) {
        const first = api.boundsLookup?.findMasterBarByIndex(range.from);
        const last = api.boundsLookup?.findMasterBarByIndex(range.to);
        if (!first || !last) {
            hideHandles();
            return;
        }

        const endX = last.realBounds.x + last.realBounds.w;
        place(startHandle, first.realBounds.x, first.visualBounds.y, undefined, first.visualBounds.h);
        place(endHandle, endX, last.visualBounds.y, undefined, last.visualBounds.h);
        place(closeButton, endX - 26, last.visualBounds.y - 28);

        const beats = edgeBeats(range);
        if (beats && beats[0] === beats[1]) {
            place(singleBeatHighlight, first.realBounds.x, first.visualBounds.y, first.realBounds.w, first.visualBounds.h);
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
                    highlightBars(locked);
                }
            } else {
                hideHandles();
            }
            return;
        }

        // Commits, ranges set from outside and redraws: the player knows the range
        locked = api.playbackRange ? getBarMap().barsOf(api.playbackRange) : null;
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

    function setBars(range: BarRange, keepPosition = true) {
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
        highlightBars(range);
    }

    function clearBars() {
        isScoreDrag = false;
        api.playbackRange = null;
        internals._selectionStart = undefined;
        internals._selectionEnd = undefined;
        api.clearPlaybackRangeHighlight();
    }

    /** Wrap alphaTab's selection commit, called when a mouse gesture on the score ends. */
    api.applyPlaybackRangeFromHighlight = function (this: AlphaTabApi) {
        const start = internals._selectionStart?.beat;
        const end = internals._selectionEnd?.beat;

        if (start && end && start !== end) {
            if (locked) {
                highlightBars(locked);
            } else {
                const bars = [barIndexOf(start), barIndexOf(end)];
                setBars({ from: Math.min(...bars), to: Math.max(...bars) }, false);
            }
            return;
        }

        // Plain click (or zero-length drag): seek only, never clear.
        if (start) {
            if (!isWithinSelection(start)) {
                // Clicked outside the locked range: ignore it, keep the
                // selection, and give audible feedback that it's blocked.
                play("error");
                highlightBars(locked!);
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
            highlightBars(locked);
        }
    };

    function isWithinSelection(beat: Beat): boolean {
        return !locked || (barIndexOf(beat) >= locked.from && barIndexOf(beat) <= locked.to);
    }

    function onPointerDown(type: DragType, e: PointerEvent) {
        e.preventDefault();
        if (!locked) {
            return;
        }
        dragging = type;
        preview = locked;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        document.body.classList.add("at-selection-handle-drag");
    }

    function onPointerMove(e: PointerEvent) {
        if (!dragging || !preview) {
            return;
        }
        e.preventDefault();
        const beat = getBeatFromEvent(container, api, e);
        if (!beat) {
            return;
        }
        const edge = dragging === "start" ? "from" : "to";
        const next = moveLoopEdge(preview, edge, barIndexOf(beat), getBarMap().barCount);
        if (next[edge] !== preview[edge]) {
            preview = next;
            highlightBars(preview);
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
        if (range.from !== locked?.from || range.to !== locked?.to) {
            setBars(range);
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
    closeButton.addEventListener("click", clearBars);

    // The renderer reuses its previous beat objects on redraw. Those objects
    // belong to the old track, so rebind only the highlight after layout.
    function restoreHighlight() {
        api.postRenderFinished.off(restoreHighlight);
        if (locked) highlightBars(locked);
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
        setBars,
        clearBars,
        clear() {
            api.postRenderFinished.off(restoreHighlight);
            api.playbackRangeHighlightChanged.off(onHighlightChanged);
            api.beatMouseDown.off(onBeatMouseDown);
            api.beatMouseUp.off(onBeatMouseUp);
            api.applyPlaybackRangeFromHighlight = originalApply;
            document.body.classList.remove("at-selection-handle-drag");
            wrapper.remove();
        },
    };
}
