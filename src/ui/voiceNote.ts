/** Message vocal enregistré dans le navigateur (français ou fon) : rien n'est transcrit, la personne en face l'écoute. */
import { useEffect, useRef, useState } from 'react';

export const VOICE_MAX_MS = 3 * 60 * 1000;
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export const voiceNoteSupported = () => typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export interface VoiceNote { blob: Blob; ms: number; url: string; name: string }

function pickType() {
  for (const t of TYPES) { try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* ancien navigateur */ } }
  return '';
}

export const fmtDuration = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** start() ouvre le micro ; stop() rend le vocal ; cancel() le jette. Le micro est rendu dès la fin. */
export function useVoiceNote(onDone: (note: VoiceNote) => void, onError: (msg: string) => void) {
  const [recording, setRecording] = useState(false);
  const [ms, setMs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const timer = useRef<number | null>(null);
  const keep = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;

  const release = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setRecording(false);
  };
  useEffect(() => () => { keep.current = false; try { rec.current?.stop(); } catch { /* déjà arrêté */ } release(); }, []);

  const start = async () => {
    if (!voiceNoteSupported()) { onError('Ce navigateur ne peut pas enregistrer de vocal.'); return; }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      onError('Accès au micro refusé : autorise-le dans les réglages du navigateur.');
      return;
    }
    const type = pickType();
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    chunks.current = [];
    keep.current = true;
    r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
    r.onstop = () => {
      const took = Date.now() - started.current;
      release();
      if (!keep.current || !chunks.current.length) return;
      const mime = (r.mimeType || type || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks.current, { type: mime });
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      done.current({ blob, ms: took, url: URL.createObjectURL(blob), name: `vocal.${ext}` });
    };
    rec.current = r;
    started.current = Date.now();
    setMs(0);
    r.start(1000);
    setRecording(true);
    timer.current = window.setInterval(() => {
      const t = Date.now() - started.current;
      setMs(t);
      if (t >= VOICE_MAX_MS) stop();
    }, 250);
  };
  const stop = () => { keep.current = true; try { rec.current?.stop(); } catch { release(); } };
  const cancel = () => { keep.current = false; try { rec.current?.stop(); } catch { release(); } };
  return { recording, ms, start, stop, cancel };
}
