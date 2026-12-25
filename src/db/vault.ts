/** Gestion des clés : clé de données (DEK), coffre local protégé par phrase secrète, documents chiffrés. */
import Dexie from 'dexie';
import { db, VAULT_TABLES, nowIso } from './db';
import { b64, deriveKey, getKey, isVaultOn, markRemote, openBytes, randomBytes, sealBytes, setKey, setVaultMode, unb64 } from './secure';
import { rekeyOutings } from './outings';
import type { DocFile } from '../engine/types';

export const KDF_ITER = 600_000;
/** kind : 'code' = code à 6 chiffres, sinon phrase secrète (comptes créés avant la connexion simplifiée). */
export interface VaultMeta { id: 'vault'; salt: string; iter: number; wrapped: string; createdAt: string; kind?: 'code' | 'phrase' }
export interface KeysMeta { id: 'keys'; dek: string }

export type VaultBoot = 'locked' | 'ready' | 'setup' | 'migrate';
const lockListeners = new Set<() => void>();
/** Code ou phrase saisi à l'ouverture, gardé en mémoire seulement (comme la clé elle-même) pour réenvelopper la clé sans le redemander. */
let openedWith: string | null = null;
export async function vaultKind(): Promise<'code' | 'phrase' | null> {
  const v = (await db.meta.get('vault')) as VaultMeta | undefined;
  return v ? (v.kind ?? 'phrase') : null;
}
export function onVaultLock(fn: () => void) { lockListeners.add(fn); return () => { lockListeners.delete(fn); }; }
/** Efface la clé de la mémoire. Les données sur disque restent illisibles tant que la phrase n'est pas ressaisie. */
export function lockVault() {
  setKey(null);
  openedWith = null;
  forgetResume();
  lockListeners.forEach((fn) => fn());
}

/** Au démarrage. La clé n'est jamais écrite en clair : sans coffre, l'application demande une phrase avant d'ouvrir les données. */
export async function initKeys(): Promise<VaultBoot> {
  await db.open();
  const v = (await db.meta.get('vault')) as VaultMeta | undefined;
  if (v) { setVaultMode(true); return getKey() || (await resume()) ? 'ready' : 'locked'; }
  setVaultMode(false);
  const k = (await db.meta.get('keys')) as KeysMeta | undefined;
  if (k?.dek) { setKey(unb64(k.dek)); return 'migrate'; }
  setKey(null);
  return 'setup';
}

export async function wrapKey(pass: string, key: Uint8Array, salt = randomBytes(16), iter = KDF_ITER) {
  const kek = await deriveKey(pass, salt, iter);
  return { salt: b64(salt), iter, wrapped: b64(sealBytes(kek, key)) };
}
export async function unwrapKey(pass: string, w: { salt: string; iter: number; wrapped: string }): Promise<Uint8Array> {
  const kek = await deriveKey(pass, unb64(w.salt), w.iter);
  try { return openBytes(kek, unb64(w.wrapped)); } catch { throw new Error('Phrase secrète incorrecte.'); }
}

const GUARD_ID = 'vault-guard';
interface Guard { id: string; fails: number; until: number }
async function readGuard(): Promise<Guard> {
  return ((await db.meta.get(GUARD_ID)) as Guard | undefined) ?? { id: GUARD_ID, fails: 0, until: 0 };
}
/** Secondes à attendre avant un nouvel essai (survit à un rechargement de la page). */
export async function vaultDelay(): Promise<number> {
  const g = await readGuard();
  return Math.max(0, Math.ceil((g.until - Date.now()) / 1000));
}
/** Comme une banque : 3 erreurs, puis une pause qui double à chaque nouvelle série de 3 (30 s, 1 min, 2 min… 15 min au plus). */
export const VAULT_TRIES = 3;
export function vaultWait(fails: number): number {
  return fails >= VAULT_TRIES ? Math.min(900, 30 * 2 ** (Math.floor(fails / VAULT_TRIES) - 1)) : 0;
}
/** Essais restants avant la prochaine pause. */
export async function triesLeft(): Promise<number> {
  const g = await readGuard();
  return (VAULT_TRIES - (g.fails % VAULT_TRIES)) % VAULT_TRIES;
}
export async function noteVaultFailure(): Promise<number> {
  const g = await readGuard();
  const fails = g.fails + 1;
  const wait = vaultWait(fails);
  await db.meta.put({ id: GUARD_ID, fails, until: Date.now() + wait * 1000 } as Guard);
  return wait;
}
export async function noteVaultSuccess() { await db.meta.delete(GUARD_ID); }

