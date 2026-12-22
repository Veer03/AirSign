"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Turn } from "@/lib/conversation";

type Result = { isFinal: boolean; 0: { transcript: string } };
type Listener = {
  start(): void;
  abort(): void;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: { resultIndex: number; results: ArrayLike<Result> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};

function recognition() {
  const api = window as Window & {
    SpeechRecognition?: new () => Listener;
    webkitSpeechRecognition?: new () => Listener;
  };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition;
}

export function useConversationAudio(record: (turn: Turn) => void) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [caption, setCaption] = useState("");
  const [micError, setMicError] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const mic = useRef<Listener | null>(null);
  const generation = useRef(0);
  const queued = useRef(0);

  const disconnect = useCallback(() => {
    const current = mic.current;
    mic.current = null;
    current?.abort();
  }, []);

  useEffect(() => {
    if (!listening || speaking) return;
    const supported = recognition();
    if (!supported) {
      setListening(false);
      setMicError("Live captions are unavailable here. Type a reply or try Chrome or Edge.");
      return;
    }
    const Ctor = supported;
    let timer: number;
    let retries = 0;
    function connect() {
      try {
        const listener = new Ctor();
        mic.current = listener;
        listener.continuous = true;
        listener.interimResults = true;
        listener.lang = "en-US";
        listener.onresult = ({ results, resultIndex }) => {
          if (mic.current !== listener) return;
          retries = 0;
          const current: string[] = [];
          for (let i = resultIndex; i < results.length; i++) {
            const text = results[i][0].transcript.trim();
            if (!text) continue;
            current.push(text);
            if (results[i].isFinal) record({ source: "Reply", text });
          }
          if (current.length) setCaption(current.join(" "));
        };
        listener.onerror = ({ error }) => {
          if (mic.current !== listener || error === "no-speech") return;
          setMicError(error === "not-allowed" ? "Microphone blocked. Allow access or type a reply." :
            "Captions interrupted. Check your microphone and connection, or type a reply.");
          disconnect();
          setListening(false);
        };
        listener.onend = () => {
          if (mic.current !== listener) return;
          mic.current = null;
          if (++retries > 3) {
            setListening(false);
            setMicError("Listening paused after silence. Tap Listen to resume.");
          } else timer = window.setTimeout(connect, 300);
        };
        listener.start();
      } catch {
        mic.current = null;
        setListening(false);
        setMicError("Could not start captions. Type a reply instead.");
      }
    }
    connect();
    return () => { window.clearTimeout(timer); disconnect(); };
  }, [listening, speaking, disconnect, record]);

  const stopVoice = useCallback(() => {
    generation.current++;
    setVoiceError("");
    if (queued.current) window.speechSynthesis?.cancel();
    queued.current = 0;
    setSpeaking(false);
  }, []);

  useEffect(() => () => {
    generation.current++;
    if (queued.current) window.speechSynthesis?.cancel();
  }, []);

  const speak = useCallback((text: string, replay = false) => {
    if (!text.trim()) return;
    if (!replay) record({ source: "Sign", text });
    setVoiceError("");
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setVoiceError("Voice unavailable. Show the message on screen.");
      return;
    }
    // Stop recognition before playback so our own voice isn't captioned as a reply.
    disconnect();
    const id = generation.current;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    queued.current++;
    setSpeaking(true);
    const finish = (failed: boolean) => {
      if (id !== generation.current) return;
      if (failed) setVoiceError("Playback failed. Check sound and try replaying the message.");
      if (--queued.current === 0) setSpeaking(false);
    };
    utterance.onend = () => finish(false);
    utterance.onerror = () => finish(true);
    try { window.speechSynthesis.speak(utterance); } catch { finish(true); }
  }, [disconnect, record]);

  function listen(value: boolean) {
    setMicError("");
    if (!value) disconnect();
    setListening(value);
  }
  return { listening, speaking, caption, setCaption, listen, speak, stopVoice, micError, voiceError };
}
