"use client";

import type { Landmark } from "./landmarks";
import { normalizeCustomGestureHand } from "./asl-alphabet";
import type { StoredCustomGesture } from "@/lib/storage";

export type CustomGestureMatch = {
  id: string;
  label: string;
  hands: 1 | 2;
  confidence: number;
  motion: boolean;
};

const SAMPLE_FRAMES = 16;
// Scores scale against these clear-match distances; the Custom panel lets the
// user choose how much confidence is required before a match can trigger.
const ONE_CLEAR_DISTANCE = 3.2;
const TWO_CLEAR_DISTANCE = 4.5;
const MOTION_MATCH_BONUS = 1.15; // motion gestures get a bit more tolerance
const MAX_FRAME_DISTANCE_MULT = 1.85; // reject only clearly different frames
const STATIC_MOTION = 0.16;
const INPUT_STATIC_MOTION = 0.3;
const WRIST_TRAVEL_MOTION = 0.25;

// ---- Motion matching ------------------------------------------------------
// Motion gestures are matched in time, not frame counts: the live window is
// resampled to a fixed step, then aligned to the recording with dynamic time
// warping, so a fast (or unevenly paced) performance still lines up with a
// slower recording, and a dropped camera frame is interpolated over.

/** Live window resampling step. */
const LIVE_STEP_MS = 40;
/** Frame spacing assumed when no timestamps are passed (~30 fps). */
const DEFAULT_FRAME_MS = 33;
/** A tracking gap longer than this means the hand really left the frame. */
export const CUSTOM_MAX_GAP_MS = 300;
/** Wrist-path weight per palm length moved, so a swipe left ≠ swipe right. */
const TRAJECTORY_WEIGHT = 0.5;
/** Palm length (image units) assumed for recordings saved without one. */
const DEFAULT_PALM_SCALE = 0.12;
/** Older recordings were a fixed 2.2 s window with no timestamps. */
const LEGACY_CAPTURE_MS = 2200;
/** Accept performances from 3× faster to 2.5× slower than the recording. */
const FASTEST_SPEEDUP = 3;
const SLOWEST_SLOWDOWN = 2.5;
/** The live movement must reach this share of the recorded movement's extent. */
const MIN_MOTION_COVERAGE = 0.45;
/** …and at least this much in absolute terms, so tracking jitter never counts. */
const MIN_MOTION_EXCURSION = 0.5;
/** DTW start positions are tried every N live samples (80 ms). */
const START_STEP = 2;
const STORED_MOTION_FRAMES = 24;
/** Handshape change (palm units) that makes a recording a motion even when slow. */
const RECORDED_SHAPE_CHANGE = 1.2;
/** Idle trimming: keep this much stillness around the movement. */
const TRIM_PAD_MS = 150;
const TRIM_FLOOR_PER_S = 1.5;
const TRIM_PEAK_SHARE = 0.2;

type Sequence = Float32Array[]; // normalized frames
type TimedFrame = { v: Float32Array; t: number; scale: number };
type MotionTemplate = { frames: Sequence; durationMs: number; excursion: number };
type LiveMotion = { frames: Sequence; scale: number; excursion: Float32Array; maxExcursion: number };

function cloneHand(points: Landmark[]): Landmark[] {
  return points.map((p) => ({ x: p.x, y: p.y, z: p.z }));
}

function sortHands(hands: Landmark[][]): Landmark[][] {
  return [...hands].sort((a, b) => (a[0]?.x ?? 0) - (b[0]?.x ?? 0)).map(cloneHand);
}

function normalizeOneHand(points: Landmark[] | null | undefined, mirror: boolean): Float32Array | null {
  if (!points || points.length < 21) return null;
  return normalizeCustomGestureHand(points, mirror);
}

function normalizeTwoHands(hands: Landmark[][], mirror: boolean): Float32Array | null {
  if (hands.length < 2) return null;
  const ordered = sortHands(hands).slice(0, 2);
  let left = ordered[0];
  let right = ordered[1];
  if (mirror) {
    left = ordered[1];
    right = ordered[0];
  }
  const a = normalizeOneHand(left, mirror);
  const b = normalizeOneHand(right, mirror);
  if (!a || b == null) return null;
  const out = new Float32Array(126);
  out.set(a, 0);
  out.set(b, 63);
  return out;
}

