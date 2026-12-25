import { useEffect, useState } from 'react';
import { Mic, Download, Volume2, ShieldCheck, Globe, Cpu } from 'lucide-react';
import { Badge, Button, Card, Field, Progress, Select, Toggle, useUI, cx } from '../ui/ui';
import { ASSISTANT_NAME, wakeSupported, browserSttSupported, frenchVoices, voiceScore, getVoicePrefs, isLocalModelCached, loadLocalModel, localSttSupported, onModelProgress, setVoicePrefs, speak, ttsSupported, type Engine, type VoicePrefs } from '../voice/speech';
import { useVoice } from '../voice/VoiceAssistant';
import { MicCheck } from '../voice/MicCheck';
import { VoiceLockCard } from '../voice/VoiceLock';

const MODELS: { value: VoicePrefs['model']; label: string; hint: string }[] = [
  { value: 'onnx-community/whisper-tiny', label: 'Léger (tiny)', hint: 'environ 40 Mo, rapide : conseillé, choisi par défaut' },
  { value: 'onnx-community/whisper-base', label: 'Équilibré (base)', hint: 'environ 80 Mo, plus précis, pour un téléphone récent' },
  { value: 'onnx-community/whisper-small', label: 'Précis (small)', hint: 'environ 250 Mo, lent sur téléphone' },
];

