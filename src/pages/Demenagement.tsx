import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Download, RefreshCw } from 'lucide-react';
import { Button, Card, download, Field, SecretInput, useUI } from '../ui/ui';
import { exportBackup } from '../db/repo';
import { listProfiles } from '../db/profiles';
import { getConfig, pendingCount, syncNow } from '../sync/sync';
import { useSyncConfig } from './SyncSettings';
import { MOVED_KEY, moveWay, NEW_APP, NEW_HOST, safeToMove } from '../engine/moving';

const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white dark:bg-brand-500 dark:text-slate-950">{n}</span><span className="min-w-0 pt-0.5">{children}</span></li>
);

export default function Demenagement() {
  const c = useSyncConfig();
  const ui = useUI();
  const way = moveWay(c);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'account' | 'file' | null>(null);
  const [pwd, setPwd] = useState('');
  const several = listProfiles().length > 1;

  const send = async () => {
    setBusy(true);
    const t0 = Date.now();
    try {
      // Un envoi déjà en cours a pu commencer avant la dernière saisie : on le laisse finir, puis on en refait un complet.
      await syncNow();
      await syncNow();
      const [now, left] = [await getConfig(), await pendingCount()];
      if (safeToMove(now, left, t0)) setDone('account');
      else ui.toast(now?.lastError || 'Tout n\'est pas encore envoyé. Vérifie ta connexion et réessaie.', 'err');
    } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const file = async () => {
    if (pwd.length < 8) return ui.toast('Choisis un mot de passe d\'au moins 8 caractères', 'err');
    setBusy(true);
    try { download(await exportBackup(pwd), 'finpilot-demenagement.json'); setDone('file'); }
    catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const go = async () => {
    try { localStorage.setItem(MOVED_KEY, new Date().toISOString()); } catch { /* */ }
    // Sinon ce téléphone recevrait chaque rappel deux fois, une par adresse.
    if (done === 'account' && c?.push) await Promise.race([import('../sync/push').then((m) => m.disablePush()).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    location.href = NEW_APP;
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-extrabold tracking-tight">FinPilot déménage</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300">La nouvelle adresse est <b>{NEW_HOST}</b>. Tes données sont rangées dans ce navigateur, avec l'ancienne adresse : elles ne suivent pas toutes seules. Rien n'est effacé ici.</p>

      {done ? (
        <Card title={<span className="flex items-center gap-2"><Check size={18} className="text-emerald-600" />{done === 'account' ? 'Tes données sont dans ton compte' : 'Ton fichier est enregistré'}</span>}>
          <ol className="space-y-3 text-sm">
            <Step n={1}>Ouvre la nouvelle adresse avec le bouton ci-dessous.</Step>
            {done === 'account'
              ? <Step n={2}>Choisis de te connecter, avec <b>{c?.email}</b> et ton mot de passe. Tout revient.</Step>
              : <Step n={2}>Sur l'écran de connexion, touche « Restaurer une sauvegarde », choisis <b>finpilot-demenagement.json</b> et tape son mot de passe.</Step>}
            <Step n={3}>Vérifie tes comptes, puis remets l'app sur ton écran d'accueil et retire l'ancienne icône.</Step>
          </ol>
          <Button variant="primary" className="mt-4 w-full" icon={<ArrowRight size={16} />} onClick={go}>Ouvrir {NEW_HOST}</Button>
        </Card>
      ) : way === 'account' ? (
        <Card title="Emporter mes données" subtitle={`Compte : ${c?.email}`}>
          <p className="text-sm">On envoie d'abord tes dernières modifications dans ton compte.</p>
          <Button variant="primary" className="mt-4 w-full" icon={<RefreshCw size={16} className={busy ? 'animate-spin' : ''} />} disabled={busy} onClick={send}>{busy ? 'Envoi…' : 'Préparer mon déménagement'}</Button>
        </Card>
      ) : (
        <>
          <Card title={way === 'reconnect' ? 'Reconnecte-toi d\'abord' : 'Avec un compte gratuit'} subtitle="Le plus simple : tes données te suivent.">
            <p className="text-sm">{way === 'reconnect' ? 'Ta session est fermée. Reconnecte-toi, puis reviens ici.' : 'Crée ton compte avec ton numéro, puis reviens ici.'}</p>
            <Link to="/parametres?tab=synchro" className="mt-4 flex h-10 w-full items-center justify-center rounded-lg bg-brand-600 text-sm font-semibold text-white dark:bg-brand-500 dark:text-slate-950">{way === 'reconnect' ? 'Me reconnecter' : 'Créer mon compte'}</Link>
          </Card>
          <Card title="Sans compte, avec un fichier">
            <div className="space-y-3">
              <Field label="Mot de passe du fichier (8 caractères au moins)" hint="Note-le : sans lui, le fichier ne s'ouvre pas."><SecretInput value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" /></Field>
              <Button className="w-full" icon={<Download size={16} />} disabled={busy} onClick={file}>{busy ? 'Préparation…' : 'Enregistrer mon fichier'}</Button>
            </div>
          </Card>
        </>
      )}

      <Card title="À refaire une fois à la nouvelle adresse">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
          <li>Le code à 6 chiffres, et le visage ou l'empreinte</li>
          <li>Les notifications</li>
          <li>Les réglages de Pito et la reconnaissance de ta voix</li>
          <li>Ton contact de confiance du mode Sortie. Les enregistrements de sorties restent à l'ancienne adresse.</li>
          {several && <li>Les autres profils de cet appareil : chacun déménage depuis son propre profil</li>}
        </ul>
      </Card>
    </div>
  );
}
