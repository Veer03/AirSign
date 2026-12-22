import type { StoredCustomGesture } from "@/lib/storage";
import type { Landmark } from "./landmarks";
import { classifyCustomGesture, CUSTOM_MAX_GAP_MS, type CustomGestureMatch } from "./custom-gesture-store";

/** Owns the history for a single live camera session. */
export class CustomGestureStream {
  private frames: Landmark[][][] = [];
  private times: number[] = [];
  private lastCheck = -Infinity;
  private match: CustomGestureMatch | null = null;

  reset() {
    this.frames = [];
    this.times = [];
    this.lastCheck = -Infinity;
    this.match = null;
  }

  consumeLock() {
    // Poses may repeat while held. Each motion needs fresh evidence.
    if (this.match?.motion) this.reset();
  }

  push(hands: Landmark[][], now: number, gestures: StoredCustomGesture[], confidence: number, recording: boolean) {
    if (recording || !gestures.length) {
      this.reset();
      return null;
    }
    const last = this.times.length - 1;
    if (last >= 0 && (now - this.times[last] > CUSTOM_MAX_GAP_MS ||
        (hands.length && hands.length !== this.frames[last].length))) this.reset();
    if (!hands.length) {
      // Keep brief gaps for interpolation, but never advance dwell on missing hands.
      this.match = null;
      this.lastCheck = -Infinity;
      return null;
    }
    this.frames.push(hands);
    this.times.push(now);
    while (this.times.length > 96 || now - this.times[0] > 2400) {
      this.frames.shift();
      this.times.shift();
    }
    if (now - this.lastCheck >= 80) {
      this.lastCheck = now;
      this.match = classifyCustomGesture(this.frames, gestures, confidence, this.times);
    }
    return this.match;
  }
}
