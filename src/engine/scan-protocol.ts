import type { Delegate } from "./delegate";
import { frameTo543, type HolisticLike, type FrameOptions } from "./holistic-frame";
import type { RecognizerFrame } from "./recognizer";

export type ScanRequest =
  | { type: "start"; mode: "hands" | "words"; delegates: Delegate[] }
  | { type: "scan"; image: ImageBitmap; time: number; count: 1 | 2; options?: FrameOptions };

export function packWords(result: HolisticLike, options?: FrameOptions) {
  const left = result.leftHandLandmarks?.[0] ?? null;
  const right = result.rightHandLandmarks?.[0] ?? null;
  // Transfer one flat model input instead of cloning hundreds of face/pose objects.
  const frame = left?.length || right?.length ? frameTo543(result, options) : null;
  return { left, right, frame };
}

export type Scans = { hands: RecognizerFrame; words: ReturnType<typeof packWords> };
