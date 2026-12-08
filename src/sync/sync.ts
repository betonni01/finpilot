/**
 * Synchronisation multiappareil chiffrée de bout en bout.
 * Chaque enregistrement est chiffré avec la clé de données (connue des seuls appareils de l'utilisateur)
 * avant d'être envoyé. Résolution des conflits : la modification la plus récente l'emporte, enregistrement par enregistrement.
 */
import Dexie from 'dexie';
import { db, DATA_TABLES, nowIso, uid, type MetaRow } from '../db/db';
import { b64, getKey, markRemote, openText, sealText, unb64 } from '../db/secure';
import { adoptKey, readDocBytes, storeBlob, unwrapKey, wrapKey } from '../db/vault';
import { activeProfile, updateProfile } from '../db/profiles';
import { authSecret, normalizeLogin } from './identity';

export const SYNC_TABLES = [...DATA_TABLES, 'docs'] as const;
export interface SyncConfig extends MetaRow {
  id: 'sync'; server: string; email: string; access?: string; refresh?: string; lastSeq: number; device: string;
  enabled: boolean; lastSyncAt?: string | null; lastError?: string | null; autoMin: number; push?: boolean; detailedReminders?: boolean; tokensEnc?: boolean;
  stats?: { sent: number; received: number; conflicts: number }; isStaff?: boolean;
  /** Dernière formule connue (copie de /billing/me/ access), pour travailler hors ligne. */
  /** until : fin des droits (délai de grâce compris), pour couper la formule même hors ligne. */
  plan?: { code: string; name: string; status: string; features: string[]; limits: Record<string, number>; at: string; until?: string | null };
}

/** Adresse de l'API. En production (Firebase) elle est figée à la construction ; en local, c'est l'origine (le proxy Vite relaie /api). */
export const defaultServer = () => {
  const configured = (import.meta.env.VITE_FINPILOT_API as string | undefined)?.replace(/\/$/, '');
  if (configured) return configured;
  return typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : '';
};
async function readRaw(): Promise<SyncConfig | undefined> { return (await db.meta.get('sync')) as SyncConfig | undefined; }
/** Config lisible. Les jetons de session restent chiffrés sur le disque et ne sont déchiffrés qu'en mémoire, coffre ouvert. */
export async function getConfig(): Promise<SyncConfig | undefined> {
  const raw = await readRaw();
  if (!raw) return;
  if (!raw.tokensEnc) return raw;
  const key = getKey();
  if (!key) return { ...raw, access: undefined, refresh: undefined };
  try {
    return { ...raw, tokensEnc: false, access: raw.access ? openText(key, raw.access) : undefined, refresh: raw.refresh ? openText(key, raw.refresh) : undefined };
  } catch { return { ...raw, access: undefined, refresh: undefined }; }
}
export async function updateSyncConfig(p: Partial<SyncConfig>) {
  const cur = (await getConfig()) ?? ({ id: 'sync', server: defaultServer(), email: '', lastSeq: 0, device: uid(), enabled: false, autoMin: 5 } as SyncConfig);
  const next = { ...cur, ...p, tokensEnc: false } as SyncConfig;
  const key = getKey();
  const stored: SyncConfig = { ...next };
  if (key && (next.access || next.refresh)) {
    stored.tokensEnc = true;
    if (next.access) stored.access = sealText(key, next.access);
    if (next.refresh) stored.refresh = sealText(key, next.refresh);
  }
  await db.meta.put(stored);
  listeners.forEach((l) => l(next));
  return next;
}
const setConfig = updateSyncConfig;
type Listener = (c: SyncConfig) => void;
const listeners = new Set<Listener>();
export function onConfig(l: Listener) { listeners.add(l); return () => listeners.delete(l); }

