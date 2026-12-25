/** Tous les modes de Pito, présentés par ce qu'ils apportent. */
import { ChevronRight, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MODES } from '../engine/modes';
import { ASSISTANT_NAME } from '../voice/speech';
import { android, MODE_ICON, useDiscreet } from '../ui/ModeCard';
import { Card, PageHeader, Toggle, useUI } from '../ui/ui';

const ICON = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300';
const LINE = 'flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5';

export default function Modes() {
  const ui = useUI();
  const [discreet, setDiscreet] = useDiscreet();
  const groups = [...new Set(MODES.map((m) => m.group))];
  function sortie() {
    const app = android();
    if (app?.openSortie) app.openSortie();
    else ui.toast('Le mode Sortie demande l\'appli Android de FinPilot, encore en préparation.', 'info');
  }
  return (
    <div>
      <PageHeader title={`Les modes de ${ASSISTANT_NAME}`} subtitle={`Choisis ce que tu fais : ${ASSISTANT_NAME} écoute et note à ta place.`} />
      <p className="mb-4 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">À la voix : « {ASSISTANT_NAME}, passe en mode commerce ».</p>
      {groups.map((g) => (
        <Card key={g} title={g} pad={false} className="mb-4">
          <ul className="p-2">{MODES.filter((m) => m.group === g).map((m) => (
            <li key={m.id}><Link to={m.to} className={LINE}><span className={ICON}>{MODE_ICON[m.id]}</span>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{m.label}</span><span className="block text-sm text-slate-500">{m.text}</span></span><ChevronRight size={18} className="shrink-0 text-slate-500" /></Link></li>))}</ul>
        </Card>
      ))}
      <Card title="Te protéger" pad={false}>
        <div className="p-2">
          <div className="px-3 py-3"><Toggle checked={discreet} onChange={setDiscreet} label="Discret" /><p className="mt-1 text-sm text-slate-500">{ASSISTANT_NAME} ne dit jamais tes montants à voix haute. Ils restent à l'écran.</p></div>
          <button onClick={sortie} className={LINE}><span className={ICON}><ShieldAlert size={20} /></span>
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">Sortie</span><span className="block text-sm text-slate-500">Enregistre et alerte tes proches{android() ? '' : ' (appli Android, bientôt)'}</span></span><ChevronRight size={18} className="shrink-0 text-slate-500" /></button>
        </div>
      </Card>
    </div>
  );
}
