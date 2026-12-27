// The delay of the equipment (R44), without a microphone.
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@^1.0.17";
import { CLICKS, findDelay } from "../frontend/src/practice/listen-delay.ts";
import { Detector } from "../frontend/src/practice/listen-detect.ts";
import { noise, randomFrom } from "./listen-sounds.ts";

Deno.test("CA-R44 the delay is the one that most clicks share, whatever else is heard", () => {
    const jitter = [0, 1, -1, 2, 0, 1, -2, 0];
    const heard = CLICKS.map((at, i) => at + 87 + jitter[i]);
    assertAlmostEquals(findDelay(CLICKS, heard)!.ms, 87, 1);
    // Two clicks lost and three noises
    const delay = findDelay(CLICKS, [...heard.slice(2), 40, 1333, 2100].sort((a, b) => a - b))!;
    assertAlmostEquals(delay.ms, 87, 1);
    assertEquals(delay.heard, 6);
    // Longer than the time between clicks, as with Bluetooth
    assertAlmostEquals(findDelay(CLICKS, CLICKS.map((at) => at + 510))!.ms, 510, 1);
});

Deno.test("CA-R44 without enough clicks there is no delay", () => {
    assertEquals(findDelay(CLICKS, []), null);
    assertEquals(findDelay(CLICKS, CLICKS.slice(3).map((at) => at + 87)), null);
    const random = randomFrom(4);
    assertEquals(findDelay(CLICKS, Array.from({ length: 12 }, () => random() * 4000)), null);
});

Deno.test("CA-R44 the knock is dated within 1 ms, also far from the speaker", () => {
    const rate = 48000;
    for (const level of [0.5, 0.02]) {
        const samples = new Float32Array(rate * 5);
        noise(samples, 0.001, randomFrom(2));
        for (const click of CLICKS) {
            const start = Math.round((200 + click) / 1000 * rate);
            for (let i = 0; i < 0.04 * rate; i++) {
                samples[start + i] += Math.sign(Math.sin(2 * Math.PI * 1500 * i / rate)) * level * Math.min(1, i / (0.004 * rate));
            }
        }
        const attacks: number[] = [];
        const detector = new Detector(rate, (heard) => heard.type === "attack" && attacks.push(heard.frame / rate * 1000));
        for (let i = 0; i < samples.length; i += 512) {
            detector.push(samples.subarray(i, i + 512), i);
        }
        const delay = findDelay(CLICKS, attacks)!;
        assertEquals(delay.heard, CLICKS.length);
        assert(Math.abs(delay.ms - 200) < 1, String(delay.ms));
    }
});
