/** Signatures et notifications. Le serveur stocke une empreinte, jamais le montant. */
import { api } from './sync';

export interface Sig {
  kind: 'payment' | 'month' | 'repayment' | 'declared';
  ref: string;
  role: 'payer' | 'organizer' | 'debtor' | 'creditor';
  email: string;
  digest: string;
  signedAt: string;
  /** détail chiffré avec la clé du lien */
  sealed?: string | null;
}
export interface Claim { seat: string; email: string }
export interface BoardInfo {
  payload: string;
  updatedAt: string;
  owner: boolean;
  ownerSeat: string;
  mySeat: string | null;
  claims: Claim[];
}
export interface Notice {
  id: number;
  boardId: string;
  title: string;
  body: string;
  path: string;
  createdAt: string;
  readAt: string | null;
}

const published = new Set<(id: string) => void>();
export function onSharePublished(fn: (id: string) => void) {
  published.add(fn);
  return () => { published.delete(fn); };
}
export function emitSharePublished(id: string) {
  published.forEach((fn) => fn(id));
}

export async function readBoard(id: string): Promise<BoardInfo> {
  const r = await api(`/shares/${id}/`) as {
    payload: string; updated_at: string; owner?: boolean; owner_seat?: string; my_seat?: string | null;
    claims?: { seat: string; email: string }[];
  };
  return {
    payload: r.payload, updatedAt: r.updated_at, owner: !!r.owner,
    ownerSeat: r.owner_seat || 'organizer', mySeat: r.my_seat ?? null, claims: r.claims ?? [],
  };
}

export async function listSignatures(id: string): Promise<Sig[]> {
  const r = await api(`/shares/${id}/signatures/`) as { signatures: { kind: Sig['kind']; ref: string; role: Sig['role']; email: string; digest: string; signed_at: string; sealed?: string | null }[] };
  return r.signatures.map((s) => ({ kind: s.kind, ref: s.ref, role: s.role, email: s.email, digest: s.digest, signedAt: s.signed_at, sealed: s.sealed ?? null }));
}

export async function signLine(id: string, body: { kind: Sig['kind']; ref: string; role: Sig['role']; digest: string; sealed?: string }) {
  await api(`/shares/${id}/signatures/`, { method: 'POST', body: JSON.stringify(body) });
}

export async function claimSeat(id: string, seat: string) {
  await api(`/shares/${id}/claim/`, { method: 'POST', body: JSON.stringify({ seat }) });
}

export async function releaseSeat(id: string, seat: string) {
  await api(`/shares/${id}/claim/`, { method: 'DELETE', body: JSON.stringify({ seat }) });
}

export async function watchBoard(id: string) {
  await api(`/shares/${id}/watch/`, { method: 'POST', body: '{}' });
}

export async function notifyBoard(id: string, note: { title: string; body: string; path: '/cotisations' | '/dettes' }) {
  await api(`/shares/${id}/notify/`, { method: 'POST', body: JSON.stringify(note) });
}

let keyDone = false;
export async function listNotices(): Promise<Notice[]> {
  // Une fois par session : la boîte d'invitations du compte a sa clé publique sur le serveur.
  if (!keyDone) { keyDone = true; import('./mailbox').then((m) => m.publishMailboxKey()).catch(() => { keyDone = false; }); }
  const r = await api('/notices/') as { notices: { id: number; board_id: string; title: string; body: string; path: string; created_at: string; read_at: string | null }[] };
  return r.notices.map((n) => ({ id: n.id, boardId: n.board_id, title: n.title, body: n.body, path: n.path, createdAt: n.created_at, readAt: n.read_at }));
}

export async function markNotice(id: number) {
  await api(`/notices/${id}/read/`, { method: 'POST', body: '{}' });
}

// ------------------------------------------------------------------ paiement direct déclaré
/** Ce que le membre déclare avoir envoyé au numéro de la cotisation (chiffré avec la clé du lien). */
export interface Declared { amount: number; operator: string; momoRef?: string; at: string; name?: string }
export interface DeclaredAnswer { ok: boolean; at: string }
export const declRef = (pid: string, period: string) => `${pid}|${period}|d`;
export function parseDeclRef(ref: string): { pid: string; period: string } | null {
  const m = ref.match(/^([^|]+)\|(\d{4}-\d{2}-\d{2})\|d$/);
  return m ? { pid: m[1], period: m[2] } : null;
}