function normalizeFrameHands(hands: Landmark[][], mirror: boolean): Float32Array | null {
  if (!hands || hands.length === 0) return null;
  if (hands.length === 1) return normalizeOneHand(hands[0], mirror);
  return normalizeTwoHands(hands, mirror);
}

function palmLength(points: Landmark[]): number {
  if (!points || points.length < 10) return DEFAULT_PALM_SCALE;
  return Math.hypot(points[9].x - points[0].x, points[9].y - points[0].y) || DEFAULT_PALM_SCALE;
}

function median(values: number[]): number {
  if (values.length === 0) return DEFAULT_PALM_SCALE;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function resampleSequence(frames: Float32Array[], count: number): Float32Array[] {
  if (frames.length === 0) return [];
  if (frames.length === 1) return Array.from({ length: count }, () => new Float32Array(frames[0]));
  const out: Float32Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i * (frames.length - 1)) / Math.max(1, count - 1);
    const idx = Math.round(t);
    out.push(new Float32Array(frames[Math.min(frames.length - 1, Math.max(0, idx))]));
  }
  return out;
}

/** `count` frames evenly spaced in time, linearly interpolated between samples. */
function resampleTimed(frames: TimedFrame[], count: number): Sequence {
  if (frames.length === 0) return [];
  if (frames.length === 1 || count <= 1) return Array.from({ length: Math.max(1, count) }, () => new Float32Array(frames[0].v));
  const t0 = frames[0].t;
  const t1 = frames[frames.length - 1].t;
  const out: Sequence = [];
  let k = 0;
  for (let i = 0; i < count; i += 1) {
    const t = t0 + ((t1 - t0) * i) / (count - 1);
    while (k < frames.length - 2 && frames[k + 1].t < t) k += 1;
    const a = frames[k];
    const b = frames[k + 1];
    const span = b.t - a.t;
    const u = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 0;
    const frame = new Float32Array(a.v.length);
    for (let d = 0; d < frame.length; d += 1) frame[d] = a.v[d] + (b.v[d] - a.v[d]) * u;
    out.push(frame);
  }
  return out;
}

function keepModalHands<T extends { length: number }>(frames: T[]): T[] {
  // Capture hands count is defined by the modal frame (two-hand frames win ties).
  let oneHand = 0;
  for (const frame of frames) if (frame.length === 63) oneHand += 1;
  const modalLen = oneHand > frames.length - oneHand ? 63 : 126;
  return frames.filter((f) => f.length === modalLen);
}

/** Normalized frames with timestamps and palm size; `splitGaps` keeps only the latest unbroken run. */
function normalizeTimedFrames(
  frameHands: Landmark[][][],
  times: number[] | undefined,
  mirror: boolean,
  splitGaps: boolean,
): TimedFrame[] | null {
  const out: TimedFrame[] = [];
  frameHands.forEach((hands, index) => {
    const v = normalizeFrameHands(hands, mirror);
    if (!v) return;
    const used = hands.slice(0, 2);
    const scale = used.reduce((sum, hand) => sum + palmLength(hand), 0) / used.length;
    const t = times?.[index];
    out.push({ v, t: typeof t === "number" && Number.isFinite(t) ? t : index * DEFAULT_FRAME_MS, scale });
  });
  if (out.length === 0) return null;
  if (splitGaps) {
    let start = out.length - 1;
    while (start > 0) {
      const gap = out[start].t - out[start - 1].t;
      if (gap <= 0 || gap > CUSTOM_MAX_GAP_MS || out[start].v.length !== out[start - 1].v.length) break;
      start--;
    }
    return out.slice(start);
  }
  const modalLen = keepModalHands(out.map((f) => f.v))[0]?.length;
  return out.filter((frame) => frame.v.length === modalLen);
}

/**
 * Feature distance between two normalized frames: handshape (palm units) plus
 * the wrist move between them in palm lengths.
 */