export function VoiceSettings() {
  const ui = useUI();
  const { open } = useVoice();
  const [p, setP] = useState<VoicePrefs | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [cached, setCached] = useState<boolean | null>(null);
  const [dl, setDl] = useState<{ pct: number; file?: string } | null>(null);
  useEffect(() => { getVoicePrefs().then(setP); }, []);
  useEffect(() => {
    if (!ttsSupported()) return;
    const f = () => setVoices(frenchVoices());
    f(); speechSynthesis.addEventListener?.('voiceschanged', f);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', f);
  }, []);
  useEffect(() => { if (p) isLocalModelCached(p.model).then(setCached); }, [p?.model]); // eslint-disable-line
  if (!p) return null;
  const set = async (x: Partial<VoicePrefs>) => { const n = { ...p, ...x }; setP(n); await setVoicePrefs(x); };
  async function prepare() {
    const files = new Map<string, number>();
    const off = onModelProgress((e) => {
      if (e.file && typeof e.progress === 'number') files.set(e.file, e.progress);
      const v = [...files.values()];
      setDl({ pct: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0, file: e.file });
    });
    setDl({ pct: 0 });
    try { await loadLocalModel(p!.model, p!.allowRemoteModel); setCached(true); ui.toast('Modèle vocal prêt, utilisable hors connexion'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { off(); setDl(null); }
  }
  const engines: { v: Engine; icon: JSX.Element; t: string; d: string; ok: boolean }[] = [
    { v: 'auto', icon: <Mic size={18} />, t: 'Automatique', d: 'Sur téléphone : l\'écoute du téléphone lui-même (modèle téléchargé une fois en Wi-Fi), sans dépendre de Google ni d\'Apple. Sur ordinateur : la reconnaissance du navigateur.', ok: browserSttSupported() || localSttSupported() },
    { v: 'browser', icon: <Globe size={18} />, t: 'Navigateur', d: 'Rapide et sans téléchargement. Avec Chrome, l\'audio est en général transcrit par les serveurs de Google ; nécessite souvent Internet.', ok: browserSttSupported() },
    { v: 'local', icon: <ShieldCheck size={18} />, t: 'Privée, sur l\'appareil', d: 'Modèle Whisper exécuté dans l\'application : l\'audio ne quitte jamais l\'appareil, fonctionne hors connexion après le premier téléchargement.', ok: localSttSupported() },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <MicCheck />
      <Card title={<span className="flex items-center gap-2"><Mic size={16} />Assistant vocal</span>} subtitle="Dis ce que tu veux faire : je pose les questions qui manquent, je récapitule, et j'enregistre quand tu dis oui. Raccourci : touche V." action={<Button size="sm" variant="primary" icon={<Mic size={14} />} onClick={() => open()}>Essayer</Button>}>
        <div className="space-y-2">
          {engines.map((e) => (
            <label key={e.v} className={cx('flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1', p.engine === e.v ? 'bg-brand-50 ring-brand-400 dark:bg-brand-500/10' : 'ring-slate-200 dark:ring-slate-700', !e.ok && 'opacity-50')}>
              <input type="radio" className="mt-1" checked={p.engine === e.v} disabled={!e.ok} onChange={() => set({ engine: e.v })} />
              <span className="mt-0.5 text-slate-500">{e.icon}</span>
              <span className="text-sm"><span className="font-medium">{e.t}</span>{!e.ok && <Badge className="ml-2">indisponible ici</Badge>}<span className="block text-xs text-slate-500">{e.d}</span></span>
            </label>
          ))}
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><Cpu size={16} />Reconnaissance privée</span>} subtitle="À choisir dans « Privée, sur l'appareil ». L'audio reste ici, le premier passage télécharge le modèle.">
        <div className="space-y-3 text-sm">
          <Field label="Modèle"><Select value={p.model} onChange={(e) => set({ model: e.target.value as VoicePrefs['model'] })} options={MODELS.map((m) => ({ value: m.value, label: `${m.label} · ${m.hint}` }))} /></Field>
          <div className="flex items-center justify-between"><span>Sur cet appareil</span>{cached ? <Badge tone="green">Téléchargé</Badge> : <Badge>Pas encore téléchargé</Badge>}</div>
          {dl && <div><Progress value={dl.pct / 100} tone="brand" /><div className="mt-1 text-xs text-slate-500">{Math.round(dl.pct)} % {dl.file ? `· ${dl.file.split('/').pop()}` : ''}</div></div>}
          <Button icon={<Download size={15} />} disabled={!!dl || !localSttSupported()} onClick={prepare}>{cached ? 'Recharger le modèle' : 'Télécharger maintenant (Wi-Fi conseillé)'}</Button>
          <Toggle checked={p.allowRemoteModel} onChange={(v) => set({ allowRemoteModel: v })} label="Si ton serveur n'a pas le modèle, le télécharger depuis Hugging Face" />
          <p className="text-xs text-slate-500">Seuls les fichiers du modèle sont téléchargés ; aucun son ni aucune donnée ne sont envoyés.</p>
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><Volume2 size={16} />Réponses à voix haute</span>}>
        <div className="space-y-3 text-sm">
          <Toggle checked={p.speak} onChange={(v) => set({ speak: v })} label="Lire les réponses et les confirmations" />
          {ttsSupported() ? (
            <>
              <Field label="Voix"><Select value={p.voiceURI ?? ''} onChange={(e) => set({ voiceURI: e.target.value || undefined })} options={[{ value: '', label: 'La plus naturelle (choisie pour toi)' }, ...voices.map((v) => ({ value: v.voiceURI, label: `${voiceScore(v) >= 40 ? '★ ' : ''}${v.name}${v.localService ? '' : ' (en ligne)'}` }))]} /></Field>
              <p className="text-xs text-slate-500">Les voix marquées ★ sonnent plus humain. Essaie-les avec « Tester la voix ». S'il n'y en a pas, installe une voix française « améliorée » dans les réglages du téléphone (Synthèse vocale).</p>
              <Field label={`Vitesse : ${p.rate.toFixed(2).replace('.', ',')}`}><input type="range" min={0.7} max={1.5} step={0.05} value={p.rate} onChange={(e) => set({ rate: Number(e.target.value) })} className="w-full accent-emerald-500" /></Field>
              <Button size="sm" onClick={() => speak('Bonjour ! Tu peux encore dépenser 15 000 francs cette semaine. Bonne journée !', p)}>Tester la voix</Button>
            </>
          ) : <p className="text-xs text-slate-500">La synthèse vocale n'est pas disponible dans ce navigateur.</p>}
        </div>
      </Card>
      <VoiceLockCard />
      <Card title="Comportement">
        <div className="space-y-3 text-sm">
          <Toggle checked={p.wake} onChange={(v) => set({ wake: v })} label={`Appeler l'assistant par son nom : dis « ${ASSISTANT_NAME} »`} />
          {p.wake && <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-500/10 dark:text-sky-300">{wakeSupported()
            ? `Quand l'app est ouverte à l'écran, dis « ${ASSISTANT_NAME} » : il répond « Oui ? Je t'écoute. ». Tu peux aussi tout dire d'un coup : « ${ASSISTANT_NAME}, combien j'ai dépensé ce mois ». L'écoute s'arrête dès que l'app passe en arrière-plan. Elle passe par la reconnaissance du navigateur (Internet) et use un peu plus la batterie. Sur certains Android, un petit bip peut sonner quand l'écoute se relance.`
            : `Ce navigateur ne sait pas écouter en continu. Utilise Chrome (Android) ou Safari (iPhone), ou touche le micro.`}</p>}
          <Toggle checked={p.vocalConfirm} onChange={(v) => set({ vocalConfirm: v })} label="Confirmer à la voix (« oui » / « non ») avant d'enregistrer" />
          <Toggle checked={p.continuous} onChange={(v) => set({ continuous: v })} label="Rester à l'écoute après chaque enregistrement (dicter plusieurs opérations)" />
          <p className="text-xs text-slate-500">Une opération dictée n'est jamais enregistrée sans confirmation : à la voix, ou avec le bouton « Confirmer ».</p>
          <div className="rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            <div className="mb-1 font-medium">Ce que tu peux dire</div>
            <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
              <li>« Crée-moi une dette » · « Je dois 5 000 à Koffi pour vendredi » · « Awa me doit 10 000 »</li>
              <li>« J'ai remboursé Koffi » · « Modifie la dette de Koffi » · « Supprime la dette de Koffi »</li>
              <li>« J'ai dépensé 2 000 au marché » · « Corrige la dernière opération » · « Transfère 5 000 de Moov vers MTN »</li>
              <li>« Ajoute une facture » · « J'ai payé le loyer » · « Suspends le loyer »</li>
              <li>« Crée une tontine » · « Awa a versé sa part » · « Ajoute Koffi à la tontine »</li>
              <li>« Crée un budget » · « Crée un objectif d'épargne » · « Mets 5 000 de côté »</li>
              <li>« Crée un compte » · « Corrige le solde de MTN » · « Crée un projet »</li>
              <li>« Verrouille l'application » · « Déconnecte-moi »</li>
              <li>« Combien puis-je dépenser ? » · « Ouvre le calendrier »</li>
              <li>Pour changer pendant le récapitulatif : « le montant est 6 000 ». Pour arrêter : « annule ».</li>
            </ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
