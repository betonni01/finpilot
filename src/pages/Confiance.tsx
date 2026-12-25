/** Lien reçu d'un proche : accepter d'être son contact de confiance. */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BellRing } from 'lucide-react';
import { db } from '../db/db';
import { acceptInvite, readInvite } from '../sync/alerts';
import { enablePush, pushSupported } from '../sync/push';
import { Button, Card, PageHeader, Skeleton, useUI } from '../ui/ui';

export default function Confiance() {
  const { token = '' } = useParams(); const ui = useUI();
  const sync = useLiveQuery(async () => (await db.meta.get('sync')) ?? null, []) as { access?: string; push?: boolean } | null | undefined;
  const [inv, setInv] = useState<{ from: string; phone: string; accepted: boolean } | null>(null);
  const [err, setErr] = useState(''); const [wa, setWa] = useState(false); const [busy, setBusy] = useState(false);
  const connected = !!sync?.access;
  useEffect(() => { if (connected) readInvite(token).then(setInv).catch((e) => setErr((e as Error).message)); }, [connected, token]);
  if (sync === undefined) return <Skeleton />;
  if (!connected) return (
    <div className="mx-auto max-w-xl"><PageHeader title="Contact de confiance" /><Card>
      <p className="text-sm text-slate-600 dark:text-slate-300">Quelqu'un te choisit comme contact de confiance. Connecte ton compte FinPilot, puis rouvre le lien reçu.</p>
      <Link to="/parametres?tab=synchro" className="mt-3 inline-block font-semibold text-brand-700 underline dark:text-brand-300">Me connecter</Link></Card></div>
  );
  async function go() {
    setBusy(true);
    try { await acceptInvite(token, wa); setInv({ ...inv!, accepted: true }); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  const bell = async () => { setBusy(true); try { await enablePush(); ui.toast('Notifications activées'); } catch (e) { ui.toast((e as Error).message, 'err'); } setBusy(false); };
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Contact de confiance" />
      {err ? <Card><p className="text-sm text-rose-700 dark:text-rose-400">{err}</p></Card> : !inv ? <Skeleton /> : inv.accepted ? (
        <Card>
          <h2 className="text-lg font-extrabold">Tu es le contact de confiance de {inv.from}</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">En cas d'urgence, tu recevras son alerte et sa position ici. Tu peux arrêter à tout moment dans <Link className="font-semibold underline" to="/sortie">Sortie</Link>.</p>
          {sync?.push ? <p className="mt-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400">Les notifications sont activées sur ce téléphone.</p> : <>
            <p className="mt-3 text-sm font-semibold">Dernière étape : sans notification, tu ne verrais l'alerte qu'en ouvrant FinPilot.</p>
            {pushSupported() ? <Button variant="primary" className="mt-3 w-full" icon={<BellRing size={17} />} disabled={busy} onClick={() => void bell()}>Activer les notifications</Button>
              : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Ce navigateur ne les gère pas. Sur iPhone, ajoute d'abord FinPilot à l'écran d'accueil.</p>}</>}
        </Card>
      ) : (
        <Card>
          <h2 className="text-lg font-extrabold">{inv.from} te choisit comme contact de confiance</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Si {inv.from} appuie sur son bouton d'alerte, tu es prévenu avec sa position. Tu verras aussi son numéro. Accepte seulement si tu connais cette personne.</p>
          <label className="mt-4 flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={wa} onChange={(e) => setWa(e.target.checked)} /><span>J'accepte aussi de recevoir ces alertes de MINIYI TECHNOLOGIES (FinPilot) par WhatsApp, au {inv.phone}, quand ce sera possible.</span></label>
          <Button variant="primary" className="mt-4 w-full" disabled={busy} onClick={() => void go()}>J'accepte</Button>
          <Link to="/" className="mt-3 block text-center text-sm font-semibold text-slate-600 dark:text-slate-300">Non merci</Link>
        </Card>
      )}
    </div>
  );
}