function frameDelta(a: Float32Array, b: Float32Array, scale: number): number {
  let sum = 0;
  for (let d = 2; d < a.length; d += 1) {
    if (d === 63) {
      d = 64;
      continue;
    }
    const delta = a[d] - b[d];
    sum += delta * delta;
  }
  const k = TRAJECTORY_WEIGHT / scale;
  for (let offset = 0; offset < a.length; offset += 63) {
    const dx = (a[offset] - b[offset]) * k;
    const dy = (a[offset + 1] - b[offset + 1]) * k;
    sum += dx * dx + dy * dy;
  }
  return Math.sqrt(sum);
}

/** Drop the still hand before and after the movement (plus a little padding). */
function trimIdle(frames: TimedFrame[]): TimedFrame[] {
  if (frames.length < 3) return frames;
  const scale = median(frames.map((f) => f.scale));
  const activity: number[] = [];
  for (let k = 1; k < frames.length; k += 1) {
    const dtSeconds = Math.max(1, frames[k].t - frames[k - 1].t) / 1000;
    activity.push(frameDelta(frames[k - 1].v, frames[k].v, scale) / dtSeconds);
  }
  const peak = Math.max(...activity);
  const threshold = Math.max(TRIM_FLOOR_PER_S, peak * TRIM_PEAK_SHARE);
  const first = activity.findIndex((value) => value >= threshold);
  if (first < 0) return frames;
  let last = first;
  for (let k = activity.length - 1; k >= first; k -= 1) {
    if (activity[k] >= threshold) {
      last = k;
      break;
    }
  }
  const from = frames[first].t - TRIM_PAD_MS;
  const to = frames[last + 1].t + TRIM_PAD_MS;
  const kept = frames.filter((frame) => frame.t >= from && frame.t <= to);
  return kept.length >= 2 ? kept : frames;
}

/** Make camera-space wrist movement relative to the start of this sequence. */
function relativeTrajectory(sequence: Sequence): Sequence {
  if (sequence.length === 0) return sequence;
  const features = sequence[0].length;
  const hands = features === 126 ? 2 : 1;
  const out = sequence.map((frame) => new Float32Array(frame));
  for (let hand = 0; hand < hands; hand += 1) {
    const wrist = hand * 63;
    const startX = sequence[0][wrist];
    const startY = sequence[0][wrist + 1];
    for (const frame of out) {
      frame[wrist] = (frame[wrist] - startX) * 1.5;
      frame[wrist + 1] = (frame[wrist + 1] - startY) * 1.5;
    }
  }
  return out;
}

function motionAmount(sequence: Sequence): number {
  if (sequence.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < sequence.length; i += 1) {
    const a = sequence[i - 1];
    const b = sequence[i];
    let d = 0;
    for (let j = 0; j < a.length && j < b.length; j += 1) {
      const delta = a[j] - b[j];
      d += delta * delta;
    }
    total += Math.sqrt(d);
  }
  return total / (sequence.length - 1);
}

function wristTravel(sequence: Sequence): number {
  if (sequence.length < 2) return 0;
  const hands = sequence[0].length === 126 ? 2 : 1;
  let total = 0;
  for (let frame = 1; frame < sequence.length; frame += 1) {
    for (let hand = 0; hand < hands; hand += 1) {
      const offset = hand * 63;
      const dx = sequence[frame][offset] - sequence[frame - 1][offset];
      const dy = sequence[frame][offset + 1] - sequence[frame - 1][offset + 1];
      total += Math.hypot(dx, dy);
    }
  }
  return total / hands;
}

function isMotionSequence(sequence: Sequence): boolean {
  return motionAmount(sequence) > STATIC_MOTION || wristTravel(sequence) > WRIST_TRAVEL_MOTION;
}

function sequenceDistance(a: Sequence, b: Sequence): { avg: number; max: number } {
  if (a.length === 0 || b.length === 0) return { avg: Number.POSITIVE_INFINITY, max: Number.POSITIVE_INFINITY };
  if (a[0].length !== b[0].length) return { avg: Number.POSITIVE_INFINITY, max: Number.POSITIVE_INFINITY };
  let total = 0;
  let max = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    let d = 0;
    for (let j = 0; j < x.length; j += 1) {
      const delta = x[j] - y[j];
      d += delta * delta;
    }
    const frame = Math.sqrt(d);
    total += frame;
    if (frame > max) max = frame;
  }
  return { avg: total / a.length, max };
}