/** Vérifie le code ou la phrase sans rien changer (avant de retirer une protection). Compte les erreurs comme à l'ouverture. */
export async function checkVaultPass(pass: string) {
  const wait = await vaultDelay();
  if (wait > 0) throw new Error(`Trop d'essais. Réessaie dans ${wait} s.`);
  const v = (await db.meta.get('vault')) as VaultMeta | undefined;
  if (!v) return;
  try { await unwrapKey(pass, v); } catch { await noteVaultFailure(); throw new Error('Ce n\'est pas le bon code.'); }
  await noteVaultSuccess();
}

export async function unlockVault(pass: string) {
  const wait = await vaultDelay();
  if (wait > 0) throw new Error(`Trop d'essais. Réessaie dans ${wait} s.`);
  const v = (await db.meta.get('vault')) as VaultMeta | undefined;
  if (!v) throw new Error('Aucun coffre sur cet appareil.');
  try {
    setKey(await unwrapKey(pass, v));
  } catch (e) {
    await noteVaultFailure();
    throw e;
  }
  setVaultMode(true);
  openedWith = pass;
  await noteVaultSuccess();
  await keepResume(true);
}

export function checkCode(p: string): string | null {
  if (!/^\d{6}$/.test(p)) return 'Le code doit contenir 6 chiffres.';
  if (/^(\d)\1{5}$/.test(p) || '0123456789012'.includes(p) || '9876543210987'.includes(p)) return 'Code trop facile à deviner. Évite 111111 ou 123456.';
  return null;
}

export function checkPassphrase(p: string): string | null {
  if (p.length < 10) return 'La phrase secrète doit contenir au moins 10 caractères.';
  if (!/\s|[^a-zA-Z]/.test(p)) return 'Ajoute des chiffres, des symboles ou plusieurs mots.';
  return null;
}

/** Réécrit toutes les tables avec le mode/la clé voulus, sans rien marquer pour la synchro. */
async function rewriteAll(mode: { vault: boolean; key: Uint8Array }) {
  const tables = VAULT_TABLES.map((t) => db.table(t));
  // 1. lire en clair avec l'état actuel
  const data: Record<string, unknown[]> = {};
  for (const t of tables) data[t.name] = await t.toArray();
  // 2. documents : (dé)chiffrer les contenus hors transaction
  const docs = data.docs as DocFile[];
  for (const d of docs) {
    const plain = await readDocBytes(d);
    d.blob = new Blob([(mode.vault ? sealBytes(mode.key, plain) : plain) as BlobPart], { type: mode.vault ? 'application/octet-stream' : d.mime });
    d.blobEnc = mode.vault;
  }
  // 3. basculer et réécrire
  setKey(mode.key);
  setVaultMode(mode.vault);
  await db.transaction('rw', tables, async () => {
    markRemote(Dexie.currentTransaction?.idbtrans);
    for (const t of tables) { await t.clear(); await t.bulkPut(data[t.name]); }
  });
}

export async function enableVault(pass: string, kind: 'code' | 'phrase' = 'phrase') {
  const err = kind === 'code' ? checkCode(pass) : checkPassphrase(pass);
  if (err) throw new Error(err);
  const key = getKey() ?? randomBytes(32);
  const w = await wrapKey(pass, key);
  await rewriteAll({ vault: true, key });
  await db.meta.put({ id: 'vault', ...w, createdAt: nowIso(), kind } as VaultMeta);
  openedWith = pass;
  await db.meta.delete('keys');
  await db.audit.add({ at: nowIso(), entity: 'system', entityId: 'vault', action: 'create', summary: 'Protection de tes données activée' });
}

export async function disableVault(_pass: string): Promise<never> {
  throw new Error('Le coffre ne peut pas être désactivé : les données restent chiffrées sur cet appareil.');
}

export async function changeVaultPass(oldPass: string, newPass: string, kind?: 'code' | 'phrase') {
  const v = (await db.meta.get('vault')) as VaultMeta;
  const k = kind ?? v.kind ?? 'phrase';
  const err = k === 'code' ? checkCode(newPass) : checkPassphrase(newPass);
  if (err) throw new Error(err);
  const key = await unwrapKey(oldPass, v);
  await db.meta.put({ ...v, ...(await wrapKey(newPass, key)), kind: k });
  openedWith = newPass;
}

