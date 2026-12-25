import { useEffect, useRef, useState } from 'react';
import { Check, Fingerprint, Mic } from 'lucide-react';
import { Badge, Button, Card, Modal, SecretInput, cx, useUI } from '../ui/ui';
import { checkVaultPass, vaultKind } from '../db/vault';
import { ASSISTANT_NAME } from './speech';
import { checkVoice, embed, ENROLL, loadVoiceModel, oddOne, PHRASE, record, removePrint, savePrint, voiceLockOn, voiceLockSupported, type Recording } from './voiceprint';

/** Paramètres › Assistant vocal : Pito n'obéit qu'à la voix du propriétaire. Toute modification demande le code. */
export function VoiceLockCard() {
  const ui = useUI();
  const [on, setOn] = useState<boolean | null>(null);
  const [want, setWant] = useState<'enroll' | 'off' | null>(null);
  const [step, setStep] = useState<'code' | 'voice'>('code');
  const [kind, setKind] = useState<'code' | 'phrase' | null>('code');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  const [test, setTest] = useState('');
  const vecs = useRef<(number[] | null)[]>([]);
  const [at, setAt] = useState(0);
  const rec = useRef<Recording | null>(null);
  const run = useRef(0);
  useEffect(() => { voiceLockOn().then(setOn); vaultKind().then(setKind); return () => { rec.current?.abort(); }; }, []);
  // Le nom ne doit pas être écouté pendant l'enregistrement : un seul micro à la fois.
  const pause = (v: boolean) => window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: v }));
  const close = () => { run.current++; rec.current?.abort(); rec.current = null; pause(false); setWant(null); setStep('code'); setCode(''); setErr(''); setLive(false); setBusy(false); vecs.current = []; setAt(0); };

  async function checkCode() {
    setBusy(true); setErr('');
    try {
      await checkVaultPass(code);
      setCode('');
      if (want === 'off') { await removePrint(); setOn(false); ui.toast('Verrou par la voix désactivé'); close(); return; }
      setStep('voice');
      loadVoiceModel().catch(() => {});
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function capture(): Promise<Float32Array> {
    pause(true);
    // Laisse l'écoute de « Pito » rendre le micro.
    await new Promise((r) => setTimeout(r, 350));
    const r = record(undefined, () => setLive(true));
    rec.current = r;
    try { return await r.done; } finally { rec.current = null; setLive(false); pause(false); }
  }
  async function say() {
    const mine = ++run.current;
    setErr(''); setBusy(true);
    try {
      const audio = await capture();
      const { vec, seconds } = await embed(audio);
      if (run.current !== mine) return;
      if (!vec || seconds < 1.2) { setErr('C\'était trop court. Lis toute la phrase, à voix normale.'); return; }
      vecs.current[at] = vec;
      const next = ENROLL.findIndex((_, i) => !vecs.current[i]);
      if (next >= 0) { setAt(next); return; }
      const odd = oddOne(vecs.current as number[][]);
      if (odd >= 0) { vecs.current[odd] = null; setAt(odd); setErr('Une phrase ne ressemble pas aux autres (bruit, ou voix trop basse). Redis celle-ci, dans un endroit calme.'); return; }
      await savePrint(vecs.current as number[][]);
      if (run.current !== mine) return;
      setOn(true); ui.toast(`${ASSISTANT_NAME} reconnaît maintenant ta voix`); close();
    } catch (e) { if (run.current === mine && (e as Error).message) setErr((e as Error).message); } finally { if (run.current === mine) setBusy(false); }
  }
  async function tryIt() {
    setTest(''); setBusy(true);
    try {
      const r = await checkVoice(await capture());
      setTest(r === 'ok' ? 'C\'est bien ta voix.' : r === 'short' ? 'C\'était trop court. Dis toute la phrase.' : 'Je ne reconnais pas ta voix. Si c\'est toi, enregistre-la à nouveau dans un endroit calme.');
    } catch (e) { setTest((e as Error).message); } finally { setBusy(false); }
  }

  if (on === null) return null;
  const ok = voiceLockSupported();
  return (
    <Card title={<span className="flex items-center gap-2"><Fingerprint size={16} />Seulement ma voix</span>} subtitle={`${ASSISTANT_NAME} n'enregistre une action dite à voix haute que s'il reconnaît ta voix.`} action={<Badge tone={on ? 'green' : 'slate'}>{on ? 'Activé' : 'Désactivé'}</Badge>}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600 dark:text-slate-300">Tu lis 4 phrases, une seule fois. Ensuite, avant d'enregistrer, {ASSISTANT_NAME} te demande de dire « {PHRASE} ».</p>
        <p className="text-xs text-slate-500">C'est une protection en plus, pas une serrure parfaite : une voix très proche, ou un enregistrement de ta voix, peut parfois passer. Garde donc ton code secret. Ta voix n'est pas envoyée : seule son empreinte est gardée, chiffrée, sur ce téléphone.</p>
        {!ok && <p className="text-xs text-rose-600">Ce navigateur ne permet pas de reconnaître ta voix.</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant={on ? 'ghost' : 'primary'} icon={<Mic size={15} />} disabled={!ok || busy} onClick={() => { setTest(''); setWant('enroll'); }}>{on ? 'Refaire l\'enregistrement' : 'Enregistrer ma voix'}</Button>
          {on && <Button disabled={busy} onClick={tryIt}>{live ? 'Parle…' : 'Essayer'}</Button>}
          {on && <Button variant="ghost" disabled={busy} onClick={() => setWant('off')}>Désactiver</Button>}
        </div>
        {on && live && <p role="status">Dis : « {PHRASE} »</p>}
        {test && <p role="status" className="font-medium">{test}</p>}
        {!on && <p className="text-xs text-slate-500">Premier usage : environ 13 Mo à télécharger, de préférence en Wi-Fi.</p>}
      </div>
      <Modal open={!!want} onClose={close} title={want === 'off' ? 'Désactiver le verrou' : 'Enregistrer ma voix'}>
        {step === 'code' ? (
          <form className="space-y-3 pb-2" onSubmit={(e) => { e.preventDefault(); checkCode(); }}>
            <p className="text-sm">{kind === 'phrase' ? 'Écris ta phrase secrète' : 'Écris ton code'} pour prouver que c'est toi.</p>
            <SecretInput autoFocus placeholder={kind === 'phrase' ? 'Ta phrase' : 'Ton code'} inputMode={kind === 'phrase' ? undefined : 'numeric'} value={code} onChange={(e) => setCode(e.target.value)} />
            {err && <p role="alert" className="text-sm text-rose-600">{err}</p>}
            <Button type="submit" variant="primary" className="h-11 w-full" disabled={busy || !code}>Continuer</Button>
          </form>
        ) : (
          <div className="space-y-4 pb-2 text-center">
            <div className="flex justify-center gap-2">{ENROLL.map((_, i) => <span key={i} className={cx('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', vecs.current[i] ? 'bg-brand-600 text-white' : i === at ? 'bg-brand-50 text-brand-800 ring-2 ring-brand-500 dark:bg-brand-500/10 dark:text-brand-200' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}>{vecs.current[i] ? <Check size={14} /> : i + 1}</span>)}</div>
            <p className="text-sm text-slate-500">Touche le bouton, puis lis à voix normale :</p>
            <p className="text-lg font-bold">« {ENROLL[at]} »</p>
            {err && <p role="alert" className="text-sm text-rose-600">{err}</p>}
            <Button variant="primary" className="h-12 w-full" icon={<Mic size={16} />} disabled={busy && !live} onClick={() => (live ? rec.current?.stop() : say())}>{live ? 'Je t\'écoute… (touche quand c\'est fini)' : busy ? 'Un instant…' : 'Lire la phrase'}</Button>
          </div>
        )}
      </Modal>
    </Card>
  );
}