/** Live window → evenly timed frames plus each start's running movement extent. */
function liveMotion(timed: TimedFrame[]): LiveMotion | null {
  if (timed.length < 2) return null;
  const span = timed[timed.length - 1].t - timed[0].t;
  const count = Math.max(2, Math.round(span / LIVE_STEP_MS) + 1);
  const frames = resampleTimed(timed, count);
  const scale = median(timed.map((f) => f.scale));
  const n = frames.length;
  // excursion[s * n + j] = furthest any frame in s..j got from frame s.
  const excursion = new Float32Array(n * n);
  let maxExcursion = 0;
  for (let s = 0; s < n; s += START_STEP) {
    let furthest = 0;
    for (let j = s + 1; j < n; j += 1) {
      furthest = Math.max(furthest, frameDelta(frames[s], frames[j], scale));
      excursion[s * n + j] = furthest;
    }
    maxExcursion = Math.max(maxExcursion, furthest);
  }
  return { frames, scale, excursion, maxExcursion };
}

/**
 * Subsequence dynamic time warping: the recording must be traversed start to
 * end, but it may line up with any stretch of the live window that is 3×
 * faster to 2.5× slower, with uneven pacing inside it. Wrist paths are taken
 * relative to the chosen start, so the motion can happen anywhere in frame.
 */
function matchMotion(live: LiveMotion, template: MotionTemplate): { avg: number; max: number } | null {
  const tpl = template.frames;
  const m = tpl.length;
  const n = live.frames.length;
  if (m === 0 || n < 2 || live.frames[0].length !== tpl[0].length) return null;
  const features = tpl[0].length;
  const twoHands = features === 126;
  const needed = Math.max(MIN_MOTION_EXCURSION, template.excursion * MIN_MOTION_COVERAGE);
  const minSpan = Math.max(2, Math.round(template.durationMs / FASTEST_SPEEDUP / LIVE_STEP_MS) + 1);
  if (n < minSpan || live.maxExcursion < needed) return null;

  // Handshape cost does not depend on the start, so compute it once.
  const shape = new Float64Array(m * n);
  for (let i = 0; i < m; i += 1) {
    const a = tpl[i];
    for (let j = 0; j < n; j += 1) {
      const b = live.frames[j];
      let sum = 0;
      for (let d = 2; d < features; d += 1) {
        if (d === 63) {
          d = 64;
          continue;
        }
        const delta = a[d] - b[d];
        sum += delta * delta;
      }
      shape[i * n + j] = sum;
    }
  }

  const maxSpan = Math.max(minSpan, Math.round((template.durationMs * SLOWEST_SLOWDOWN) / LIVE_STEP_MS) + 1);
  const k = TRAJECTORY_WEIGHT / live.scale;
  // A return to the starting pose must not count as another forward stroke.
  // Project each frame onto the recorded displacement. Loops (e.g. a wave)
  // have little net displacement, so rely on their full path instead.
  const direction = tpl[m - 1].map((value, d) => value - tpl[0][d]);
  const lengthSquared = direction.reduce((sum, v) => sum + v * v, 0);
  const directed = lengthSquared > 0 && Math.sqrt(lengthSquared) >= template.excursion * 0.6;
  const progress = directed ? live.frames.map((frame) => {
    let dot = 0;
    for (let d = 0; d < features; d++) {
      dot += direction[d] * frame[d] * (d % 63 < 2 ? k : 1);
    }
    return dot / lengthSquared;
  }) : null;
  const cost = new Float64Array(m * n);
  const steps = new Uint16Array(m * n);
  const worst = new Float64Array(m * n);
  let best: { avg: number; max: number } | null = null;

  for (let s = 0; s + minSpan <= n; s += START_STEP) {
    let end = Math.min(n, s + maxSpan);
    // No alignment can end beyond the last frame with enough forward progress.
    if (progress) {
      while (end >= s + minSpan && progress[end - 1] - progress[s] < 0.65) end--;
      if (end < s + minSpan) continue;
    }
    if (live.excursion[s * n + end - 1] < needed) continue;
    const origin = live.frames[s];
    for (let j = s; j < end; j += 1) {
      const b = live.frames[j];
      const x0 = (b[0] - origin[0]) * k;
      const y0 = (b[1] - origin[1]) * k;
      const x1 = twoHands ? (b[63] - origin[63]) * k : 0;
      const y1 = twoHands ? (b[64] - origin[64]) * k : 0;
      for (let i = 0; i < m; i += 1) {
        const a = tpl[i];
        let traj = (x0 - a[0]) ** 2 + (y0 - a[1]) ** 2;
        if (twoHands) traj += (x1 - a[63]) ** 2 + (y1 - a[64]) ** 2;
        const idx = i * n + j;
        const c = Math.sqrt(shape[idx] + traj);
        if (i === 0 && j === s) {
          cost[idx] = c;
          steps[idx] = 1;
          worst[idx] = c;
          continue;
        }
        let prev = -1;
        let prevCost = Number.POSITIVE_INFINITY;
        if (i > 0 && j > s && cost[idx - n - 1] < prevCost) {
          prev = idx - n - 1;
          prevCost = cost[prev];
        }
        if (i > 0 && cost[idx - n] < prevCost) {
          prev = idx - n;
          prevCost = cost[prev];
        }
        if (j > s && cost[idx - 1] < prevCost) {
          prev = idx - 1;
          prevCost = cost[prev];
        }
        cost[idx] = prevCost + c;
        steps[idx] = steps[prev] + 1;
        worst[idx] = Math.max(worst[prev], c);
      }
    }
    for (let j = s + minSpan - 1; j < end; j += 1) {
      // A held pose can't stand in for a movement.
      if (live.excursion[s * n + j] < needed) continue;
      if (progress && progress[j] - progress[s] < 0.65) continue;
      const idx = (m - 1) * n + j;
      const avg = cost[idx] / steps[idx];
      if (!best || avg < best.avg) best = { avg, max: worst[idx] };
    }
  }
  return best;
}

