import { describe, expect, it } from "vitest";
import { classifyCustomGesture, prepareCustomCapture } from "../engine/custom-gesture-store";
import type { Landmark } from "../engine/landmarks";
import type { StoredCustomGesture } from "../lib/storage";
import { hand } from "./hand-fixture";
import { normalizeCustomGestureHand } from "../engine/asl-alphabet";
import { CustomGestureStream } from "../engine/custom-gesture-stream";
import { SignStabilizer } from "../engine/stabilize";

const UP = 0.2;
const DOWN = -0.12;
const TUCKED = { x: 0.47, y: 0.72 };
const OUT = { x: 0.25, y: 0.7 };
const FRAME_MS = 33;

const openPalm = () => hand([UP, UP, UP, UP], OUT, 2.5);
const fist = () => hand([DOWN, DOWN, DOWN, DOWN], TUCKED);
const pointUp = () => hand([UP, DOWN, DOWN, DOWN], TUCKED);

const shifted = (points: Landmark[], dx: number): Landmark[] => points.map((p) => ({ ...p, x: p.x + dx }));
const morph = (a: Landmark[], b: Landmark[], u: number): Landmark[] =>
  a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * u, y: p.y + (b[i].y - p.y) * u, z: p.z + (b[i].z - p.z) * u }));

/** Idle hold, then a movement lasting `moveMs`, then idle again. Returns frames + timestamps. */
function perform(
  pose: (u: number) => Landmark[],
  moveMs: number,
  { idleBeforeMs = 400, idleAfterMs = 400, dropFrames = [] as number[] } = {},
) {
  const frames: Landmark[][][] = [];
  const times: number[] = [];
  const total = idleBeforeMs + moveMs + idleAfterMs;
  let index = 0;
  for (let t = 0; t <= total; t += FRAME_MS, index += 1) {
    if (dropFrames.includes(index)) continue;
    const u = Math.min(1, Math.max(0, (t - idleBeforeMs) / moveMs));
    frames.push([pose(u)]);
    times.push(1000 + t);
  }
  return { frames, times };
}

const closeHand = (u: number) => morph(openPalm(), fist(), u);
const swipeRight = (u: number) => shifted(pointUp(), -0.15 + 0.3 * u);
const swipeLeft = (u: number) => shifted(pointUp(), 0.15 - 0.3 * u);

function record(label: string, pose: (u: number) => Landmark[], moveMs: number): StoredCustomGesture {
  const { frames, times } = perform(pose, moveMs, { idleBeforeMs: 600, idleAfterMs: 900 });
  const prepared = prepareCustomCapture(frames, times);
  if (!prepared) throw new Error("capture failed");
  // Every recording here is a movement and must be saved as one, not as a pose.
  expect(prepared.frames.length).toBeGreaterThan(1);
  expect(prepared.durationMs).toBeGreaterThan(0);
  return { id: label, label, createdAt: 0, ...prepared };
}

