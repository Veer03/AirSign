"use client";

import { SiteHeader } from "./SiteHeader";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, SwitchCamera } from "lucide-react";
import type { GestureEvent, GestureId, Settings } from "@/lib/contracts";
import { DEFAULT_SETTINGS } from "@/lib/contracts";
import { makeGestureEvent, phraseForGesture, phraseForKey, STARTER_PHRASES } from "@/lib/starter-phrases";
import { loadCustomGestures, loadSettings, saveCustomGestures, saveSettings, type StoredCustomGesture } from "@/lib/storage";
import { prepareCustomCapture } from "@/engine/custom-gesture-store";
import { useSpeak } from "@/voice/useSpeak";
import { CameraPanel } from "@/components/CameraPanel";
import { CustomGesturePanel } from "@/components/CustomGesturePanel";
import { PixelPanel } from "@/components/PixelPanel";
import { SentenceStrip } from "@/components/SentenceStrip";
import { SettingsBar } from "@/components/SettingsBar";
import { ReplyCaptions } from "@/components/ReplyCaptions";
import { RepeatWaitPanel } from "@/components/RepeatWaitPanel";
import { ASLAlphabetPractice } from "@/components/ASLAlphabetPractice";
import { ASLNumberPractice } from "@/components/ASLNumberPractice";
import { isPracticeNumber, PracticeDrill, randomPracticeTarget } from "@/components/PracticeDrill";
import type { Landmark } from "@/engine/landmarks";
import type { CameraFacing } from "@/engine/camera";
import { useIsMobile } from "@/lib/useIsMobile";

