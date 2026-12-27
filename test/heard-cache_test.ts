// What was heard of a video is kept, so that listening again does not play it.
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@^1.0.17";
import { clearHeard, heardBytes, HeardStore } from "../frontend/src/practice/heard-cache.ts";

const RATE = 1000;

Deno.test("a piece heard before is given again, also a part of it, and can be cleared", async () => {
    await clearHeard();
    const store = await HeardStore.open("youtube-abc", RATE);
    assertEquals(await store.get(10, 2), null);
    const left = Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 10) * 0.5);
    const right = left.map((x) => x / 2);
    await store.put({ time: 10, pcm: left.map((x, i) => (x + right[i]) / 2), sides: [left, right] });

    // Another visit finds it
    const again = await HeardStore.open("youtube-abc", RATE);
    assertEquals(again.ranges, [{ from: 10, to: 14 }]);
    assert(again.has(11, 2));
    assert(!again.has(13, 2));
    const part = (await again.get(11, 2))!;
    assertEquals([part.time, part.pcm.length, part.sides.length], [11, 2000, 2]);
    assertAlmostEquals(part.sides[0][5], left[1005], 1e-4);
    assertAlmostEquals(part.pcm[5], (left[1005] + right[1005]) / 2, 1e-4);

    // Another video or another rate are apart
    assertEquals((await HeardStore.open("youtube-other", RATE)).ranges, []);
    assertEquals((await HeardStore.open("youtube-abc", 2000)).ranges, []);

    assertEquals(await heardBytes(), 4000 * 2 * 2);
    await clearHeard();
    assertEquals(await heardBytes(), 0);
    assertEquals((await HeardStore.open("youtube-abc", RATE)).ranges, []);
});

Deno.test("a mono piece stays mono", async () => {
    await clearHeard();
    const store = await HeardStore.open("audio-1", RATE);
    await store.put({ time: 0, pcm: new Float32Array(500).fill(0.25), sides: [] });
    const piece = (await store.get(0, 0.5))!;
    assertEquals(piece.sides, []);
    assertAlmostEquals(piece.pcm[0], 0.25, 1e-4);
    await clearHeard();
});