describe("custom motion gestures", () => {
  it("saves a slow handshape change as a motion, and a held pose as a pose", () => {
    expect(record("slow", closeHand, 1200).frames.length).toBeGreaterThan(1);
    const still = Array.from({ length: 60 }, () => [openPalm()]);
    const pose = prepareCustomCapture(still, still.map((_, i) => i * FRAME_MS));
    expect(pose?.frames).toHaveLength(1);
    expect(pose?.durationMs).toBeUndefined();
  });

  it("matches at a high confidence setting across speeds", () => {
    const saved = [record("close", closeHand, 900)];
    for (const ms of [1500, 900, 450, 300]) {
      const live = perform(closeHand, ms, { idleBeforeMs: 300, idleAfterMs: 300 });
      expect(classifyCustomGesture(live.frames, saved, 0.7, live.times)?.label, `${ms} ms`).toBe("close");
    }
  });

  it("trims the idle start/end of a recording to the movement itself", () => {
    const saved = record("close", closeHand, 600);
    expect(saved.frames.length).toBeGreaterThan(1);
    // 600 ms of movement plus a little padding, not the 2.1 s recording.
    expect(saved.durationMs).toBeGreaterThan(500);
    expect(saved.durationMs).toBeLessThan(1100);
    expect(saved.palmScale).toBeGreaterThan(0);
  });

  it("matches a performance three times faster than the recording", () => {
    const saved = [record("close", closeHand, 900)];
    const live = perform(closeHand, 300);
    expect(classifyCustomGesture(live.frames, saved, 0.2, live.times)?.label).toBe("close");
  });

  it("matches a slower performance too", () => {
    const saved = [record("close", closeHand, 500)];
    const live = perform(closeHand, 1000, { idleBeforeMs: 300, idleAfterMs: 200 });
    expect(classifyCustomGesture(live.frames, saved, 0.2, live.times)?.label).toBe("close");
  });

  it("survives dropped frames in the middle of a fast movement", () => {
    const saved = [record("close", closeHand, 600)];
    // Frames 13–15 fall inside the 400–700 ms movement.
    const live = perform(closeHand, 300, { dropFrames: [13, 14, 15] });
    expect(classifyCustomGesture(live.frames, saved, 0.2, live.times)?.label).toBe("close");
  });

  it("tells a swipe right from a swipe left with the same handshape", () => {
    const saved = [record("right", swipeRight, 500), record("left", swipeLeft, 500)];
    const fastRight = perform(swipeRight, 250);
    const fastLeft = perform(swipeLeft, 250);
    expect(classifyCustomGesture(fastRight.frames, saved, 0.2, fastRight.times)?.label).toBe("right");
    expect(classifyCustomGesture(fastLeft.frames, saved, 0.2, fastLeft.times)?.label).toBe("left");
  });

  it("does not fire a motion gesture on a still hand at its start or end pose", () => {
    const saved = [record("close", closeHand, 600)];
    for (const pose of [openPalm(), fist()]) {
      const frames = Array.from({ length: 40 }, () => [pose]);
      const times = frames.map((_, i) => i * FRAME_MS);
      expect(classifyCustomGesture(frames, saved, 0.2, times)).toBeNull();
    }
  });

  it("does not match a different movement", () => {
    const saved = [record("close", closeHand, 600)];
    const live = perform(swipeRight, 400);
    expect(classifyCustomGesture(live.frames, saved, 0.2, live.times)).toBeNull();
  });

  it("rejects the reverse movement even with no competing template", () => {
    const live = perform((u) => closeHand(1 - u), 500);
    expect(classifyCustomGesture(live.frames, [record("close", closeHand, 500)], 0.2, live.times)).toBeNull();
  });

  it("still matches gestures saved before timing was recorded", () => {
    // Old format: up to 24 frames spread over the whole 2.2 s capture, no duration.
    const { frames, times } = perform(closeHand, 600, { idleBeforeMs: 700, idleAfterMs: 900 });
    const prepared = prepareCustomCapture(frames, times)!;
    const legacyFrames = frames
      .filter((_, i) => i % 3 === 0)
      .map((hands) => Array.from(normalizeCustomGestureHand(hands[0])!));
    const legacy: StoredCustomGesture = { id: "old", label: "old", hands: prepared.hands, frames: legacyFrames, createdAt: 0 };
    const live = perform(closeHand, 300);
    expect(classifyCustomGesture(live.frames, [legacy], 0.2, live.times)?.label).toBe("old");
  });
});

describe("continuous custom recognition", () => {
  const saved = [record("close", closeHand, 500)];
  const pose = { id: "open", label: "open", createdAt: 0,
    ...prepareCustomCapture(Array.from({ length: 30 }, () => [openPalm()]))! };

  it("locks once per movement even at the shortest repeat setting", () => {
    const stream = new CustomGestureStream();
    const stabilizer = new SignStabilizer(250, 2, 800, 250);
    const live = perform(closeHand, 500, { idleBeforeMs: 396, idleAfterMs: 2600 });
    const locks: string[] = [];
    for (const offset of [0, 3600]) {
      live.frames.forEach((hands, i) => {
        const now = live.times[i] + offset;
        const match = stream.push(hands, now, saved, 0.2, false);
        const result = stabilizer.push(match && { sign: match.id, confidence: match.confidence }, now, 250, 0.2);
        if (result.locked) {
          locks.push(result.locked);
          stream.consumeLock();
        }
      });
      expect(locks).toHaveLength(offset ? 2 : 1);
    }
  });

  it("drops stale matches immediately when hands change or disappear", () => {
    const stream = new CustomGestureStream();
    const frames = Array.from({ length: 45 }, () => [openPalm()]);
    const both = [fist(), fist()];
    expect(classifyCustomGesture([...frames, both], [pose])).toBeNull();
    expect(stream.push([openPalm()], 0, [pose], 0.2, false)?.label).toBe("open");
    stream.consumeLock();
    expect(stream.push([openPalm()], 33, [pose], 0.2, false)?.label).toBe("open");
    expect(stream.push(both, 66, [pose], 0.2, false)).toBeNull();
    expect(stream.push([openPalm()], 99, [pose], 0.2, false)).toBeTruthy();
    expect(stream.push([], 132, [pose], 0.2, false)).toBeNull();
  });

  it("does not recognize or replay movement from a recording", () => {
    const stream = new CustomGestureStream();
    const live = perform(closeHand, 500);
    live.frames.forEach((hands, i) => {
      expect(stream.push(hands, live.times[i], saved, 0.2, true)).toBeNull();
    });
    expect(stream.push([fist()], live.times.at(-1)! + 33, saved, 0.2, false)).toBeNull();
  });

  it("rejects sparse or interrupted captures and accepts brief gaps", () => {
    expect(prepareCustomCapture([[openPalm()], [fist()]], [0, 2200])).toBeNull();
    const { frames, times } = perform(closeHand, 600);
    const gap = (ms: number) => times.map((t, i) => i > 12 ? t + ms : t);
    expect(prepareCustomCapture(frames, gap(400))).toBeNull();
    expect(prepareCustomCapture(frames, gap(-33))).toBeNull();
    expect(prepareCustomCapture(frames, gap(100))?.durationMs).toBeDefined();
  });
});