export default function WorkspacePage() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [facing, setFacing] = useState<CameraFacing>("user");
  const isMobile = useIsMobile();
  const [alphabetMode, setAlphabetMode] = useState(false);
  const [numberMode, setNumberMode] = useState(false);
  const [wordsMode, setWordsMode] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [showPrivateGestureToggle, setShowPrivateGestureToggle] = useState(false);
  const [privateGesturesEnabled, setPrivateGesturesEnabled] = useState(false);
  const [customGestures, setCustomGestures] = useState<StoredCustomGesture[]>([]);
  const [storageState, setStorageState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [saveFailed, setSaveFailed] = useState(false);
  const persistedGestures = useRef<StoredCustomGesture[]>([]);
  const [customDraftPhrase, setCustomDraftPhrase] = useState("");
  const [customCaptureRequestId, setCustomCaptureRequestId] = useState(0);
  const [customCaptureState, setCustomCaptureState] = useState<"idle" | "countdown" | "capturing" | "saved" | "error">("idle");
  const [customCaptureStatus, setCustomCaptureStatus] = useState("");
  const [sideTab, setSideTab] = useState<"interpret" | "practice" | "custom">("interpret");
  useEffect(() => {
    const mode = new URLSearchParams(window.location.search).get("mode");
    if (mode === "custom") setSideTab("custom");
    if (mode === "alphabet" || mode === "numbers") setSideTab("practice");
  }, []);
  // Charts start closed and close again whenever the Practice tab is opened.
  const [alphabetPracticeOpen, setAlphabetPracticeOpen] = useState(false);
  const [numberPracticeOpen, setNumberPracticeOpen] = useState(false);
  const [practiceTarget, setPracticeTarget] = useState<string | null>(null);
  const [practiceCorrect, setPracticeCorrect] = useState(false);
  const practiceTargetRef = useRef<string | null>(null);
  const [chips, setChips] = useState<GestureEvent[]>([]);
  const [last, setLast] = useState<GestureEvent | null>(null);
  const [voiceConfigured, setVoiceConfigured] = useState<boolean | null>(null);

  const settingsRef = useRef(settings);

  useEffect(() => {
    practiceTargetRef.current = practiceTarget;
  }, [practiceTarget]);

  /** Highlight a practice key and switch the camera to the matching recognizer. */
  const startPractice = useCallback((target: string) => {
    setPracticeTarget(target);
    setPracticeCorrect(false);
    const number = isPracticeNumber(target);
    setNumberMode(number);
    setAlphabetMode(!number);
    setWordsMode(false);
    setCustomMode(false);
    setCameraOn(true);
  }, []);

  const switchSideTab = useCallback((tab: "interpret" | "practice" | "custom") => {
    setSideTab(tab);
    if (tab === "practice") {
      setAlphabetPracticeOpen(false);
      setNumberPracticeOpen(false);
      setCustomMode(false);
    } else if (tab === "custom") {
      setAlphabetMode(false);
      setNumberMode(false);
      setWordsMode(false);
      setCustomMode(true);
      setPracticeTarget(null);
      setPracticeCorrect(false);
    } else {
      setPracticeTarget(null);
      setPracticeCorrect(false);
      setCustomMode(false);
    }
  }, []);

  const { speak, prewarm, state: speakState, error: speakError, clearError } = useSpeak();

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    let cancelled = false;
    void loadCustomGestures().then((stored) => {
      if (cancelled) return;
      if (!stored) {
        setStorageState("unavailable");
        return;
      }
      persistedGestures.current = stored;
      setCustomGestures(stored);
      setStorageState("ready");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (storageState !== "ready" || persistedGestures.current === customGestures) return;
    let cancelled = false;
    void saveCustomGestures(customGestures).then((saved) => {
      if (cancelled) return;
      if (saved) persistedGestures.current = customGestures;
      setSaveFailed(!saved);
    });
    return () => { cancelled = true; };
  }, [customGestures, storageState]);

  useEffect(() => {
    let cancelled = false;
    void loadSettings().then((stored) => {
      if (cancelled) return;
      setSettings(stored);
      settingsRef.current = stored;
      setSettingsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!settingsLoaded) return;
    void saveSettings(settings);
  }, [settings, settingsLoaded]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/speak", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { configured?: boolean }) => {
        if (!cancelled) setVoiceConfigured(Boolean(data.configured));
      })
      .catch(() => {
        if (!cancelled) setVoiceConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Warm the starter phrase audio so the first lock is effectively instant.
  useEffect(() => {
    if (!voiceConfigured) return;
    void prewarm(
      STARTER_PHRASES.map((phrase) => phrase.text).filter((text) => text.trim().length > 0),
      settings.voice,
    );
  }, [voiceConfigured, settings.voice, prewarm]);

  const startCustomCapture = useCallback(() => {
    if (!cameraOn) {
      setCustomCaptureState("error");
      setCustomCaptureStatus("Turn the camera on before capturing.");
      return;
    }
    if (!customDraftPhrase.trim()) {
      setCustomCaptureState("error");
      setCustomCaptureStatus("Enter a phrase for this gesture first.");
      return;
    }
    setAlphabetMode(false);
    setNumberMode(false);
    setWordsMode(false);
    setCustomMode(true);
    setCustomCaptureRequestId((value) => value + 1);
  }, [cameraOn, customDraftPhrase]);

  const handleCustomCaptureStatus = useCallback(
    (status: { state: "idle" | "countdown" | "capturing" | "saved" | "error"; message: string }) => {
      setCustomCaptureState(status.state);
      setCustomCaptureStatus(status.message);
    },
    [],
  );

  const handleCustomCaptured = useCallback(
    (frames: Landmark[][][], times?: number[]) => {
      if (!frames || frames.length === 0) {
        setCustomCaptureState("error");
        setCustomCaptureStatus("Could not capture that gesture. Keep 1 or 2 hands visible and try again.");
        return;
      }

      // A held pose is saved as one averaged frame; a motion keeps only the
      // movement itself, evenly re-timed (see prepareCustomCapture).
      const prepared = prepareCustomCapture(frames, times);
      if (!prepared) {
        setCustomCaptureState("error");
        setCustomCaptureStatus("Tracking was incomplete. Keep your hands visible throughout the recording and try again.");
        return;
      }
      const { hands, frames: framesToStore, durationMs, palmScale } = prepared;

      const label = customDraftPhrase.trim();
      const gesture: StoredCustomGesture = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        hands,
        frames: framesToStore,
        durationMs,
        palmScale,
        createdAt: Date.now(),
      };
      setCustomGestures((prev) => [...prev, gesture]);
      setCustomDraftPhrase("");
      setCustomCaptureState("saved");
      setCustomCaptureStatus(
        `Recorded “${label}” (${hands === 2 ? "2 hands" : "1 hand"}, ${framesToStore.length > 1 ? "motion" : "pose"}). Repeat it in Custom mode to say it.`,
      );
    },
    [customDraftPhrase],
  );

  const removeCustomGesture = useCallback((id: string) => {
    setCustomGestures((prev) => prev.filter((gesture) => gesture.id !== id));
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleLock = useCallback(
    (event: GestureEvent) => {
      // Practice: a camera lock on the highlighted letter/number counts as correct.
      if (event.source === "camera" && practiceTargetRef.current === event.label) {
        setPracticeCorrect(true);
      }
      setChips((prev) => [...prev, event]);
      setLast(event);
      if (settingsRef.current.autoSpeak) {
        void speak(event.phrase, settingsRef.current.voice);
      }
    },
    [speak],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Private switch reveal: Ctrl+Alt+Shift+F. This is intentionally a
      // discreet UI shortcut, not an authentication boundary.
      if (
        !event.repeat &&
        event.ctrlKey &&
        event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        setShowPrivateGestureToggle((visible) => !visible);
        return;
      }
      if (event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      const alphabetKey =
        alphabetMode && /^[a-z]$/i.test(event.key)
          ? phraseForGesture(`ASL_${event.key.toUpperCase()}` as GestureId)
          : undefined;
      const phrase = alphabetKey ?? phraseForKey(event.key);
      if (!phrase) return;
      if (phrase.gesture === "Middle_Finger" && !privateGesturesEnabled) return;
      event.preventDefault();
      handleLock(makeGestureEvent(phrase, 1, "keyboard"));
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [alphabetMode, handleLock, privateGesturesEnabled]);

  const speakSentence = useCallback(() => {
    const sentence = chips.map((chip) => chip.phrase).join(". ");
    if (sentence) void speak(sentence, settingsRef.current.voice);
  }, [chips, speak]);

  return (
    <div
      data-reduced={settings.reducedMotion ? "true" : "false"}
      data-camera-active={cameraOn ? "true" : "false"}
      className="studio relative min-h-screen"
    >
      <SiteHeader current={customMode ? "Custom signs" : "Practice"} />
      <main className="studio-main mx-auto grid gap-5 py-6 lg:grid-cols-12">
        <div className="studio-title flex flex-wrap items-center justify-between gap-4 lg:col-span-12">
          <h1>{customMode ? "Custom signs" : alphabetMode ? "Alphabet practice" : numberMode ? "Number practice" : wordsMode ? "ASL word practice" : "Gesture studio"}</h1>
          <div className="flex items-center gap-2 sm:gap-3">
            {isMobile ? (
              <button
                type="button"
                onClick={() => setFacing((value) => (value === "user" ? "environment" : "user"))}
                aria-label={facing === "user" ? "Switch to rear camera" : "Switch to front camera"}
                className="inline-flex items-center gap-1.5 border border-white/40 px-3 py-2 text-xs uppercase tracking-[0.12em] text-white/80 transition hover:border-white hover:text-white"
              >
                <SwitchCamera className="h-3.5 w-3.5" />
                {facing === "user" ? "Rear" : "Front"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setCameraOn((value) => !value)}
              className="inline-flex items-center gap-2 whitespace-nowrap bg-accent px-3 py-2 sm:px-4 text-xs font-medium uppercase tracking-[0.12em] text-black transition hover:bg-accent-soft"
            >
              {cameraOn ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
              {cameraOn ? "Stop camera" : "Start camera"}
            </button>
          </div>
        </div>
        <section className="min-w-0 space-y-5 lg:col-span-8">
              <p className="text-base text-white/70">
                {customMode
                  ? "Custom mode: record a 1- or 2-hand pose/motion, set what it should say, and hold that gesture to trigger it."
                  : alphabetMode
                    ? "Hold a static ASL letter pose or the Wow pose until the ring fills. The result is added and spoken if speak-on-lock is on."
                    : numberMode
                      ? "Hold a static ASL number handshape until the ring fills. The result is added and spoken if speak-on-lock is on."
                      : wordsMode
                        ? "Sign one ASL word at a time. A 250-sign model guesses from the movement and adds a word when it is confident."
                        : "Hold a starter pose — one hand, or a matching pair — until the ring fills. Speak-on-lock is "}
                {!alphabetMode && !numberMode && !wordsMode && !customMode ? (
                  <span className={settings.autoSpeak ? "text-accent" : "text-white/80"}>
                    {settings.autoSpeak ? "on" : "off"}
                  </span>
                ) : null}
                {alphabetMode || numberMode || wordsMode || customMode
                  ? " The video never leaves this device."
                  : ". The video never leaves this device."}
              </p>

          <CameraPanel
            enabled={cameraOn}
            allowProfanity={privateGesturesEnabled}
            dwellMs={settings.dwellMs}
            repeatMs={settings.repeatMs}
            twoHands={settings.twoHands}
            alphabetMode={alphabetMode}
            onWordsModeChange={setWordsMode}
            practiceLetter={practiceTarget && !isPracticeNumber(practiceTarget) ? practiceTarget : null}
            practiceNumber={practiceTarget && isPracticeNumber(practiceTarget) ? practiceTarget : null}
            onAlphabetModeChange={setAlphabetMode}
            facing={facing}
            numberMode={numberMode}
            onNumberModeChange={setNumberMode}
            customMode={customMode}
            customConfidence={settings.customConfidence}
            onCustomModeChange={setCustomMode}
            customGestures={customGestures}
            captureRequestId={customCaptureRequestId}
            onCustomCaptured={handleCustomCaptured}
            onCustomCaptureStatus={handleCustomCaptureStatus}
            onEnable={() => setCameraOn(true)}
            onDisable={() => setCameraOn(false)}
            onLock={handleLock}
          />

          <RepeatWaitPanel
            value={settings.repeatMs}
            onChange={(repeatMs) => updateSettings({ repeatMs })}
          />

          <PixelPanel className="p-4">
            <SettingsBar
              settings={settings}
              onChange={updateSettings}
              voiceConfigured={voiceConfigured}
              showPrivateGestureToggle={showPrivateGestureToggle}
              privateGesturesEnabled={privateGesturesEnabled}
              onPrivateGesturesChange={setPrivateGesturesEnabled}
            />
          </PixelPanel>

          {voiceConfigured === false ? (
            <div className="border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              Voice is not configured. Add{" "}
              <code className="bg-black/40 px-1 py-0.5 font-mono">ELEVENLABS_API_KEY</code> to{" "}
              <code className="bg-black/40 px-1 py-0.5 font-mono">.env.local</code> and restart
              the dev server. Gestures, the live candidate, and the sentence strip work right
              now.
            </div>
          ) : null}

          {speakError ? (
            <div className="flex items-start justify-between gap-4 border border-red-500/40 bg-red-500/10 px-4 py-3">
              <p className="text-xs leading-relaxed text-red-200">{speakError}</p>
              <button
                type="button"
                onClick={clearError}
                className="label shrink-0 !text-red-300 transition hover:!text-white"
              >
                dismiss
              </button>
            </div>
          ) : null}
        </section>

        <aside className="min-w-0 space-y-5 lg:col-span-4">
          <div className="grid grid-cols-3 border border-white/25" role="tablist" aria-label="Side panel">
            {(["interpret", "practice", "custom"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={sideTab === tab}
                onClick={() => switchSideTab(tab)}
                className={
                  sideTab === tab
                    ? "bg-accent px-3 py-2.5 text-xs font-medium uppercase tracking-[0.12em] text-black"
                    : "px-3 py-2.5 text-xs uppercase tracking-[0.12em] text-white/65 transition hover:bg-white/10 hover:text-white"
                }
              >
                {tab === "interpret" ? "Interpret" : tab === "practice" ? "Practice" : "Custom"}
              </button>
            ))}
          </div>

          {sideTab === "practice" ? (
            <>
              <ASLAlphabetPractice open={alphabetPracticeOpen} onOpenChange={setAlphabetPracticeOpen} />
              <ASLNumberPractice open={numberPracticeOpen} onOpenChange={setNumberPracticeOpen} />
              <PracticeDrill
                target={practiceTarget}
                correct={practiceCorrect}
                onPractice={() => startPractice(randomPracticeTarget(practiceTarget))}
                onPick={startPractice}
              />
            </>
          ) : sideTab === "custom" ? (
            <>
              <CustomGesturePanel
                gestures={customGestures}
                captureState={customCaptureState}
                captureStatus={customCaptureStatus}
                draftPhrase={customDraftPhrase}
                confidence={settings.customConfidence}
                cameraEnabled={cameraOn && storageState !== "loading"}
                onDraftPhraseChange={setCustomDraftPhrase}
                onConfidenceChange={(customConfidence) => updateSettings({ customConfidence })}
                onStartCapture={startCustomCapture}
                onRemove={removeCustomGesture}
              />
              <PixelPanel className="p-4">
                <p className="label label-title">How it works</p>
                <p className="mt-2 text-sm leading-relaxed text-white/65">
                  {storageState === "unavailable" || saveFailed ? (
                    <span role="alert" className="block text-amber-300">
                      Device storage is unavailable. Changes will be lost when you reload.
                    </span>
                  ) : "Custom gestures are stored on this device. "}
                  Recognition runs only while the camera is in <span className="text-white">Custom</span> mode.
                </p>
              </PixelPanel>
            </>
          ) : (
            <>
              <PixelPanel className="p-5">
                <div className="flex items-center justify-between">
                  <span className="label label-title">last locked phrase</span>
                  <span className="label uppercase">
                    {last
                      ? `${last.source} · ${
                          last.hands === 2
                            ? "2h"
                            : last.side === "left"
                              ? "left"
                              : last.side === "right"
                                ? "right"
                                : "1h"
                        }`
                      : "—"}
                  </span>
                </div>

                <p
                  className="mt-4 min-h-[2.5rem] text-white"
                  style={{
                    fontFamily: "var(--font-atkinson)",
                    fontSize: `${1.65 * settings.textScale}rem`,
                    lineHeight: 1.15,
                  }}
                >
                  {last ? last.phrase : <span className="text-white/30">Waiting for a gesture</span>}
                </p>

                <div className="mt-4 flex items-center justify-between border-t border-white/15 pt-3">
                  <span className="label">
                    {last ? `${Math.round(last.confidence * 100)}% confidence` : "keys 1–9 work now"}
                  </span>
                  <span className="label flex items-center gap-1.5">
                    <span
                      className={
                        settings.autoSpeak && last
                          ? "h-1.5 w-1.5 rounded-full bg-accent"
                          : "h-1.5 w-1.5 rounded-full bg-white/25"
                      }
                    />
                    {settings.autoSpeak && last ? "spoken on lock" : "manual speak"}
                  </span>
                </div>
              </PixelPanel>

              <SentenceStrip
                chips={chips}
                onRemove={(id) => setChips((prev) => prev.filter((chip) => chip.id !== id))}
                onClear={() => {
                  setChips([]);
                  setLast(null);
                }}
                onSpeak={speakSentence}
                speaking={speakState}
                autoSpeak={settings.autoSpeak}
              />

              <ReplyCaptions />
            </>
          )}
        </aside>
      </main>

      <footer className="mx-auto max-w-[1500px] px-4 pb-8">
        <p className="label text-center !text-[9px]">
          not a full interpreter · ASL words mode guesses from a limited vocabulary · custom gestures run in Custom mode only
        </p>
      </footer>
    </div>
  );
}