// Saved gestures don't change once recorded, so convert each one once
// instead of on every camera frame.
type CacheEntry = { sequence: Sequence | null; motion: number; template: MotionTemplate | null };
const sequenceCache = new WeakMap<StoredCustomGesture, CacheEntry>();

function cachedSample(gesture: StoredCustomGesture): CacheEntry {
  let entry = sequenceCache.get(gesture);
  if (!entry) {
    const frames = storedFrames(gesture);
    const sequence = frames ? relativeTrajectory(resampleSequence(frames, SAMPLE_FRAMES)) : null;
    // New recordings carry a duration only when they were saved as a motion.
    const motion = sequence && (gesture.durationMs || isMotionSequence(sequence)) ? 1 : 0;
    entry = { sequence, motion, template: frames && motion ? motionTemplate(gesture, frames) : null };
    sequenceCache.set(gesture, entry);
  }
  return entry;
}

function storedFrames(gesture: StoredCustomGesture): Sequence | null {
  const frames = (gesture.frames || [])
    .map((frame) => Float32Array.from(frame.filter((v) => typeof v === "number" && Number.isFinite(v))))
    .filter((frame) => frame.length === 63 || frame.length === 126);
  if (frames.length === 0) return null;
  const hands: 1 | 2 = gesture.hands === 2 || frames[0].length === 126 ? 2 : 1;
  const want = hands === 2 ? 126 : 63;
  const filtered = frames.filter((f) => f.length === want);
  return filtered.length > 0 ? filtered : null;
}

function motionTemplate(gesture: StoredCustomGesture, frames: Sequence): MotionTemplate {
  const scale = gesture.palmScale ?? DEFAULT_PALM_SCALE;
  const recorded = gesture.durationMs;
  // New recordings are already trimmed and evenly timed; older ones were a
  // fixed 2.2 s window, so trim their idle start/end here.
  const step = (recorded ?? LEGACY_CAPTURE_MS) / Math.max(1, frames.length - 1);
  let timed: TimedFrame[] = frames.map((v, index) => ({ v, t: index * step, scale }));
  if (!recorded) timed = trimIdle(timed);
  const durationMs = Math.max(2 * LIVE_STEP_MS, timed[timed.length - 1].t - timed[0].t);
  const sampled = resampleTimed(timed, SAMPLE_FRAMES);
  let excursion = 0;
  for (const frame of sampled) excursion = Math.max(excursion, frameDelta(sampled[0], frame, scale));
  // Wrist dims become the path from the start, in weighted palm lengths.
  const k = TRAJECTORY_WEIGHT / scale;
  const origin = sampled[0];
  const out = sampled.map((frame) => {
    const copy = new Float32Array(frame);
    for (let offset = 0; offset < copy.length; offset += 63) {
      copy[offset] = (frame[offset] - origin[offset]) * k;
      copy[offset + 1] = (frame[offset + 1] - origin[offset + 1]) * k;
    }
    return copy;
  });
  return { frames: out, durationMs, excursion };
}

