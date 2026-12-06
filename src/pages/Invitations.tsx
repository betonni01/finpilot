import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HandCoins, Users } from 'lucide-react';
import { Button, Card, Empty, PageHeader, Skeleton, useUI } from '../ui/ui';
import { fmtDate } from '../engine/date';
import { dropInvite, loadInbox, type Invite } from '../sync/mailbox';
import { claimSeat } from '../sync/board';
import { fetchShare } from '../sync/tontine';

type Row = Invite & { inboxId: number };

/** Invitations reçues par numéro de téléphone : on accepte (on prend sa place dans le suivi) ou on refuse. */
export default function Invitations() {
  const ui = useUI();
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const load = () => loadInbox().then(setRows).catch((e) => { setRows([]); setErr((e as Error).message); });
  useEffect(() => { load(); }, []);

  async function accept(r: Row) {
    setBusy(r.inboxId); setErr('');
    try {
      const board = await fetchShare(r.id, r.key);
      if (!board.owner && board.mySeat !== r.seat) await claimSeat(r.id, r.seat);
      await dropInvite(r.inboxId);
      ui.toast(r.kind === 'debt' ? 'Tu suis maintenant cette dette' : 'Tu as rejoint la tontine');
      nav(`/suivi/${r.id}/${r.key}`);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(null); }
  }
  async function refuse(r: Row) {
    setBusy(r.inboxId);
    await dropInvite(r.inboxId).catch(() => {});
    setRows((xs) => (xs ?? []).filter((x) => x.inboxId !== r.inboxId));
    setBusy(null);
  }

  return (
    <div className="anim-page space-y-4">
      <PageHeader title="Invitations" subtitle="Tontines et dettes auxquelles on t'a invité avec ton numéro." />
      {err && <Card><p className="text-sm text-rose-600">{err}</p></Card>}
      {rows === null && <Skeleton rows={3} />}
      {rows?.length === 0 && <Empty title="Aucune invitation" text="Quand quelqu'un t'ajoute à une tontine ou à une dette avec ton numéro vérifié, l'invitation arrive ici." />}
      {rows?.map((r) => (
        <Card key={r.inboxId}>
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{r.kind === 'debt' ? <HandCoins size={18} /> : <Users size={18} />}</div>
            <div className="min-w-0 flex-1">
              <div className="font-bold">{r.title}</div>
              <div className="text-sm text-slate-500">{r.kind === 'debt' ? 'Dette' : 'Tontine ou cotisation'} · de {r.from || 'un membre'} · {fmtDate(r.at.slice(0, 10))}</div>
              <p className="mt-1 text-xs text-slate-500">En acceptant, tu vois le suivi et tu déclares tes propres versements. Seul l'organisateur peut le modifier.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" disabled={busy === r.inboxId} onClick={() => accept(r)}>Accepter</Button>
                <Button variant="ghost" disabled={busy === r.inboxId} onClick={() => refuse(r)}>Refuser</Button>
              </div>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
