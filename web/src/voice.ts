import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken } from './api';
import { canRecord, startRecording } from './recorder';

/** Speech in (SpeechRecognition) and speech out (speechSynthesis), both built into Chrome, Edge and Safari. */
const Recognition: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
export const voiceInput = Boolean(Recognition) || canRecord;
const voiceOutput = 'speechSynthesis' in window;
// browser recognition failures that recording and transcribing on our server can get around
const USE_RECORDER = new Set(['network', 'service-not-allowed', 'language-not-supported']);
let browserRecognitionBroken = !Recognition;

async function transcribeClip(wav: Blob, lang: string): Promise<string> {
  const r = await fetch(`/api/genie/transcribe?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', Authorization: `Bearer ${getToken()}` }, body: wav });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? 'Could not transcribe that. Please type your order.');
  return j.text;
}
export type Lang = 'en-IN' | 'hi-IN';

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it from the address bar, then try again.',
  'service-not-allowed': 'This browser does not allow speech recognition here.',
  'audio-capture': 'No microphone was found.',
  network: 'This browser could not reach its speech service.',
  'language-not-supported': 'This browser cannot recognise that language.',
};

/** What gets read aloud: no markdown, no emoji, rupees said as a word. */
export const speakable = (s: string) =>
  s.replace(/\b(?:ord|cnf)_[\w.-]*\w/g, '') // ids are for the screen, not the ear
    .replace(/[*_`#>|]+/g, ' ').replace(/\p{Extended_Pictographic}/gu, '').replace(/₹\s?(\d(?:[\d,]*\d)?(?:\.\d+)?)/g, '$1 rupees').replace(/\s+/g, ' ').trim();

export function useVoice(lang: Lang, onHeard: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const rec = useRef<any>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const utterance = useRef(0); // a newer speak() or a cancel makes older callbacks no-ops

  const hush = useCallback(() => {
    utterance.current++;
    if (voiceOutput) speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const stop = useCallback(() => { rec.current?.abort(); rec.current = null; setListening(false); setInterim(''); }, []);
  /** The Stop button: keep what was said so far when recording, discard otherwise. */
  const finish = useCallback(() => { if (rec.current?.finish) rec.current.finish(); else stop(); }, [stop]);

  const record = useCallback(async () => {
    if (!canRecord) { setError(ERRORS['service-not-allowed']); setListening(false); return; }
    const session: any = { abort() { this.gone = true; this.clip?.cancel(); }, finish() { this.clip?.finish(); } };
    rec.current = session;
    setError(''); setInterim(''); setListening(true);
    try {
      session.clip = await startRecording(async (wav) => {
        if (session.gone || rec.current !== session) return;
        try {
          if (!wav) { setError("I didn't hear anything. Tap the microphone and speak."); return; }
          setInterim(lang === 'hi-IN' ? 'समझ रहा हूँ…' : 'Working out what you said…');
          const text = await transcribeClip(wav, lang);
          if (rec.current !== session) return;
          if (text) heard.current(text); else setError("I couldn't make that out. Please try again.");
        } catch (e: any) { setError(e.message); }
        finally { if (rec.current === session) { rec.current = null; setListening(false); setInterim(''); } }
      });
      if (session.gone) session.clip.cancel();
    } catch (e: any) {
      if (rec.current === session) { rec.current = null; setListening(false); }
      setError(ERRORS[e?.name === 'NotFoundError' ? 'audio-capture' : 'not-allowed']);
    }
  }, [lang]);

  const listen = useCallback(() => {
    if (!voiceInput) return;
    hush(); // never record our own voice: a spoken "say yes" must not confirm an order
    rec.current?.abort();
    if (browserRecognitionBroken) { void record(); return; }
    const r = new Recognition();
    rec.current = r;
    r.lang = lang;
    r.interimResults = true;
    r.onresult = (ev: any) => {
      if (rec.current !== r) return;
      const results = Array.from(ev.results) as any[];
      const text = results.map((x) => x[0].transcript).join(' ').trim();
      if (results.every((x) => x.isFinal)) { rec.current = null; setInterim(''); setListening(false); r.stop(); if (text) heard.current(text); }
      else setInterim(text);
    };
    r.onerror = (ev: any) => {
      if (rec.current !== r || ev.error === 'no-speech' || ev.error === 'aborted') return;
      if (USE_RECORDER.has(ev.error) && canRecord) { browserRecognitionBroken = true; rec.current = null; void record(); return; }
      setError(ERRORS[ev.error] ?? `Voice input failed (${ev.error}).`);
    };
    r.onend = () => { if (rec.current === r) { rec.current = null; setListening(false); setInterim(''); } };
    setError(''); setInterim(''); setListening(true);
    try { r.start(); } catch { setListening(false); }
  }, [lang, hush, record]);

  const speak = useCallback((text: string, then?: () => void) => {
    const say = speakable(text);
    if (!voiceOutput || !say) { then?.(); return; }
    stop();
    speechSynthesis.cancel();
    const id = ++utterance.current;
    const u = new SpeechSynthesisUtterance(say);
    u.lang = /\p{Script=Devanagari}/u.test(say) ? 'hi-IN' : 'en-IN';
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === u.lang);
    if (voice) u.voice = voice;
    u.rate = 1.05;
    const done = () => { if (utterance.current === id) { setSpeaking(false); then?.(); } };
    u.onend = done;
    u.onerror = done;
    setSpeaking(true);
    speechSynthesis.speak(u);
  }, [stop]);

  useEffect(() => () => { rec.current?.abort(); if (voiceOutput) speechSynthesis.cancel(); }, []);

  return { listening, speaking, interim, error, listen, stop, finish, speak, hush };
}