export type PreparedCustomCapture = {
  hands: 1 | 2;
  frames: number[][];
  durationMs?: number;
  palmScale?: number;
};

/**
 * Turn a raw capture into what gets saved. A held pose becomes one averaged
 * frame; a motion keeps only the movement itself (idle start/end trimmed),
 * evenly re-timed so dropped camera frames and frame-rate jitter don't warp
 * its speed.
 */
export function prepareCustomCapture(frameHands: Landmark[][][], times?: number[]): PreparedCustomCapture | null {
  if (!frameHands || frameHands.length === 0) return null;
  const timed = normalizeTimedFrames(frameHands, times, false, false);
  if (!timed) return null;
  const modalLen = timed[0].v.length;
  const hands: 1 | 2 = modalLen === 126 ? 2 : 1;
  // Don't interpolate a gesture from isolated sightings or a tracking outage.
  if (timed.length < 8 || timed[timed.length - 1].t - timed[0].t < 400) return null;
  if (times && (times.length !== frameHands.length || !times.every(Number.isFinite))) return null;
  if (times && (timed[0].t - times[0] > CUSTOM_MAX_GAP_MS ||
      times[times.length - 1] - timed[timed.length - 1].t > CUSTOM_MAX_GAP_MS)) return null;
  for (let i = 1; i < timed.length; i++) {
    const gap = timed[i].t - timed[i - 1].t;
    if (gap <= 0 || gap > CUSTOM_MAX_GAP_MS) return null;
  }

  // Judge motion on the movement itself: averaged over the whole 2.2 s
  // recording, a quick flick between long holds looked like a still pose and
  // was saved as one.
  const trimmed = trimIdle(timed);
  if (!isRecordedMotion(trimmed)) {
    const avg = new Array<number>(modalLen).fill(0);
    for (const frame of timed) for (let j = 0; j < modalLen; j += 1) avg[j] += frame.v[j] / timed.length;
    return { hands, frames: [avg] };
  }

  const durationMs = Math.max(2 * LIVE_STEP_MS, trimmed[trimmed.length - 1].t - trimmed[0].t);
  return {
    hands,
    frames: resampleTimed(trimmed, STORED_MOTION_FRAMES).map((frame) => Array.from(frame)),
    durationMs,
    palmScale: median(trimmed.map((frame) => frame.scale)),
  };
}

/**
 * Motion vs held pose, on evenly timed (~30 fps) frames so the per-step
 * average reflects real speed. Motion if the hand moved quickly (average
 * step, same 0.14 threshold as before), the handshape ended up clearly
 * different at any speed, or the wrist travelled (0.12 image units).
 */
function isRecordedMotion(frames: TimedFrame[]): boolean {
  if (frames.length < 2) return false;
  const span = frames[frames.length - 1].t - frames[0].t;
  const kept = resampleTimed(frames, Math.max(2, Math.round(span / DEFAULT_FRAME_MS) + 1));
  let motion = 0;
  for (let i = 1; i < kept.length; i += 1) {
    let d = 0;
    for (let j = 0; j < kept[i].length; j += 1) {
      const delta = kept[i][j] - kept[i - 1][j];
      d += delta * delta;
    }
    motion += Math.sqrt(d);
  }
  motion /= kept.length - 1;
  // Wrist-relative handshape normalization removes camera-space movement,
  // so treat a deliberate wrist path as motion too.
  let wristExcursion = 0;
  for (const frame of kept) {
    for (let offset = 0; offset < frame.length; offset += 63) {
      wristExcursion = Math.max(
        wristExcursion,
        Math.hypot(frame[offset] - kept[0][offset], frame[offset + 1] - kept[0][offset + 1]),
      );
    }
  }
  // A slow open→close is under the speed threshold but is still a movement.
  let shapeExcursion = 0;
  for (const frame of kept) {
    let sum = 0;
    for (let d = 2; d < frame.length; d += 1) {
      if (d === 63) {
        d = 64;
        continue;
      }
      const delta = frame[d] - kept[0][d];
      sum += delta * delta;
    }
    shapeExcursion = Math.max(shapeExcursion, Math.sqrt(sum));
  }
  return motion >= 0.14 || wristExcursion >= 0.12 || shapeExcursion >= RECORDED_SHAPE_CHANGE;
}

