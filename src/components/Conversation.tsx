"use client";

import { SiteHeader } from "./SiteHeader";
import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight, Camera, CameraOff, Check, CircleHelp, Hand, History, Keyboard,
  List, Maximize2, Mic, MicOff, Pause, Play, RotateCcw, Send, ShieldCheck, SlidersHorizontal,
  Square, SwitchCamera, Trash2, Undo2, Volume2, X, Zap,
} from "lucide-react";
import { useAslWords } from "@/engine/useAslWords";
import type { CameraFacing } from "@/engine/camera";
import { addWord, decideSign, signText, type Turn } from "@/lib/conversation";
import { useConversationAudio } from "@/voice/useConversationAudio";
import "./conversation.css";

const phrases = ["Hello!", "Thank you", "Please repeat that", "Yes", "No", "I need help"];
type Panel = "History" | "How it works" | "Settings" | "Supported signs" | "End conversation" | "Live captions";

export default function Conversation() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [camera, setCamera] = useState(false);
  const [paused, setPaused] = useState(false);
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [auto, setAuto] = useState(false);
  const [large, setLarge] = useState(false);
  const [draft, setDraft] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [typed, setTyped] = useState(false);
  const [reply, setReply] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [words, setWords] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [labelsError, setLabelsError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [ended, setEnded] = useState(false);
  const record = useCallback((turn: Turn) => {
    setTurns(prev => [...prev.slice(-99), turn]);
    setEnded(false);
  }, []);
  const audio = useConversationAudio(record);
  const lastSign = [...turns].reverse().find(turn => turn.source === "Sign")?.text;
  const active = camera || audio.listening || audio.speaking || paused;
  const { runtime } = useAslWords({
    videoRef, canvasRef, enabled: camera && !paused && panel !== "Live captions", facing,
    requireRelease: true,
    onWord: guess => {
      if (paused || !camera || editing || typed || panel) return;
      const result = decideSign(guess.gloss, guess.probability, auto, draft);
      setSuggestion(result.action === "suggest" ? result.text : "");
      if (result.action === "speak") audio.speak(result.text);
      if (result.action === "append") setDraft(value => addWord(value, result.text));
    },
  });
  const failed = runtime.state === "denied" || runtime.state === "error";
  const ready = camera && !paused && runtime.state === "ready";

  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);

  useEffect(() => {
    if (panel !== "Supported signs" || words.length) return;
    let cancelled = false;
    setLabelsError(false);
    fetch("/models/asl_signs_labels.json").then(res => {
      if (!res.ok) throw new Error();
      return res.json();
    }).then(data => {
      if (!cancelled) setWords(Object.keys(data).map(signText).sort((a,b) => a.localeCompare(b)));
    }).catch(() => { if (!cancelled) setLabelsError(true); });
    return () => { cancelled = true; };
  }, [panel, retry, words.length]);

  const resumeMic = useRef(false);
  function pause() {
    if (paused) {
      audio.listen(resumeMic.current);
      setPaused(false);
    } else {
      resumeMic.current = audio.listening;
      audio.listen(false);
      audio.stopVoice();
      setPaused(true);
    }
  }

  function end() {
    setCamera(false);
    setPaused(false);
    setAuto(false);
    setDraft("");
    setSuggestion("");
    setReply("");
    setTyped(false);
    setTurns([]);
    audio.setCaption("");
    audio.listen(false);
    audio.stopVoice();
    setPanel(null);
    setEnded(true);
  }

  function send(text: string) {
    if (!text.trim()) return;
    audio.speak(text.trim());
    setDraft("");
    setSuggestion("");
  }

  const cameraLabel = paused ? "Paused" : !camera ? "Camera off" : failed ? "Camera unavailable" :
    ready ? runtime.handsVisible ? "Tracking hands" : "Camera live" : "Starting camera";
  const caption = audio.caption;
  return (
    <>
      <SiteHeader current="Conversation">
        <button aria-label="How it works" title="How it works" onClick={() => setPanel("How it works")}><CircleHelp /></button>
        <button aria-label="Settings" title="Settings" onClick={() => setPanel("Settings")}><SlidersHorizontal /></button>
      </SiteHeader>
      <div className="talk" data-large={large}>
      <main className="talk-width">
        <div className="talk-title">
          <div>
            <h1>Live conversation</h1>
            <p>Sign one word at a time and read spoken replies as captions.</p>
          </div>
          <div className="talk-row">
            <button className="outline-btn" onClick={() => setPanel("History")}><History /> History {turns.length || ""}</button>
            {(active || turns.length > 0 || draft || reply) && <button className="outline-btn end-btn" onClick={() => setPanel("End conversation")}><Square /> End</button>}
          </div>
        </div>
        {ended && !active && <p role="status">Conversation ended. Messages cleared.</p>}
        <div className="talk-grid">
          <section className="talk-card camera-card" aria-label="Sign camera">
            <div className="talk-stage" data-selfie={facing === "user"}>
              <video ref={videoRef} muted playsInline autoPlay aria-hidden={!ready} aria-label="Camera preview" />
              <canvas ref={canvasRef} aria-hidden="true" hidden={!ready} />
              {(!camera || paused) && <Image src="/conversation-orange.png" alt="" fill priority sizes="(max-width: 850px) 100vw, 680px" />}
              <div className="stage-top">
                <span className="cam-state" data-ready={ready} role="status"><i />{cameraLabel}</span>
                <button disabled={paused} aria-label={facing === "user" ? "Switch to rear camera" : "Switch to front camera"} title="Flip camera"
                  onClick={() => { setSuggestion(""); setFacing(facing === "user" ? "environment" : "user"); }}>
                  <SwitchCamera />
                </button>
              </div>
              {camera && !paused && !ready && <div className="stage-note" role="status">
                <p>{failed ? runtime.message.split("Keyboard keys")[0].replace(/, or use keyboard.*$/, ".") : runtime.message}</p>
                {failed && <button className="primary" onClick={() => { setCamera(false); setSuggestion(""); }}>Back to start</button>}
              </div>}
              {ready && <span className="watching">{editing || typed ? "Editing · recognition paused" :
                runtime.message.startsWith("Could not classify") ? "Recognition failed. Restart the camera." :
                runtime.handsVisible ? "Signing in view" : "Show your hands and upper body"}</span>}
            </div>
            <div className="camera-tools">
              {!camera && !paused && <button className="primary" onClick={() => { setCamera(true); setEnded(false); }}><Camera /> Start camera</button>}
              {(camera || paused) && <>
                <button className="primary" onClick={pause}>{paused ? <Play /> : <Pause />}{paused ? "Resume" : "Pause"}</button>
                {!paused && <button className="outline-btn" aria-label="Stop camera" title="Stop camera" onClick={() => { setCamera(false); setSuggestion(""); }}><CameraOff /></button>}
              </>}
              <button className="outline-btn" onClick={() => { setQuery(""); setPanel("Supported signs"); }}><List /> 250 signs</button>
            </div>
            <p className="privacy"><ShieldCheck /> Camera video stays on this device.</p>
          </section>

          <div className="talk-pair">
            <section className="talk-card sign-card">
              <div className="talk-between">
                <h2><span><Hand /></span> Signed message</h2>
                <button role="switch" aria-checked={auto} className="auto" onClick={() => setAuto(!auto)}>Auto-speak <i /></button>
              </div>
              <textarea aria-label="Edit signed message" rows={2} value={draft} placeholder="Sign or type a message…"
                onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}
                onChange={e => setDraft(e.target.value)} />
              {suggestion && <div className="talk-row">
                <button className="outline-btn" onClick={() => { setDraft(addWord(draft, suggestion)); setSuggestion(""); }}><Check /> Add “{suggestion}”?</button>
                <button aria-label="Dismiss suggestion" onClick={() => setSuggestion("")}><X /></button>
              </div>}
              <div role="status" className="last-message">
                {lastSign ? (audio.speaking ? "Speaking · " : "Last · ") + lastSign : auto ? "Strong matches play aloud. Review other words here." : ""}
                {audio.voiceError && <p>{audio.voiceError}</p>}
              </div>
              <div className="talk-between">
                <div className="talk-row">
                  <button title="Undo last word" aria-label="Undo last word" disabled={!draft} onClick={() => setDraft(draft.trim().split(/\s+/).slice(0,-1).join(" "))}><Undo2 /></button>
                  <button title="Clear message" aria-label="Clear message" disabled={!draft && !suggestion} onClick={() => { setDraft(""); setSuggestion(""); }}><Trash2 /></button>
                  {lastSign && <button title="Replay last message" aria-label="Replay last message" disabled={paused || audio.speaking} onClick={() => audio.speak(lastSign, true)}><RotateCcw /></button>}
                </div>
                {audio.speaking ? <button className="primary" onClick={audio.stopVoice}><Square /> Stop</button> :
                  <button className="primary" disabled={!draft.trim() || paused} onClick={() => send(draft)}><Volume2 /> Speak</button>}
              </div>
            </section>
            <section className="talk-card reply-card">
              <div className="talk-between">
                <h2><span><Mic /></span> Spoken reply</h2>
                <button className="type-btn" onClick={() => { audio.listen(false); setTyped(!typed); }}>
                  {typed ? <Mic /> : <Keyboard />}{typed ? "Use mic" : "Type reply"}
                </button>
              </div>
              {typed ? <form onSubmit={e => {
                e.preventDefault();
                if (!reply.trim()) return;
                audio.setCaption(reply.trim()); record({ source:"Reply", text:reply.trim() });
                setReply(""); setTyped(false);
              }}>
                <textarea autoFocus rows={2} aria-label="Type a reply" placeholder="Type your reply…" value={reply} onChange={e => setReply(e.target.value)} />
                <button className="listen" disabled={!reply.trim()}><Send /> Show reply</button>
              </form> : <>
                <div className="caption" aria-live="polite">{caption || <span>{audio.listening ? "Listening…" : "Spoken words will appear here…"}</span>}</div>
                {audio.micError && <p role="alert">{audio.micError}</p>}
                <div className="talk-between">
                  <button title="Expand captions" onClick={() => setPanel("Live captions")}><Maximize2 /> Expand</button>
                  <button className="listen" disabled={paused} onClick={() => { audio.listen(!audio.listening); setEnded(false); }}>
                    {audio.listening ? <MicOff /> : <Mic />}{audio.listening ? "Stop listening" : "Listen"}
                  </button>
                </div>
                {audio.listening && <small>{audio.speaking ? "Paused during playback" : "Listening in English"}</small>}
              </>}
            </section>
          </div>
        </div>
        <section className="talk-card quick">
          <h2><Zap /> Quick phrases</h2>
          <div>{phrases.map(text => <button key={text} onClick={() => setDraft(addWord(draft, text))}>{text}</button>)}</div>
        </section>
        <footer>Recognizes individual ASL signs only. Browser voice services may process audio and text online.
          <button onClick={() => setPanel("How it works")}>How it works <ArrowRight /></button>
        </footer>
      </main>

      <dialog ref={dialog} className={panel === "Live captions" ? "expanded" : ""} aria-labelledby="talk-panel" onCancel={() => setPanel(null)}>
        <div className="talk-between"><h2 id="talk-panel">{panel}</h2><button aria-label="Close" onClick={() => setPanel(null)}><X /></button></div>
        {panel === "Live captions" && <>
          <div className="caption" aria-live="polite">{caption || (audio.listening ? "Listening…" : "Tap Listen for English captions.")}</div>
          {audio.micError && <p role="alert">{audio.micError}</p>}
          <button className="listen" disabled={paused} onClick={() => audio.listen(!audio.listening)}>
            {audio.listening ? <MicOff /> : <Mic />}{audio.listening ? "Stop listening" : "Listen"}
          </button>
          {camera && <p>The camera is off until you close this view.</p>}
        </>}
        {panel === "Settings" && <>
          <button className="auto" role="switch" aria-checked={large} onClick={() => setLarge(!large)}>Larger messages <i /></button>
          <button className="auto" role="switch" aria-checked={auto} onClick={() => setAuto(!auto)}>Auto-speak <i /></button>
          <p>When enabled, strong matches play immediately if the draft is empty. Recognition can make mistakes.</p>
          <Link href="/app?mode=starter">Open gesture and voice studio <ArrowRight /></Link>
        </>}
        {panel === "History" && <>
          <p>Only the latest 100 messages appear here. Leaving or ending the conversation clears them.</p>
          {!turns.length && <p>No messages yet.</p>}
          {turns.slice().reverse().map((turn,i) => <div className="turn" key={turns.length-i}>
            <strong>{turn.source}</strong><p>{turn.text}</p>
            <button disabled={paused} onClick={() => { setDraft(turn.text); setPanel(null); }}>Use in message <ArrowRight /></button>
          </div>)}
        </>}
        {panel === "Supported signs" && <>
          <p>Sign one word, then briefly lower your hands. This model recognizes isolated signs and cannot translate continuous ASL grammar.</p>
          <input type="search" aria-label="Search supported signs" placeholder="Search signs" value={query} onChange={e => setQuery(e.target.value)} />
          {labelsError ? <button onClick={() => setRetry(retry+1)}>Could not load signs. Retry</button> :
            !words.length ? "Loading…" : <div className="word-list">{words.filter(word => word.toLowerCase().includes(query.trim().toLowerCase())).map(word => <span key={word}>{word}</span>)}
            {!words.some(word => word.toLowerCase().includes(query.trim().toLowerCase())) && "No matching sign. Try typing it."}</div>}
        </>}
        {panel === "How it works" && <>
          <p><b>1. Ask first.</b> With the signer’s permission, start the camera and frame their face, hands and upper body. Use the flip button to switch cameras.</p>
          <p><b>2. Sign one word at a time.</b> Check the supported signs. Edit the message and press Speak, or enable Auto-speak for stronger matches. Use a qualified interpreter when accuracy is critical.</p>
          <p><b>3. Take turns.</b> Tap Listen for English captions or type a reply. Listening pauses while AirSign speaks. Pause stops the camera and microphone.</p>
          <Link href="/about">About AirSign <ArrowRight /></Link>
          <p>Video is processed on this device. Your browser may send speech or text to its voice services. End clears this conversation.</p>
        </>}
        {panel === "End conversation" && <>
          <p>Stop the camera, microphone and voice, and clear all messages from this conversation?</p>
          <button className="primary" onClick={end}>End and clear</button>
          <button onClick={() => setPanel(null)}>Keep talking</button>
        </>}
      </dialog>
    </div>
    </>
  );
}
