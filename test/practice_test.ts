// Practice rules (R11, R13, R14, R16, R18, R22, R57, N04), without audio or a browser.
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@^1.0.17";
import { BarMap, moveLoopEdge, type PlayedBar } from "../frontend/src/practice/bar-map.ts";
import { clampLatency, delayCursor } from "../frontend/src/practice/cursor-delay.ts";
import { Mixer } from "../frontend/src/practice/mixer.ts";
import { type KeyLike, resolveShortcut } from "../frontend/src/practice/shortcuts.ts";
import { clampSpeed, effectiveBpm, formatNumber, stepBpm } from "../frontend/src/practice/speed.ts";
import { Transport } from "../frontend/src/practice/transport.ts";

/** Score A of the specs: 4 bars of 4/4 at 120, then 2 of 3/4 at 90. */
function scoreA(order = [0, 1, 2, 3, 4, 5]): BarMap {
    let start = 0;
    return new BarMap(order.map((index): PlayedBar => {
        const numerator = index < 4 ? 4 : 3;
        const bar = {
            index,
            start,
            end: start + numerator * 960,
            numerator,
            denominator: 4,
            tempos: index === 0 ? [{ tick: start, bpm: 120 }] : index === 4 ? [{ tick: start, bpm: 90 }] : [],
            section: index === 0 ? "Inicio" : index === 4 ? "Salida" : undefined,
        };
        start = bar.end;
        return bar;
    }));
}

Deno.test("B1 the tempo in force comes from the last change, not only from the bar", () => {
    const map = scoreA();
    assertEquals(map.tempoAt(3 * 3840), 120);
    assertEquals(map.tempoAt(map.first(4)!.start), 90);
    assertEquals(map.tempoAt(map.first(5)!.start), 90);
});

Deno.test("CA-R11 bars and sections, also through written repeats", () => {
    const map = scoreA([0, 1, 0, 1, 2]);
    assertEquals(map.barCount, 3);
    assertEquals(map.step(3840, 1)!.index, 0);
    assertEquals(map.step(0, -1)!.start, 0);
    assertEquals(scoreA().sections(), [{ index: 0, name: "Inicio" }, { index: 4, name: "Salida" }]);
});

Deno.test("CA-R13 a loop is made of whole bars and is never empty or inverted", () => {
    const map = scoreA();
    const ticks = map.ticksOf({ from: 1, to: 3 })!;
    assertEquals(ticks.startTick, 3840);
    assertEquals(map.barsOf(ticks), { from: 1, to: 3 });
    assertEquals(moveLoopEdge({ from: 2, to: 3 }, "to", 0, 6), { from: 2, to: 2 });
    assertEquals(moveLoopEdge({ from: 2, to: 3 }, "from", 9, 6), { from: 3, to: 3 });
    assertEquals(moveLoopEdge({ from: 2, to: 3 }, "to", 99, 6), { from: 2, to: 5 });
    assertEquals(moveLoopEdge({ from: 2, to: 3 }, "from", NaN, 6), { from: 2, to: 3 });
});

Deno.test("CA-R16 75 % is 90 and 67.5 BPM, and one step up is 91", () => {
    assertEquals([effectiveBpm(120, 75), effectiveBpm(90, 75)], [90, 67.5]);
    assertAlmostEquals(effectiveBpm(120, stepBpm(120, 75, 1)), 91);
    assertEquals([clampSpeed("0"), clampSpeed(1e4), clampSpeed("x"), clampSpeed("")], [20, 1000, 100, 100]);
    assertEquals([formatNumber(90), formatNumber(67.5)], ["90", "67.5"]);
});

function player(bars = { initial: 2, lap: 1 }) {
    const log: string[] = [];
    let finish = () => {};
    const transport = new Transport({
        prepare: () => 100,
        play: (from) => log.push(`play ${from}`),
        pause: () => log.push("pause"),
        countIn: (n, _from, done) => {
            log.push(`count ${n}`);
            finish = done;
        },
        cancelCountIn: () => log.push("cancel"),
        seekToStart: () => log.push("home"),
    }, () => bars);
    return { transport, log, finish: () => finish() };
}

