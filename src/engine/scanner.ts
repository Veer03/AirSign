import { preferredDelegates, type Delegate } from "./delegate";
import { detectHolistic, getHolistic } from "./holistic";
import type { FrameOptions } from "./holistic-frame";
import { detect, getRecognizer, recognizerDelegate } from "./recognizer";
import { packWords, type ScanRequest, type Scans } from "./scan-protocol";

/** Each camera session owns one worker. The frame loop permits only one request at a time. */
export class Scanner<Mode extends keyof Scans> {
  private worker?: Worker;
  private reject?: (error: Error) => void;
  private closed = false;
  private count?: number;
  delegate: Delegate | null = null;

  constructor(private mode: Mode) {}

  get background() { return Boolean(this.worker); }

  private request<T>(data: ScanRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const worker = this.worker!;
      const timeout = window.setTimeout(() => fail(new Error("Scanner timed out")), data.type === "start" ? 12000 : 3000);
      const clear = () => {
        clearTimeout(timeout);
        this.reject = undefined;
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
      };
      const fail = (error: Error) => { clear(); reject(error); };
      this.reject = fail;
      worker.onmessage = event => {
        if (event.data.ready && data.type === "start") {
          worker.postMessage(data);
          return;
        }
        clear();
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data);
      };
      worker.onerror = event => { event.preventDefault(); fail(new Error(event.message)); };
      worker.onmessageerror = () => fail(new Error("Could not transfer scan"));
      try {
        if (data.type === "scan") worker.postMessage(data, [data.image]);
      } catch (error) {
        if (data.type === "scan") data.image.close();
        fail(error as Error);
      }
    });
  }

  static supported() {
    return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" &&
      typeof createImageBitmap === "function";
  }

  async start() {
    if (Scanner.supported()) {
      try {
        this.worker = new Worker(new URL("./vision.worker.ts", import.meta.url));
        const ready = await this.request<{ delegate: Delegate }>({
          type: "start", mode: this.mode, delegates: preferredDelegates(),
        });
        this.delegate = ready.delegate;
        return;
      } catch (error) {
        if (this.closed) throw error;
        this.dropWorker(error);
      }
    }
    await this.startLocal();
  }

  private async startLocal() {
    if (this.mode === "words") this.delegate = (await getHolistic()).delegate;
    else {
      await getRecognizer();
      this.delegate = recognizerDelegate();
    }
  }

  private dropWorker(error: unknown) {
    console.warn("[scanner] background vision unavailable, switching to local tracking", error);
    this.worker?.terminate();
    this.worker = undefined;
  }

  async scan(video: HTMLVideoElement, time: number, count: 1 | 2 = 2, options?: FrameOptions): Promise<Scans[Mode]> {
    if (this.worker) {
      try {
        // Bound transfer cost if the device only offers a high resolution stream.
        const scale = 640 / Math.max(video.videoWidth, video.videoHeight);
        const image = scale < 1 ? await createImageBitmap(video, {
          resizeWidth: Math.round(video.videoWidth * scale),
          resizeHeight: Math.round(video.videoHeight * scale),
          resizeQuality: "low",
        }) : await createImageBitmap(video);
        if (this.closed) {
          image.close();
          throw new Error("Camera stopped");
        }
        return await this.request<Scans[Mode]>({ type: "scan", image, time, count, options });
      } catch (error) {
        if (this.closed) throw error;
        this.dropWorker(error);
        await this.startLocal();
        // Never re-use the timestamp of the frame that failed during the switch.
        throw error;
      }
    }
    if (this.mode === "words") {
      const { landmarker } = await getHolistic();
      return packWords(detectHolistic(landmarker, video, time), options) as Scans[Mode];
    }
    const recognizer = await getRecognizer();
    if (count !== this.count) {
      this.count = count;
      await recognizer.setOptions({ numHands: count });
    }
    return detect(recognizer, video, time) as Scans[Mode];
  }

  close() {
    this.closed = true;
    this.reject?.(new Error("Camera stopped"));
    this.worker?.terminate();
    this.worker = undefined;
  }
}
