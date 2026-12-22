import { createRecognizer, detect, recognizerDelegate } from "./recognizer";
import { createHolistic, detectHolistic } from "./holistic";
import { packWords, type ScanRequest } from "./scan-protocol";

let hands: Awaited<ReturnType<typeof createRecognizer>> | undefined;
let holistic: Awaited<ReturnType<typeof createHolistic>> | undefined;
let count = 2;

self.onmessage = async ({ data }: MessageEvent<ScanRequest>) => {
  try {
    if (data.type === "start") {
      if (data.mode === "words") holistic = await createHolistic(data.delegates);
      else hands = await createRecognizer(data.delegates);
      self.postMessage({ delegate: holistic?.delegate ?? recognizerDelegate() });
    } else if (holistic) {
      const result = packWords(detectHolistic(holistic.landmarker, data.image, data.time), data.options);
      self.postMessage(result, { transfer: result.frame ? [result.frame.buffer] : [] });
    } else if (hands) {
      if (count !== data.count) {
        await hands.setOptions({ numHands: data.count });
        count = data.count;
      }
      self.postMessage(detect(hands, data.image, data.time));
    } else {
      throw new Error("Vision model is not ready");
    }
  } catch (error) {
    self.postMessage({ error: String(error) });
  } finally {
    if (data.type === "scan") data.image.close();
  }
};

// Bundled workers can finish loading their imports after the first message.
self.postMessage({ ready: true });