/** Remplace la clé de données (rejoindre un compte de synchro existant). Avec le coffre, sa phrase secrète est requise pour réenvelopper la clé. */
export async function adoptKey(key: Uint8Array, vaultPass?: string) {
  const cur = getKey();
  if (cur && b64(cur) === b64(key)) return;
  if (isVaultOn()) {
    const v = (await db.meta.get('vault')) as VaultMeta;
    vaultPass = vaultPass ?? openedWith ?? undefined;
    if (!vaultPass) throw new Error('Rouvre FinPilot avec ton code, puis réessaie.');
    await unwrapKey(vaultPass, v); // vérifie la phrase avant toute réécriture
    const w = await wrapKey(vaultPass, key);
    await rekeyOutings(cur, key).catch(() => {});
    await rewriteAll({ vault: true, key });
    await db.meta.put({ ...v, ...w });
    // La reprise gardait l'ancienne clé : au rechargement, « aes-gcm: invalid tag » et l'app restait bloquée.
    await keepResume(true);
  } else {
    throw new Error('Active d\'abord le coffre : la clé ne peut pas être enregistrée en clair.');
  }
}

// ---------------------------------------------------------------- documents
export async function readDocBytes(d: Pick<DocFile, 'blob' | 'blobEnc'>): Promise<Uint8Array> {
  const raw = new Uint8Array(await d.blob.arrayBuffer());
  if (!d.blobEnc) return raw;
  const k = getKey();
  if (!k) throw new Error('Coffre verrouillé');
  return openBytes(k, raw);
}
/** Contenu lisible d'un document (déchiffré si nécessaire). */
export async function docBlob(d: Pick<DocFile, 'blob' | 'blobEnc' | 'mime'>): Promise<Blob> {
  if (!d.blobEnc) return d.blob;
  return new Blob([(await readDocBytes(d)) as BlobPart], { type: d.mime });
}
/** Prépare un contenu à stocker selon le mode courant. */
export async function storeBlob(bytes: Uint8Array, mime: string): Promise<{ blob: Blob; blobEnc: boolean }> {
  const k = getKey();
  if (isVaultOn() && k) return { blob: new Blob([sealBytes(k, bytes) as BlobPart], { type: 'application/octet-stream' }), blobEnc: true };
  return { blob: new Blob([bytes as BlobPart], { type: mime }), blobEnc: false };
}

// ---------------------------------------------------------------- reprise après un rechargement
/*
 * Recharger l'app (ou la rouvrir peu après) ne doit pas compter comme un verrouillage : le délai
 * « Verrouillage automatique » s'applique. La clé est gardée chiffrée par une clé AES que le
 * navigateur crée non exportable (son contenu ne peut pas être lu, même par l'app), avec une date
 * limite repoussée à chaque geste. Passé ce délai, ou au verrouillage, tout est effacé.
 */
const RESUME_ID = 'vault-resume';
interface Resume { id: string; kek: CryptoKey; iv: Uint8Array; data: ArrayBuffer; until: number; wrapped?: string }
let resumeMs = 5 * 60_000;
let lastWrite = 0;
async function readResume() { return (await db.meta.get(RESUME_ID)) as Resume | undefined; }
function forgetResume() { lastWrite = 0; db.meta.delete(RESUME_ID).catch(() => {}); }

/** Délai de reprise = délai de verrouillage automatique (minutes). */
export function setResumeMinutes(mins: number) { resumeMs = Math.max(1, mins || 5) * 60_000; }

/** Garde (ou repousse) la reprise. Écrit au plus une fois toutes les 20 s. */
export async function keepResume(force = false) {
  const key = getKey();
  if (!key || typeof crypto?.subtle === 'undefined') return;
  const now = Date.now();
  if (!force && now - lastWrite < 20_000) return;
  lastWrite = now;
  try {
    const cur = await readResume();
    if (cur && !force) { await db.meta.put({ ...cur, until: now + resumeMs } as Resume); return; }
    const kek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, key as BufferSource);
    // Empreinte du coffre : si la clé change ensuite (connexion à un compte), l'ancienne reprise ne sert plus.
    const wrapped = ((await db.meta.get('vault')) as VaultMeta | undefined)?.wrapped;
    await db.meta.put({ id: RESUME_ID, kek, iv, data, until: now + resumeMs, wrapped } as Resume);
  } catch { /* navigateur sans stockage de clés : on redemandera le code */ }
}

/** Au démarrage : rouvre sans code si le délai n'est pas passé. */
async function resume(): Promise<boolean> {
  try {
    const r = await readResume();
    if (!r) return false;
    if (!(r.until > Date.now()) || !(r.kek instanceof CryptoKey)) { forgetResume(); return false; }
    const v = (await db.meta.get('vault')) as VaultMeta | undefined;
    if (!v || r.wrapped !== v.wrapped) { forgetResume(); return false; } // clé changée depuis : on redemande le code
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv as BufferSource }, r.kek, r.data);
    setKey(new Uint8Array(plain));
    await keepResume(true);
    return true;
  } catch { forgetResume(); return false; }
}
