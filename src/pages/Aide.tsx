import { useEffect, useState } from 'react';
import { Mail, MessageCircle, FileText, Shield } from 'lucide-react';
import { Card, PageHeader } from '../ui/ui';
import { LegalSheet } from '../ui/Legal';
import { defaultServer, getConfig, serverInfo, type ServerInfo } from '../sync/sync';
import Assistance from './Assistance';

const FAQ: [string, string][] = [
  ["J'ai oublié mon code à 6 chiffres", "Sur l'écran du code, touche « Code oublié ? », puis « Repartir de zéro sur ce téléphone ». Connecte-toi ensuite avec ton numéro et ton mot de passe : tes données reviennent depuis ta sauvegarde en ligne."],
  ["Est-ce que l'app marche sans internet ?", "Oui. Tout ce que tu notes reste sur ton téléphone et part dans ta sauvegarde en ligne dès que tu as de nouveau internet."],
  ['Qui peut voir mes chiffres ?', "Personne d'autre que toi. Tes opérations sont chiffrées sur ton téléphone avant d'être sauvegardées : même l'équipe FinPilot ne peut pas les lire."],
  ['FinPilot garde-t-il l\'argent de ma tontine ?', "Non. Chacun envoie sa part directement sur le numéro Mobile Money choisi par l'organisateur, qui confirme ensuite la réception dans l'app."],
  ['Comment payer ma formule ?', "Dans « Ma formule », choisis Essentiel, Pro ou Famille puis ton moyen de paiement. Par Mobile Money, envoie l'argent au numéro affiché et tape la référence du SMS : ta formule s'active dès que nous avons vérifié. Si tu changes de formule, les jours déjà payés sont déduits du prix."],
  ['Comment supprimer mon compte ?', "Dans Paramètres, onglet « Mon compte », bouton « Supprimer le compte ». Tes données en ligne sont alors effacées."],
];

/** Aide et contact : service client MINIYI (texte, vocal, fichiers), questions fréquentes, WhatsApp ou e-mail, textes légaux. */
export default function Aide() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  useEffect(() => {
    (async () => { const srv = (await getConfig())?.server || defaultServer(); if (srv) setInfo(await serverInfo(srv)); })().catch(() => {});
  }, []);
  const wa = (info?.support_whatsapp ?? '').replace(/[^\d]/g, '');
  const mail = info?.support_email ?? '';
  return (
    <div className="anim-page space-y-5">
      <PageHeader title="Aide et contact" subtitle="Une question, un souci ? On te répond." />
      <Assistance />
      <Card title="Nous joindre autrement">
        <div className="space-y-2">
          {wa && <a href={`https://wa.me/${wa}?text=${encodeURIComponent('Bonjour, j\'ai une question sur FinPilot : ')}`} target="_blank" rel="noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#25d366] text-sm font-bold text-white"><MessageCircle size={18} />Écrire sur WhatsApp</a>}
          {mail && <a href={`mailto:${mail}?subject=${encodeURIComponent('Question FinPilot')}`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-slate-100 text-sm font-bold dark:bg-white/10"><Mail size={18} />{mail}</a>}
          {!wa && !mail && <p className="text-sm text-slate-500">{info ? 'Le contact du support sera bientôt affiché ici.' : 'Connecte-toi à internet pour voir comment nous joindre.'}</p>}
          <p className="text-xs text-slate-500">Ne donne jamais ton mot de passe ni ton code : FinPilot ne te les demandera jamais.</p>
        </div>
      </Card>
      <Card title="Questions fréquentes" pad={false}>
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {FAQ.map(([q, a]) => (
            <li key={q}><details className="group px-4 py-3 sm:px-5"><summary className="cursor-pointer list-none text-sm font-semibold marker:hidden">{q}</summary><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{a}</p></details></li>
          ))}
        </ul>
      </Card>
      <Card title="Textes officiels">
        <div className="grid gap-2 sm:grid-cols-2">
          <button onClick={() => setLegal('terms')} className="flex h-11 items-center gap-2 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold dark:bg-white/5"><FileText size={16} />Conditions d'utilisation</button>
          <button onClick={() => setLegal('privacy')} className="flex h-11 items-center gap-2 rounded-xl bg-slate-50 px-3 text-left text-sm font-semibold dark:bg-white/5"><Shield size={16} />Politique de confidentialité</button>
        </div>
      </Card>
      <LegalSheet kind={legal} onClose={() => setLegal(null)} />
    </div>
  );
}
