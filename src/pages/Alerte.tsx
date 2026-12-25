/** L'alerte d'un proche, vue par son contact de confiance. */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { MapPin, Phone } from 'lucide-react';
import { mapLink, readAlert, type ServerAlert } from '../sync/alerts';
import { ApiError } from '../sync/sync';
import { POLICE } from '../ui/Outing';
import { Card, cx, PageHeader, Skeleton } from '../ui/ui';

const at = (s: string) => new Date(s).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const BIG = 'flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-4 text-base font-bold text-white';

export default function Alerte() {
  const { id = '' } = useParams();
  const [a, setA] = useState<ServerAlert | null>(null); const [err, setErr] = useState('');
  useEffect(() => {
    let gone = false;
    const load = () => readAlert(id).then((r) => { if (!gone) { setA(r); setErr(''); } }).catch((e) => { if (gone) return; if (e instanceof ApiError && e.status === 404) setA(null); setErr((e as Error).message); });
    void load(); const t = setInterval(load, 15000);
    return () => { gone = true; clearInterval(t); };
  }, [id]);
  if (!a) return <div className="mx-auto max-w-xl">{err ? <Card><p className="text-sm text-rose-700 dark:text-rose-400">{err}</p></Card> : <Skeleton />}</div>;
  const who = a.name || 'Cette personne'; const p = a.position;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={a.status === 'active' ? `${who} demande de l'aide` : a.status === 'mistake' ? `${who} signale une erreur` : `${who} dit être en sécurité`} subtitle={`Alerte du ${at(a.at)}`} />
      <Card className={cx(a.status === 'active' && 'ring-2 ring-rose-500')}>
        <p className="text-sm text-slate-600 dark:text-slate-300">{a.status === 'active' ? `Appelle tout de suite. Si ${who} ne répond pas, appelle la police avec sa position.` : 'Appelle pour vérifier que tout va bien.'}</p>
        <div className="mt-4 space-y-2">
          {a.phone && <a className={cx(BIG, 'bg-rose-600')} href={`tel:${a.phone}`}><Phone size={19} />Appeler {who}</a>}
          {p && <a className={cx(BIG, 'bg-brand-600 dark:bg-brand-500 dark:text-slate-950')} href={mapLink(p)} target="_blank" rel="noopener noreferrer"><MapPin size={19} />Voir la position</a>}
          <a className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold ring-1 ring-slate-900/10 dark:ring-slate-700" href={`tel:${POLICE}`}><Phone size={16} />Police au Bénin : {POLICE}</a>
        </div>
        <p className="mt-4 text-sm text-slate-500">{p ? `Position relevée le ${at(p.at)}${p.accuracy ? `, à ${Math.round(p.accuracy)} m près` : ''}. Elle se met à jour ici tant que son téléphone l'envoie.` : a.status === 'active' ? 'La position n\'est pas encore arrivée. Cette page se met à jour toute seule.' : 'La position n\'est pas disponible.'}</p>
        {err && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">Pas de connexion : ces informations peuvent dater.</p>}
      </Card>
    </div>
  );
}
