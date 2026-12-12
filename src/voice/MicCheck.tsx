/** Diagnostic du micro : le téléphone envoie-t-il du son à l'app, et le service d'écoute du navigateur répond-il ? */
import { useRef, useState } from 'react';
import { Stethoscope } from 'lucide-react';
import { Button, Card, Progress } from '../ui/ui';
import { browserSttSupported } from './speech';

type Row = { k: string; v: string; ok?: boolean };

export function MicCheck() {
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const stopRef = useRef<() => void>(() => {});

  async function run() {
    setBusy(true); setRows([]); setLevel(0);
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: true }));
    await new Promise((r) => setTimeout(r, 900)); // le temps que l'écoute de « Pito » libère le micro
    const out: Row[] = [];
    const push = (r: Row) => { out.push(r); setRows([...out]); };
    push({ k: 'Navigateur', v: navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 120) });
    push({ k: 'Internet', v: navigator.onLine ? 'connecté' : 'hors ligne', ok: navigator.onLine });
    // 1. Le micro donne-t-il du son ?
    let peak = 0;
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true });
      const label = st.getAudioTracks()[0]?.label || 'micro';
      const ctx = new AudioContext(); await ctx.resume();
      const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(st).connect(an);
      const d = new Float32Array(an.fftSize);
      let stop = false; stopRef.current = () => { stop = true; };
      const t0 = performance.now();
      while (!stop && performance.now() - t0 < 4000) {
        await new Promise((r) => setTimeout(r, 80));
        an.getFloatTimeDomainData(d);
        let m = 0; for (const x of d) m = Math.max(m, Math.abs(x));
        peak = Math.max(peak, m); setLevel(Math.min(1, m * 3));
      }
      st.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {});
      push({ k: 'Micro', v: peak > 0.02 ? `son reçu (${label})` : `aucun son reçu (${label}) : vérifie l'autorisation du micro pour le navigateur, ou une autre appli qui l'utilise`, ok: peak > 0.02 });
    } catch (e) {
      push({ k: 'Micro', v: `refusé : ${(e as Error).name} ${(e as Error).message}`, ok: false });
    }
    setLevel(0);
    // 2. Le service d'écoute du navigateur répond-il ?
    if (!browserSttSupported()) push({ k: 'Écoute du navigateur', v: 'absente sur ce navigateur', ok: false });
    else {
      const res = await new Promise<Row>((resolve) => {
        const C = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        const r = new C(); r.lang = 'fr-FR'; r.interimResults = true; r.continuous = !/Android/i.test(navigator.userAgent);
        let heard = '', err = '';
        r.onresult = (e: any) => { heard = Array.from(e.results as ArrayLike<any>).map((x: any) => x[0].transcript).join(' '); };
        r.onerror = (e: any) => { err = e.error; };
        r.onend = () => resolve(heard ? { k: 'Écoute du navigateur', v: `a entendu « ${heard.trim()} »`, ok: true } : { k: 'Écoute du navigateur', v: err ? `erreur « ${err} »${err === 'network' ? ' : le service de Google ne répond pas sur ce téléphone' : ''}` : 'rien entendu', ok: false });
        try { r.start(); } catch (e) { resolve({ k: 'Écoute du navigateur', v: `ne démarre pas : ${(e as Error).message}`, ok: false }); }
        setTimeout(() => { try { r.stop(); } catch { /* */ } }, 6000);
      });
      push(res);
    }
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: false }));
    setBusy(false);
  }

  return (
    <Card title={<span className="flex items-center gap-2"><Stethoscope size={16} />Tester le micro</span>} subtitle="Touche le bouton, puis dis une phrase, par exemple « Bonjour Pito, combien je peux dépenser ? ». Envoie une capture du résultat au service client si ça ne marche pas.">
      <div className="space-y-3 text-sm">
        <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'Parle maintenant…' : 'Lancer le test (10 secondes)'}</Button>
        {busy && <Progress value={level} tone="brand" />}
        {rows.length > 0 && (
          <ul className="space-y-1.5">
            {rows.map((r) => <li key={r.k} className="flex gap-2"><span className={r.ok === undefined ? 'text-slate-400' : r.ok ? 'text-emerald-600' : 'text-rose-600'}>{r.ok === undefined ? '•' : r.ok ? '✓' : '✗'}</span><span><b>{r.k}</b> : <span className="break-words text-slate-600 dark:text-slate-300">{r.v}</span></span></li>)}
          </ul>
        )}
      </div>
    </Card>
  );
}
