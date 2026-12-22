"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import type { ActionResult } from "@/lib/input";
import { transcribeNote } from "../factory-actions";

// Minimal typing for the browser Web Speech API (Chrome, Edge, Android, Safari 14.1+).
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

const LANGS = [
  { code: "en-IN", label: "English (India)" },
  { code: "hi-IN", label: "Hindi / Hinglish" },
  { code: "pa-IN", label: "Punjabi" },
  { code: "ta-IN", label: "Tamil" },
  { code: "gu-IN", label: "Gujarati" },
  { code: "bn-IN", label: "Bengali" },
  { code: "te-IN", label: "Telugu" },
  { code: "kn-IN", label: "Kannada" },
  { code: "mr-IN", label: "Marathi" },
];

const SAMPLE = "Arvind Mills ko bolo 900 meter indigo denim chahiye, 10 ounce, rate 210 rupees, 25 November tak, SO-101 ke liye.";

export function VoiceRecorder({ action, serverSpeech }: { action: (f: FormData) => Promise<ActionResult>; serverSpeech: boolean }) {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState("en-IN");
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [source, setSource] = useState<"voice" | "email">("voice");
  const rec = useRef<Recognition | null>(null);
  const media = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    if (!serverSpeech && !w.SpeechRecognition && !w.webkitSpeechRecognition) setSupported(false);
  }, [serverSpeech]);

  /** With a speech key on the server the recording is read there: any browser, any Indian language. */
  async function record() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        setReading(true);
        const f = new FormData();
        f.set("audio", new File(parts, "note", { type: r.mimeType }));
        try {
          const res = await transcribeNote(f);
          if (res.text) setText((t) => (t ? `${t} ${res.text}` : res.text!));
          setError(res.error ?? null);
        } catch {
          setError("The recording could not be sent. Check your connection and try again.");
        }
        setReading(false);
      };
      media.current = r;
      r.start();
      setListening(true);
    } catch {
      setError("The microphone is blocked. Allow it in the browser's address bar, then try again.");
    }
  }

  function start() {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return setSupported(false);
    const r = new Ctor();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let finalText = "";
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interimText += res[0].transcript;
      }
      if (finalText) setText((t) => (t ? `${t} ${finalText.trim()}` : finalText.trim()));
      setInterim(interimText);
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "The microphone is blocked. Allow it in the browser's address bar, then try again." : `The recording stopped (${e.error}). Try again, or type the note.`);
    r.onend = () => {
      setListening(false);
      setInterim("");
    };
    rec.current = r;
    setError(null);
    r.start();
    setListening(true);
  }

  function stop() {
    if (serverSpeech) media.current?.stop();
    else rec.current?.stop();
  }

  return (
    <section className="panel h-fit">
      <div className="flex flex-col items-center gap-4 border-b border-line px-5 py-8 text-center">
        {supported ? (
          <>
            <button
              type="button"
              onClick={listening ? stop : serverSpeech ? record : start}
              disabled={reading}
              aria-pressed={listening}
              className={`grid h-20 w-20 place-items-center rounded-full ${listening ? "animate-pulse bg-danger text-surface" : "bg-brand text-on-brand hover:bg-brand-deep"}`}
            >
              {listening ? <Square className="h-7 w-7" fill="currentColor" aria-hidden="true" /> : <Mic className="h-8 w-8" strokeWidth={1.75} aria-hidden="true" />}
              <span className="sr-only">{listening ? "Stop recording" : "Start recording"}</span>
            </button>
            <p className="text-sm font-medium" aria-live="polite">{reading ? "Writing it down…" : listening ? "Listening… tap to stop" : text ? "Tap to add more" : "Tap and speak your order"}</p>
          </>
        ) : (
          <p className="max-w-sm text-sm text-warn">This browser can’t turn speech into text. Use Chrome or Edge, or type the note below.</p>
        )}
        {!serverSpeech && <div className="flex items-center gap-2 text-sm">
          <label htmlFor="lang" className="text-muted">Language</label>
          <select id="lang" className="input w-auto" value={lang} onChange={(e) => setLang(e.target.value)} disabled={listening}>
            {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>}
        {error && <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger">{error}</p>}
      </div>

      <ActionForm action={action} submit="Draft POs" pending="Reading the note…" className="p-5 [&>div:last-child]:pt-4" keep footer={<button type="button" className="btn-ghost" onClick={() => setText("")} disabled={!text || listening}>Clear</button>}>
        <input type="hidden" name="source" value={source} />
        <div className="mb-1 flex items-end justify-between gap-3">
          <label className="label mb-0" htmlFor="transcript">What to buy (speak, type, or paste an email)</label>
          <button type="button" className="text-xs text-link hover:underline" onClick={() => setText(SAMPLE)}>Use a sample note</button>
        </div>
        <textarea
          id="transcript"
          name="transcript"
          rows={6}
          className="input"
          value={text + (interim ? ` ${interim}` : "")}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { if (/^(from|subject|to):/im.test(e.clipboardData.getData("text"))) setSource("email"); }}
          placeholder={SAMPLE}
          required
        />
      </ActionForm>
    </section>
  );
}
