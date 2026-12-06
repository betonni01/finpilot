/** Boîte aux lettres du compte : une paire de clés ECDH P-256. La clé publique est sur le serveur ; la clé privée
 *  reste dans les paramètres chiffrés du compte (synchronisés entre ses appareils). Une invitation est chiffrée pour
 *  la clé publique du destinataire : le serveur ne peut pas la lire. Il ne dit jamais si un numéro est inscrit. */
import { db } from '../db/db';
import { updateSettings } from '../db/repo';
import { api, getConfig } from './sync';

export interface MailboxKey { pub: JsonWebKey; priv: JsonWebKey }
/** Ce qu'une invitation transporte (chiffré). */
export interface Invite {
  v: 1; kind: 'tontine' | 'debt'; id: string; key: string;
  /** place à prendre dans le suivi (participant d'une tontine, ou debtor / creditor) */
  seat: string; title: string; from: string; at: string;
}

const ALG = { name: 'ECDH', namedCurve: 'P-256' } as const;
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pubOnly = (k: JsonWebKey): JsonWebKey => ({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y });

/** Clé de la boîte : créée une fois, gardée dans les paramètres du compte. */
export async function mailboxKey(): Promise<MailboxKey> {
  const s = await db.settings.get('main');
  const have = s?.mailboxKey;
  if (have?.priv?.d && have.pub?.x) return have;
  const pair = await crypto.subtle.generateKey(ALG, true, ['deriveKey']) as CryptoKeyPair;
  const next: MailboxKey = { pub: pubOnly(await crypto.subtle.exportKey('jwk', pair.publicKey)), priv: await crypto.subtle.exportKey('jwk', pair.privateKey) };
  await updateSettings({ mailboxKey: next }, 'Boîte d\'invitations créée');
  return next;
}

/** Publie la clé publique si le serveur ne l'a pas encore (ou en a une autre). Sans compte connecté : rien. */
export async function publishMailboxKey(): Promise<boolean> {
  const c = await getConfig();
  if (!c?.access) return false;
  const k = await mailboxKey();
  const cur = await api('/keys/me/') as { public: JsonWebKey | null };
  if (cur.public?.x === k.pub.x && cur.public?.y === k.pub.y) return true;
  await api('/keys/me/', { method: 'PUT', body: JSON.stringify({ public: JSON.stringify(pubOnly(k.pub)) }) });
  return true;
}

async function aesFor(priv: CryptoKey, pub: CryptoKey, use: KeyUsage) {
  return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, priv, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** Chiffre pour une clé publique : clé éphémère + AES-GCM. */
export async function sealFor(to: JsonWebKey, data: unknown): Promise<string> {
  const pub = await crypto.subtle.importKey('jwk', pubOnly(to), ALG, false, []);
  const eph = await crypto.subtle.generateKey(ALG, true, ['deriveKey']) as CryptoKeyPair;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesFor(eph.privateKey, pub, 'encrypt'), new TextEncoder().encode(JSON.stringify(data)));
  const epk = pubOnly(await crypto.subtle.exportKey('jwk', eph.publicKey));
  return btoa(JSON.stringify({ e: [epk.x, epk.y], i: b64(iv), c: b64(ct) }));
}

export async function openSealed(k: MailboxKey, sealed: string): Promise<unknown> {
  const box = JSON.parse(atob(sealed)) as { e: [string, string]; i: string; c: string };
  const priv = await crypto.subtle.importKey('jwk', k.priv, ALG, false, ['deriveKey']);
  const epk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: box.e[0], y: box.e[1] }, ALG, false, []);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.i) }, await aesFor(priv, epk, 'decrypt'), unb64(box.c));
  return JSON.parse(new TextDecoder().decode(plain));
}

/** Dépose une invitation pour un numéro. Même résultat que le numéro soit inscrit ou non : on ne le sait jamais. */
export async function inviteByPhone(phone: string, invite: Omit<Invite, 'v' | 'at'>) {
  const { public: key } = await api('/directory/lookup/', { method: 'POST', body: JSON.stringify({ phone }) }) as { public: JsonWebKey };
  const sealed = await sealFor(key, { ...invite, v: 1, at: new Date().toISOString() } satisfies Invite);
  await api('/inbox/send/', { method: 'POST', body: JSON.stringify({ phone, sealed }) });
}

const isInvite = (x: unknown): x is Invite => {
  const o = x as Invite;
  return !!o && o.v === 1 && (o.kind === 'tontine' || o.kind === 'debt') && /^[A-Za-z0-9_-]{16,64}$/.test(o.id)
    && /^[A-Za-z0-9_-]{40,64}$/.test(o.key) && typeof o.seat === 'string' && o.seat.length <= 64
    && typeof o.title === 'string' && typeof o.from === 'string';
};

/** Invitations reçues, déchiffrées. Celles qu'on ne peut pas lire (clé changée, contenu faux) sont jetées. */
export async function loadInbox(): Promise<(Invite & { inboxId: number })[]> {
  const c = await getConfig();
  if (!c?.access) return [];
  const k = await mailboxKey();
  const { items } = await api('/inbox/') as { items: { id: number; sealed: string }[] };
  const out: (Invite & { inboxId: number })[] = [];
  for (const it of items) {
    try {
      const inv = await openSealed(k, it.sealed);
      if (isInvite(inv)) { out.push({ ...inv, title: inv.title.slice(0, 80), from: inv.from.slice(0, 60), inboxId: it.id }); continue; }
    } catch { /* illisible */ }
    await dropInvite(it.id).catch(() => {});
  }
  return out;
}

export async function dropInvite(inboxId: number) {
  await api(`/inbox/${inboxId}/`, { method: 'DELETE' });
}
