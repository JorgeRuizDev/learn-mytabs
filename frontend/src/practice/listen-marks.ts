/// <reference lib="dom" />
/** What came of each note, under it on the tab (R48): rhythm and pitch apart, in words and not only with color. */
import type { AlphaTabApi } from "@coderline/alphatab";
import type { Comparison } from "./listen-match.ts";
import type { TargetPlace } from "./listen-targets.ts";

export interface MarkText {
    /** One line for each thing that is off */
    lines: string[];
    tone: "good" | "off" | "missed" | "none";
}

/** Null when there is nothing to say, as with a slur. */
export function describe({ timing, pitch }: Comparison): MarkText | null {
    if (timing.state === "pending" || (timing.state === "unjudged" && timing.reason === "legato")) {
        return null;
    }
    if (timing.state === "unjudged") {
        return { lines: ["not judged"], tone: "none" };
    }
    if (timing.state === "missed") {
        return { lines: ["missed"], tone: "missed" };
    }
    const lines = [
        ...(timing.state === "off" ? [`${Math.round(Math.abs(timing.value))} ms ${timing.value > 0 ? "late" : "early"}`] : []),
        ...(pitch.state === "off" ? [Math.abs(pitch.value) >= 60 ? "other note" : `${Math.round(Math.abs(pitch.value))} cents ${pitch.value > 0 ? "high" : "low"}`] : []),
    ];
    if (lines.length) {
        return { lines, tone: "off" };
    }
    return { lines: [pitch.state === "hit" ? "✓" : "in time"], tone: "good" };
}

export interface ListenMarks {
    show(track: number, place: TargetPlace, comparison: Comparison): void;
    clear(): void;
}

export function setupListenMarks(container: HTMLElement, api: AlphaTabApi): ListenMarks {
    const wrapper = document.createElement("div");
    wrapper.className = "listen-marks";
    wrapper.setAttribute("aria-hidden", "true");
    container.appendChild(wrapper);
    const marks = new Map<string, { element: HTMLElement; track: number; bar: number; beat: number }>();

    const place = ({ element, track, bar, beat }: { element: HTMLElement; track: number; bar: number; beat: number }) => {
        const beats = api.score?.tracks[track]?.staves.flatMap((staff) => staff.bars[bar]?.voices ?? []).flatMap((voice) => voice.beats) ?? [];
        const written = beats.find((one) => one.playbackStart === beat && !one.graceType && one.notes.length > 0);
        const bounds = written && api.boundsLookup?.findBeat(written);
        element.hidden = !bounds;
        if (bounds) {
            const { y, h } = bounds.barBounds.visualBounds;
            element.style.left = `${bounds.onNotesX}px`;
            element.style.top = `${y + h + 2}px`;
        }
    };
    api.postRenderFinished.on(() => marks.forEach(place));

    return {
        show(track, { bar, beat }, comparison) {
            const key = `${track}:${bar}:${beat}`;
            const text = describe(comparison);
            let mark = marks.get(key);
            if (!text) {
                mark?.element.remove();
                marks.delete(key);
                return;
            }
            if (!mark) {
                mark = { element: document.createElement("div"), track, bar, beat };
                marks.set(key, mark);
                place(mark);
                wrapper.appendChild(mark.element);
            }
            mark.element.className = `listen-mark ${text.tone}`;
            mark.element.replaceChildren(...text.lines.map((line) => {
                const row = document.createElement("span");
                row.textContent = line;
                return row;
            }));
        },
        clear() {
            marks.clear();
            wrapper.replaceChildren();
        },
    };
}