/**
 * Classify a rolling window of frames (each frame: 1 or 2 hands). `times`
 * (ms, same length as the window) lets motion matching measure real speed;
 * without it frames are assumed ~33 ms apart.
 */
export function classifyCustomGesture(
  frameHands: Landmark[][][],
  gestures: StoredCustomGesture[],
  minConfidence = 0.2,
  times?: number[],
): CustomGestureMatch | null {
  if (!frameHands || frameHands.length === 0 || gestures.length === 0) return null;
  const candidates = [false, true]
    .map((mirror) => normalizeTimedFrames(frameHands, times, mirror, true))
    .filter((frames): frames is TimedFrame[] => frames !== null);
  if (!candidates.length || !frameHands[frameHands.length - 1]?.length) return null;
  const inputHands: 1 | 2 = candidates[0][0].v.length === 126 ? 2 : 1;
  // A held pose should reflect the current handshape, even after a long motion.
  const staticCandidates = candidates
    .map((candidate) => relativeTrajectory(resampleSequence(candidate.slice(-8).map((frame) => frame.v), SAMPLE_FRAMES)))
    .filter((candidate) => motionAmount(candidate) <= INPUT_STATIC_MOTION);

  // Built only when a motion gesture is checked.
  let liveCandidates: LiveMotion[] | null = null;
  const motionCandidates = () => {
    liveCandidates ??= candidates
      .map(liveMotion)
      .filter((live): live is LiveMotion => live !== null);
    return liveCandidates;
  };

  let best: (CustomGestureMatch & { avg: number; max: number; motion: boolean }) | null = null;
  for (const gesture of gestures) {
    const { sequence: sample, motion: sampleMotion, template } = cachedSample(gesture);
    if (!sample) continue;
    const gestureHands: 1 | 2 = gesture.hands === 2 || sample[0].length === 126 ? 2 : 1;
    if (gestureHands !== inputHands) continue;

    let chosen: { avg: number; max: number } | null = null;
    if (sampleMotion && template) {
      for (const live of motionCandidates()) {
        const d = matchMotion(live, template);
        if (d && (!chosen || d.avg < chosen.avg)) chosen = d;
      }
    } else {
      for (const candidate of staticCandidates) {
        if (candidate[0].length !== sample[0].length) continue;
        const d = sequenceDistance(candidate, sample);
        if (!chosen || d.avg < chosen.avg) chosen = d;
      }
    }
    if (!chosen || !Number.isFinite(chosen.avg)) continue;
    if (!best || chosen.avg < best.avg) {
      best = {
        id: gesture.id,
        label: gesture.label,
        hands: gestureHands,
        confidence: 0,
        avg: chosen.avg,
        max: chosen.max,
        motion: Boolean(sampleMotion),
      };
    }
  }

  const clearDistance = inputHands === 2 ? TWO_CLEAR_DISTANCE : ONE_CLEAR_DISTANCE;
  if (!best) return null;
  const confidenceScale = best.motion ? MOTION_MATCH_BONUS : 1;
  const limit = clearDistance * confidenceScale * (1 - minConfidence);
  if (best.avg > limit) return null;
  if (best.max > limit * MAX_FRAME_DISTANCE_MULT) return null;

  const confidence = Math.max(0, Math.min(0.99, 1 - best.avg / (clearDistance * confidenceScale)));
  if (confidence < minConfidence) return null;
  return { id: best.id, label: best.label, hands: best.hands, confidence, motion: best.motion };
}