Deno.test("B2 CA-R14 resuming a pause does not count again, a new position does", () => {
    const { transport, log, finish } = player();
    transport.start();
    finish();
    transport.pause();
    transport.start();
    assertEquals(log, ["count 2", "play 100", "pause", "play null"]);
    transport.pause();
    transport.moved();
    transport.start();
    assertEquals(log.at(-1), "count 2");
});

Deno.test("CA-R14 cancelling the count leaves it ready to count again", () => {
    const { transport, log } = player();
    transport.start();
    transport.toggle();
    assertEquals(transport.state, "ready");
    transport.toggle();
    assertEquals(log, ["count 2", "cancel", "count 2"]);
});

Deno.test("CA-R14 each lap counts its own bars, once", () => {
    const { transport, log, finish } = player();
    transport.start();
    finish();
    transport.finished(true);
    transport.finished(true);
    transport.mediaPaused();
    assertEquals(transport.state, "counting");
    finish();
    assertEquals(log, ["count 2", "play 100", "home", "count 1", "play 100"]);
});

Deno.test("CA-R11 returning to the start stops, and the end leaves it ready", () => {
    const { transport, log } = player({ initial: 0, lap: 0 });
    transport.start();
    transport.returnToStart();
    assertEquals(log, ["play 100", "pause", "home"]);
    assertEquals(transport.state, "ready");
    transport.start();
    transport.finished(false);
    assertEquals(transport.state, "ready");
});

Deno.test("B4 CA-N04 a focused field or control gets the keys first", () => {
    const key = (code: string, key: string, more: Partial<KeyLike> = {}) => resolveShortcut({ code, key, ...more });
    const field = { target: { tagName: "INPUT", type: "text" } };
    for (const [code, k] of [["Space", " "], ["KeyL", "l"], ["Backspace", "Backspace"], ["Digit1", "1"], ["ArrowLeft", "ArrowLeft"]]) {
        assertEquals(key(code, k, field), null);
    }
    assertEquals(key("Enter", "Enter", field), "leaveField");
    assertEquals(key("Space", " ", { target: { tagName: "BUTTON" } }), null);
    assertEquals(key("KeyL", "l", { target: { tagName: "BUTTON" } }), "toggleLoop");
    assertEquals(key("Space", " "), "playPause");
    assertEquals(key("KeyC", "c", { ctrlKey: true }), null);
    assertEquals(key("KeyL", "l", { repeat: true }), null);
    assertEquals(key("ArrowRight", "ArrowRight", { shiftKey: true }), "extendLoop");
});

Deno.test("B3 CA-R57 a level is kept through mute and solo", () => {
    const mixer = new Mixer();
    assertEquals(mixer.setVolume(0, "25"), 25);
    assertEquals(mixer.setVolume(1, "0"), 0);
    mixer.toggleSolo(1, [0, 1]);
    assert(mixer.isMuted(0) && !mixer.isMuted(1));
    mixer.toggleSolo(1, [0, 1]);
    mixer.toggleMute(0);
    assert(mixer.isMuted(0) && !mixer.isMuted(1));
    assertEquals([mixer.volumeOf(0), mixer.volumeOf(1), mixer.volumeOf(2)], [25, 0, 100]);
    assertEquals(mixer.setVolume(0, ""), 25);
});

Deno.test("CA-R22 the cursor waits only while playing", async () => {
    const ticks: number[] = [];
    let isPlaying = true;
    const host = { _cursorUpdateTick: (tick: number) => void ticks.push(tick) };
    const undo = delayCursor(host, () => isPlaying, 40);
    host._cursorUpdateTick(1);
    assertEquals(ticks, []);
    await new Promise((r) => setTimeout(r, 80));
    assertEquals(ticks, [1]);
    host._cursorUpdateTick(2);
    isPlaying = false;
    host._cursorUpdateTick(3);
    undo();
    await new Promise((r) => setTimeout(r, 60));
    assertEquals(ticks, [1, 3]);
    assertEquals([clampLatency("40"), clampLatency(-5), clampLatency("x")], [40, 0, 0]);
});
