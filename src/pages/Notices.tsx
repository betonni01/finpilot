import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell } from 'lucide-react';
import { db } from '../db/db';
import { listNotices, markNotice, type Notice } from '../sync/board';
import { loadFollows } from '../sync/tontine';

/** Cloche du compte. Le texte vient du serveur et ne contient pas de montant. */
export function NoticeBell({ up = false }: { up?: boolean }) {
  const nav = useNavigate();
  const sync = useLiveQuery(() => db.meta.get('sync'), []);
  const connected = !!(sync as { access?: string } | undefined)?.access;
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Notice[]>([]);
  useEffect(() => {
    if (!connected) { setRows([]); return; }
    let stop = false;
    const tick = () => listNotices().then((n) => { if (!stop) setRows(n); }).catch(() => {});
    tick();
    const t = window.setInterval(tick, 45000);
    return () => { stop = true; window.clearInterval(t); };
  }, [connected]);
  if (!connected) return null;
  const unread = rows.filter((r) => !r.readAt).length;
  async function openOne(n: Notice) {
    await markNotice(n.id).catch(() => {});
    setRows((list) => list.map((r) => r.id === n.id ? { ...r, readAt: r.readAt ?? new Date().toISOString() } : r));
    setOpen(false);
    if (n.path !== '/dettes' && n.path !== '/cotisations') { nav(n.path); return; }
    const follows = await loadFollows(n.path === '/dettes' ? 'debt-follows' : 'tontine-follows').catch(() => []);
    const hit = follows.find((f) => f.id === n.boardId);
    if (hit) nav(`/suivi/${hit.id}/${hit.key}`);
    else nav(n.path === '/dettes' ? `/dettes?d=${n.boardId}` : `/cotisations?t=${n.boardId}`);
  }
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${up ? `hover:bg-slate-100 dark:hover:bg-slate-800 ${unread > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}` : 'text-white hover:bg-white/10'}`} aria-label={unread > 0 ? `Notifications, ${unread} non lue${unread > 1 ? 's' : ''}` : 'Notifications'}>
        {/* Une notification non lue : la cloche se remplit et porte le nombre sur une pastille rouge. */}
        <span className="relative flex">
          <Bell size={18} fill={unread > 0 ? 'currentColor' : 'none'} />
          {unread > 0 && <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white dark:ring-panel">{unread > 9 ? '9+' : unread}</span>}
        </span>
        <span className="hidden lg:inline">Notifications</span>
      </button>
      {open && up && (
        <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
          {!rows.length && <li className="px-2 py-2 text-xs text-slate-500">Aucune notification.</li>}
          {rows.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => openOne(n)} className={`w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 ${n.readAt ? 'text-slate-500' : 'text-slate-800 dark:text-slate-100'}`}>
                <div className="font-medium">{n.title}</div>
                <div>{n.body}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !up && (
        <div className={`absolute z-50 w-72 rounded-xl bg-white p-2 shadow-lg ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700 ${up ? 'bottom-full left-0 mb-2' : 'right-0 top-full mt-2'}`}>
          {!rows.length && <p className="px-2 py-3 text-sm text-slate-500">Aucune notification.</p>}
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {rows.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => openOne(n)} className={`w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800 ${n.readAt ? 'text-slate-500' : 'text-slate-800 dark:text-slate-100'}`}>
                  <div className="font-medium">{n.title}</div>
                  <div className="text-xs">{n.body}</div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