// ------------------------------------------------------------------ HTTP
export class ApiError extends Error { constructor(msg: string, public status: number, public data: Record<string, unknown> = {}) { super(msg); } }
/** Requêtes lentes en cours : au-delà de 5 s, l'écran dit que le serveur se réveille au lieu de rester muet. */
let slow = 0;
const SLOW_EVENT = 'finpilot-slow-server';
export const slowRequests = () => slow;
export const onSlowServer = (fn: (n: number) => void) => {
  const h = () => fn(slow);
  window.addEventListener(SLOW_EVENT, h);
  return () => window.removeEventListener(SLOW_EVENT, h);
};
async function raw(server: string, path: string, init: RequestInit = {}, token?: string) {
  let res: Response;
  let late = false;
  const timer = window.setTimeout(() => { late = true; slow += 1; window.dispatchEvent(new Event(SLOW_EVENT)); }, 5000);
  try {
    // Un envoi de fichiers (FormData) fixe lui-même son type.
    const json: Record<string, string> = init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
    res = await fetch(`${server.replace(/\/$/, '')}/api${path}`, { ...init, headers: { ...json, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...((init.headers as Record<string, string>) ?? {}) } });
  } catch { throw new ApiError('Pas de connexion au serveur. Vérifie ta connexion internet, puis réessaie.', 0); }
  finally {
    window.clearTimeout(timer);
    if (late) { slow -= 1; window.dispatchEvent(new Event(SLOW_EVENT)); }
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(data.detail || (res.status === 401 ? 'Session expirée, reconnecte-toi.' : `Erreur serveur (${res.status})`), res.status, data);
  return data;
}
/**
 * Renouvelle le jeton d'accès une seule fois pour toutes les requêtes en cours.
 * Le serveur invalide un jeton de renouvellement dès qu'il a servi : plusieurs renouvellements
 * en même temps (écran qui charge 3 choses à la fois, deux onglets) faisaient échouer les suivants
 * et déconnectaient la personne alors qu'elle était bien connectée.
 */
let refreshing: Promise<string> | null = null;
function renewAccess(used: string): Promise<string> {
  if (!refreshing) {
    refreshing = (async () => {
      const c = await getConfig();
      if (!c?.refresh) throw new ApiError('Session expirée, reconnecte-toi.', 401);
      // Une autre requête (ou un autre onglet) a déjà renouvelé la session.
      if (c.access && c.access !== used) return c.access;
      try {
        const t = await raw(c.server, '/auth/token/refresh/', { method: 'POST', body: JSON.stringify({ refresh: c.refresh }) });
        await setConfig({ access: t.access, refresh: t.refresh ?? c.refresh });
        return t.access as string;
      } catch (err) {
        const now = await getConfig();
        if (now?.access && now.access !== c.access) return now.access; // renouvelée ailleurs entre-temps
        if (err instanceof ApiError && (err.status === 401 || err.status === 400)) {
          await setConfig({ access: undefined, refresh: undefined, lastError: 'Session expirée, reconnecte-toi.' });
        }
        throw err; // coupure réseau : on garde la session
      }
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
}
export async function api(path: string, init: RequestInit = {}) {
  const c = await getConfig();
  if (!c?.access) throw new ApiError('Non connecté', 401);
  try { return await raw(c.server, path, init, c.access); }
  catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401 || !c.refresh) throw e;
    return raw(c.server, path, init, await renewAccess(c.access));
  }
}

/** Un fichier privé du compte (pièce jointe d'une demande au service client). */
export async function apiBlob(path: string): Promise<Blob> {
  const c = await getConfig();
  if (!c?.access) throw new ApiError('Non connecté', 401);
  const get = (token: string) => fetch(`${c.server.replace(/\/$/, '')}/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  let res = await get(c.access);
  if (res.status === 401 && c.refresh) res = await get(await renewAccess(c.access));
  if (!res.ok) throw new ApiError('Fichier indisponible', res.status);
  return res.blob();
}

// ------------------------------------------------------------------ connexion
/** La clé du compte n'a pas été ouverte par ce mot de passe (ancien compte avec phrase, ou mot de passe réinitialisé). */
export class KeyMismatch extends Error { constructor() { super('Ce mot de passe n\'ouvre pas les données de ce compte.'); } }

export interface ConnectOpts {
  server: string; login: string; password: string; create: boolean; mode?: 'replace' | 'merge'; invite?: string;
  /** Ancien mot de passe ou ancienne phrase de chiffrement, si le mot de passe actuel n'ouvre pas la clé. */
  oldSecret?: string;
  /** Mot de passe oublié : on repart des données de cet appareil (les données du serveur sont effacées). */
  restart?: boolean;
}

/** Identifiant de ce téléphone (tiré au hasard une fois) : le serveur reconnaît un appareil déjà utilisé. */
export function deviceId(): string {
  const K = 'finpilot-device';
  try {
    let v = localStorage.getItem(K);
    if (!v) { v = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '') + '-' + Math.random().toString(36).slice(2, 10); localStorage.setItem(K, v); }
    return v;
  } catch { return ''; }
}

async function login(server: string, id: string, password: string) {
  const secret = await authSecret(password, id);
  try {
    return await raw(server, '/auth/token/', { method: 'POST', body: JSON.stringify({ username: id, password: secret, device: deviceId() }) });
  } catch (e) {
    // Seul un compte créé avant la connexion simplifiée (le serveur le signale) reçoit le mot de passe tel quel, une seule fois.
    if (!(e instanceof ApiError) || e.status !== 401 || !e.data.legacy) throw e;
    // Compte créé avant la connexion simplifiée : le serveur connaît encore le mot de passe lui-même. On le remplace par le dérivé.
    const old = await raw(server, '/auth/token/', { method: 'POST', body: JSON.stringify({ username: id, password, device: deviceId() }) }).catch(() => { throw e; });
    await raw(server, '/auth/password/', { method: 'POST', body: JSON.stringify({ old_password: password, new_password: secret }) }, old.access);
    return raw(server, '/auth/token/', { method: 'POST', body: JSON.stringify({ username: id, password: secret, device: deviceId() }) });
  }
}

export async function connect(o: ConnectOpts): Promise<'new' | 'joined'> {
  const server = o.server.replace(/\/$/, '');
  const id = normalizeLogin(o.login);
  const tokens = o.create
    ? await raw(server, '/auth/register/', { method: 'POST', body: JSON.stringify({ email: id, password: await authSecret(o.password, id), invite: o.invite ?? '', device: deviceId() }) })
    : await login(server, id, o.password);
  const prev = await getConfig();
  // la synchro automatique reste coupée tant que la clé n'est pas en place
  await setConfig({ server, email: id, access: tokens.access, refresh: tokens.refresh, lastSeq: 0, enabled: false, lastError: null, device: prev?.device ?? uid() });
  try { updateProfile(activeProfile().id, { email: id }); } catch { /* registre indisponible */ }
  const me = await api('/auth/me/').catch(() => null);
  if (me) await setConfig({ isStaff: !!me.is_staff });
  const info = await api('/sync/keyinfo/');
  const key = getKey();
  if (!info.has_key || o.restart) {
    if (!key) throw new Error('Clé locale indisponible.');
    const proof = await authSecret(o.password, id);
    if (o.restart) await api('/sync/reset/', { method: 'POST', body: JSON.stringify({ forget_key: true, proof }) });
    await api('/sync/keyinfo/', { method: 'PUT', body: JSON.stringify({ ...(await wrapKey(o.password, key)), replace: true, proof }) });
    await markAllDirty();
    await setConfig({ enabled: true });
    await syncNow();
    return 'new';
  }
  let serverKey: Uint8Array;
  try { serverKey = await unwrapKey(o.password, info); }
  catch {
    if (!o.oldSecret) throw new KeyMismatch();
    serverKey = await unwrapKey(o.oldSecret, info).catch(() => { throw new Error('Ancien mot de passe ou ancienne phrase incorrect.'); });
    // désormais, le mot de passe seul ouvre la clé
    await api('/sync/keyinfo/', { method: 'PUT', body: JSON.stringify({ ...(await wrapKey(o.password, serverKey)), replace: true, proof: await authSecret(o.password, id) }) });
  }
  const mode = o.mode ?? ((await hasLocalData()) ? 'merge' : 'replace');
  await adoptKey(serverKey);
  // Les jetons étaient chiffrés avec l'ancienne clé de ce téléphone : on les réenregistre avec la clé du compte.
  await setConfig({ access: tokens.access, refresh: tokens.refresh });
  if (mode === 'replace') {
    const tables = SYNC_TABLES.map((t) => db.table(t));
    await db.transaction('rw', tables, async () => { markRemote(Dexie.currentTransaction?.idbtrans); for (const t of tables) await t.clear(); });
    await db.outbox.clear();
  } else await markAllDirty();
  await setConfig({ enabled: true });
  await syncNow();
  return 'joined';
}

/** Des opérations, comptes ou objectifs saisis sur cet appareil (les réglages ne comptent pas). */
async function hasLocalData() {
  for (const t of ['txs', 'accounts', 'goals']) {
    try { if (await db.table(t).count()) return true; } catch { /* table absente */ }
  }
  return false;
}

/** Change le mot de passe du compte et réenveloppe la clé des données avec le nouveau. */
export async function changePassword(oldPassword: string, newPassword: string) {
  const c = await getConfig();
  if (!c?.access) throw new ApiError('Non connecté', 401);
  const id = c.email;
  const key = getKey();
  if (!key) throw new Error('Clé locale indisponible.');
  const info = await api('/sync/keyinfo/');
  if (info.has_key) await unwrapKey(oldPassword, info).catch(() => { throw new Error('Mot de passe actuel incorrect.'); });
  await api('/auth/password/', { method: 'POST', body: JSON.stringify({ old_password: await authSecret(oldPassword, id), new_password: await authSecret(newPassword, id) }) });
  const t = await raw(c.server, '/auth/token/', { method: 'POST', body: JSON.stringify({ username: id, password: await authSecret(newPassword, id), device: deviceId() }) });
  await setConfig({ access: t.access, refresh: t.refresh });
  await api('/sync/keyinfo/', { method: 'PUT', body: JSON.stringify({ ...(await wrapKey(newPassword, key)), replace: true, proof: await authSecret(newPassword, id) }) });
}

/** Dérivé à envoyer quand le serveur demande le mot de passe (suppression du compte…). */
export async function passwordProof(password: string) {
  const c = await getConfig();
  return authSecret(password, c?.email ?? '');
}

export async function disconnect(everywhere = false) {
  if (everywhere) await api('/auth/logout-all/', { method: 'POST' }).catch(() => {});
  await setConfig({ access: undefined, refresh: undefined, enabled: false, push: false });
  try { updateProfile(activeProfile().id, { email: null }); } catch { /* */ }
}

/** Marque toutes les données locales à envoyer. Horodatage minimal : en cas de doublon, la version du serveur l'emporte. */
export async function markAllDirty() {
  for (const t of SYNC_TABLES) {
    const keys = await db.table(t).toCollection().primaryKeys();
    const rows = keys.map((key) => ({ k: `${t}|${String(key)}`, table: t, key: String(key), deleted: false, ts: 1 }));
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const existing = new Set((await db.outbox.bulkGet(chunk.map((r) => r.k))).filter(Boolean).map((r) => r!.k));
      await db.outbox.bulkPut(chunk.filter((r) => !existing.has(r.k)));
    }
  }
}

// ------------------------------------------------------------------ cycle de synchro
let running: Promise<SyncConfig | undefined> | null = null;
export function syncNow() { if (!running) running = doSync().finally(() => { running = null; }); return running; }

async function encodeRow(table: string, row: Record<string, unknown>) {
  const key = getKey()!;
  if (table === 'docs') {
    const bytes = await readDocBytes(row as never);
    const { blob: _b, blobEnc: _e, ...rest } = row;
    return sealText(key, JSON.stringify({ ...rest, __blob: b64(bytes) }));
  }
  return sealText(key, JSON.stringify(row));
}
async function decodeRow(table: string, payload: string) {
  const row = JSON.parse(openText(getKey()!, payload)) as Record<string, unknown>;
  if (table === 'docs' && typeof row.__blob === 'string') {
    const stored = await storeBlob(unb64(row.__blob as string), String(row.mime ?? 'application/octet-stream'));
    delete row.__blob;
    Object.assign(row, stored);
  }
  return row;
}
interface Remote { table: string; key: string; seq: number; updated_at: number; deleted: boolean; payload: string; device?: string }

async function applyRemote(records: Remote[], myDevice: string, skipOwn = true): Promise<number> {
  const todo = records.filter((r) => (SYNC_TABLES as readonly string[]).includes(r.table) && (!skipOwn || r.device !== myDevice));
  if (!todo.length) return 0;
  const pending = new Map((await db.outbox.bulkGet(todo.map((r) => `${r.table}|${r.key}`))).filter(Boolean).map((o) => [o!.k, o!]));
  const ready: { r: Remote; row?: Record<string, unknown> }[] = [];
  for (const r of todo) {
    const local = pending.get(`${r.table}|${r.key}`);
    if (local && local.ts > r.updated_at) continue; // modification locale plus récente : elle sera envoyée
    ready.push({ r, row: r.deleted ? undefined : await decodeRow(r.table, r.payload) });
  }
  const tables = [...new Set(ready.map((x) => x.r.table))].map((t) => db.table(t));
  if (!tables.length) return 0;
  await db.transaction('rw', [...tables, db.outbox], async () => {
    markRemote(Dexie.currentTransaction?.idbtrans);
    for (const { r, row } of ready) {
      const t = db.table(r.table);
      if (r.deleted) await t.delete(r.key);
      else await t.put(row);
      await db.outbox.delete(`${r.table}|${r.key}`);
    }
  });
  return ready.length;
}

async function doSync(): Promise<SyncConfig | undefined> {
  let c = await getConfig();
  if (!c?.enabled || !c.access || !getKey()) return c;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return setConfig({ lastError: 'Hors ligne : synchronisation en attente.' });
  let sent = 0, received = 0, conflicts = 0;
  try {
    // 1. envoi
    for (let guard = 0; guard < 200; guard++) {
      const batch = await db.outbox.orderBy('ts').limit(150).toArray();
      if (!batch.length) break;
      const records: Record<string, unknown>[] = [];
      let size = 0;
      for (const o of batch) {
        const row = o.deleted ? undefined : await db.table(o.table).get(o.key);
        const payload = row ? await encodeRow(o.table, row) : '';
        size += payload.length;
        records.push({ table: o.table, key: o.key, updated_at: o.ts, deleted: !row, payload });
        if (size > 8_000_000) break;
      }
      const res = await api('/sync/push/', { method: 'POST', body: JSON.stringify({ device: c.device, records }) });
      const sentKeys = records.map((r) => `${r.table}|${r.key}`);
      const sentTs = new Map(batch.map((o) => [o.k, o.ts]));
      await db.transaction('rw', db.outbox, async () => {
        for (const k of sentKeys) { const cur = await db.outbox.get(k); if (cur && cur.ts === sentTs.get(k)) await db.outbox.delete(k); }
      });
      sent += res.accepted.length;
      if (res.conflicts.length) { conflicts += res.conflicts.length; await applyRemote(res.conflicts, c.device, false); }
    }
    // 2. réception
    for (let guard = 0; guard < 500; guard++) {
      c = (await getConfig())!;
      const res = await api(`/sync/pull/?since=${c.lastSeq}`);
      received += await applyRemote(res.records, c.device);
      await setConfig({ lastSeq: res.last_seq });
      if (!res.has_more) break;
    }
    if (sent || received || conflicts) await db.audit.add({ at: nowIso(), entity: 'system', entityId: 'sync', action: 'update', summary: `Sauvegarde en ligne : ${sent} élément(s) envoyé(s), ${received} reçu(s) d'un autre appareil${conflicts ? `, ${conflicts} modifiée(s) des deux côtés (la plus récente est gardée)` : ''}` });
    const next = await setConfig({ lastSyncAt: nowIso(), lastError: null, stats: { sent, received, conflicts } });
    if (next.push) import('./push').then((m) => m.scheduleReminders()).catch(() => {});
    return next;
  } catch (e) {
    return setConfig({ lastError: (e as Error).message });
  }
}

export async function pendingCount() { return db.outbox.count(); }

// ------------------------------------------------------------------ informations serveur et mot de passe oublié
export interface ServerInfo { status: string; push: boolean; registration: 'open' | 'invite' | 'closed'; first_user: boolean; password_reset_email: boolean; support_email?: string; support_whatsapp?: string }
export async function serverInfo(server: string): Promise<ServerInfo> { return raw(server, '/health/'); }
export interface LegalText { kind: 'terms' | 'privacy'; version: string; published_at: string; body: string }
export async function legalText(server: string, kind: LegalText['kind']): Promise<LegalText> { return raw(server, `/legal/${kind}/`); }
export async function requestPasswordReset(server: string, email: string): Promise<{ email_enabled: boolean }> {
  return raw(server, '/auth/password-reset/', { method: 'POST', body: JSON.stringify({ email: normalizeLogin(email) }) });
}
export async function confirmPasswordReset(server: string, email: string, code: string, newPassword: string) {
  const id = normalizeLogin(email);
  return raw(server, '/auth/password-reset/confirm/', { method: 'POST', body: JSON.stringify({ email: id, code, new_password: await authSecret(newPassword, id) }) });
}
export async function refreshMe() {
  const me = await api('/auth/me/');
  await setConfig({ isStaff: !!me.is_staff });
  return me as { email: string; is_staff: boolean; usage_bytes: number; quota_bytes: number; records: number; date_joined: string };
}
