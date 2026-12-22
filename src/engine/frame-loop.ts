/** Pace tracking independently from the browser's native camera preview. */
export class FramePacer {
  private next = 0;
  private cost = 0;
  private lastActive = 0;

  due(now: number) {
    return now >= this.next;
  }

  finish(start: number, elapsed: number, active: boolean, background: boolean) {
    if (active || !this.lastActive) this.lastActive = start;
    // Ignore one-off model warm-up and brief stalls. Reserve part of the UI
    // thread for drawing/input on browsers without worker vision support.
    this.cost += (Math.min(100, elapsed) - this.cost) * 0.15;
    const interval = Math.max(
      start - this.lastActive > 650 ? 66 : 0,
      background ? 0 : this.cost / 0.65,
    );
    this.next = start + interval - 2;
  }
}

type LoopOptions<T> = {
  video: HTMLVideoElement;
  background: () => boolean;
  scan: (now: number) => Promise<T>;
  render: (result: T, now: number) => boolean;
  reset: () => void;
  failed: () => void;
};

/** Keep the next camera callback registered during inference. Skipped frames
 * are never copied or queued, and a hidden tab cannot commit a stale sign. */
export function runFrameLoop<T>({ video, background, scan, render, reset, failed }: LoopOptions<T>) {
  const native = typeof video.requestVideoFrameCallback === "function";
  const pacer = new FramePacer();
  let id = 0;
  let stopped = false;
  let busy = false;
  let lastVideoTime = -1;
  let lastStart = -1;
  let generation = 0;
  let errors = 0;

  function schedule() {
    if (stopped || document.hidden) return;
    id = native ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }

  function cancel() {
    generation++;
    if (native) video.cancelVideoFrameCallback?.(id);
    else cancelAnimationFrame(id);
  }

  function visibility() {
    cancel();
    lastStart = -1;
    reset();
    schedule();
  }

  function stop() {
    stopped = true;
    cancel();
    document.removeEventListener("visibilitychange", visibility);
  }

  async function tick() {
    if (stopped || document.hidden) return;
    schedule();
    if (busy || video.readyState < 2 || !video.videoWidth) return;
    if (!native && lastVideoTime === video.currentTime) return;
    const now = performance.now();
    if (!pacer.due(now)) return;
    lastVideoTime = video.currentTime;
    if (lastStart >= 0 && now - lastStart > 450) reset();
    lastStart = now;
    const token = generation;
    busy = true;
    try {
      const result = await scan(now);
      if (stopped || token !== generation || document.hidden) return;
      if (performance.now() - now > 450) throw new Error("Tracking result expired");
      const active = render(result, now);
      pacer.finish(now, performance.now() - now, active, background());
      errors = 0;
    } catch (error) {
      if (stopped || token !== generation) return;
      reset();
      if (++errors >= 5) {
        console.warn("[scanner] tracking stopped after repeated errors", error);
        stop();
        failed();
      }
    } finally {
      busy = false;
    }
  }

  document.addEventListener("visibilitychange", visibility);
  schedule();
  return stop;
}
