import { afterEach, describe, expect, it, vi } from "vitest";
import { FramePacer, runFrameLoop } from "../engine/frame-loop";
import { appendWordFrame, frameTo543 } from "../engine/holistic-frame";
import { packWords } from "../engine/scan-protocol";
import { startCamera } from "../engine/camera";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function rig() {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", doc);
  let next: (() => Promise<void>) | undefined;
  const video = {
    readyState: 4, videoWidth: 640, currentTime: 1,
    requestVideoFrameCallback(fn: () => Promise<void>) { next = fn; return 1; },
    cancelVideoFrameCallback() { next = undefined; },
  };
  function show(hidden: boolean) {
    doc.hidden = hidden;
    doc.dispatchEvent(new Event("visibilitychange"));
  }
  const render = vi.fn(() => true);
  const reset = vi.fn();
  const failed = vi.fn();
  const scan = vi.fn(async (_now: number) => 42);
  const start = () => runFrameLoop({
    video: video as unknown as HTMLVideoElement, background: () => true, scan, render, reset, failed,
  });
  return { video, next: () => next?.(), show, scan, render, reset, failed, start };
}

describe("camera frame scheduling", () => {
  it("drops frames under load and ignores results completed after shutdown", async () => {
    const r = rig();
    let resolve!: (n: number) => void;
    r.scan.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const stop = r.start();
    const pending = r.next();
    await r.next();
    await r.next();
    expect(r.scan).toHaveBeenCalledTimes(1);
    stop();
    resolve(1);
    await pending;
    expect(r.render).not.toHaveBeenCalled();
  });

  it("invalidates pending detections even across a quick hide and resume", async () => {
    const r = rig();
    const stop = r.start();
    const pending = r.next();
    r.show(true);
    expect(r.next()).toBeUndefined();
    r.show(false);
    await pending;
    expect(r.render).not.toHaveBeenCalled();
    await r.next();
    expect(r.render).toHaveBeenCalledOnce();
    stop();
  });

  it("skips duplicate camera frames on the animation-frame fallback", async () => {
    const r = rig();
    vi.stubGlobal("requestAnimationFrame", r.video.requestVideoFrameCallback);
    vi.stubGlobal("cancelAnimationFrame", r.video.cancelVideoFrameCallback);
    Reflect.deleteProperty(r.video, "requestVideoFrameCallback");
    const stop = r.start();
    await r.next();
    await r.next();
    r.video.currentTime += 0.03;
    await r.next();
    expect(r.scan).toHaveBeenCalledTimes(2);
    stop();
  });

  it("tolerates a bad frame and surfaces repeated failures", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = rig();
    r.scan.mockRejectedValue(new Error("tracker"));
    const stop = r.start();
    await r.next();
    expect(r.failed).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) await r.next();
    expect(r.failed).toHaveBeenCalledOnce();
    expect(r.next()).toBeUndefined();
    stop();
  });

  it("backs off while idle, recovers on detection and reserves UI time on slow machines", () => {
    const p = new FramePacer();
    p.finish(100, 8, true, true);
    p.finish(800, 8, false, true);
    expect(p.due(833)).toBe(false);
    expect(p.due(866)).toBe(true);
    p.finish(866, 8, true, true);
    expect(p.due(890)).toBe(true);
    for (let i = 1; i <= 20; i++) p.finish(i * 1000, 45, true, false);
    expect(p.due(20046)).toBe(false);
    expect(p.due(20075)).toBe(true);
  });
});

describe("word scanner", () => {
  it("preserves model coordinates while transferring a packed frame", () => {
    const points = Array.from({ length: 21 }, () => ({ x: 0.1, y: 0.2, z: 0 }));
    const raw = { leftHandLandmarks: [points] };
    expect(packWords(raw, { mirror: true }).frame).toEqual(frameTo543(raw, { mirror: true }));
    expect(packWords({}).frame).toBeNull();
  });

  it("retains six usable samples at 3 fps without keeping old signs indefinitely", () => {
    const win: { t: number; frame: Float32Array }[] = [];
    const frame = frameTo543({});
    for (let i = 0; i < 15; i++) appendWordFrame(win, i * 333, frame, 6);
    expect(win).toHaveLength(6);
    appendWordFrame(win, 8000, frame, 6);
    expect(win).toHaveLength(1);
    for (let i = 1; i <= 80; i++) appendWordFrame(win, 8000 + i * 30, frame, 6);
    expect(win).toHaveLength(51);
  });
});

describe("camera compatibility", () => {
  it("relaxes unsupported constraints without enabling the microphone", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockRejectedValueOnce({ name: "OverconstrainedError" })
      .mockResolvedValue({ getTracks: () => [{ stop }] });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    const video = { videoWidth: 640, play: vi.fn() } as unknown as HTMLVideoElement;
    const camera = await startCamera(video, undefined, undefined, "environment");
    expect(getUserMedia.mock.calls[1][0]).toMatchObject({ audio: false, video: { facingMode: { ideal: "environment" } } });
    expect(getUserMedia.mock.calls[1][0].video.width.max).toBeUndefined();
    camera.stop();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("never retries denied permission", async () => {
    const getUserMedia = vi.fn().mockRejectedValue({ name: "NotAllowedError" });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    await expect(startCamera({} as HTMLVideoElement)).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(getUserMedia).toHaveBeenCalledOnce();
  });
});
