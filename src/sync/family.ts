import type { Collect } from '../engine/types';
/** Formule Famille : budget commun chiffré de bout en bout. La clé circule dans le lien d'invitation, jamais vers le serveur. */
import { db } from '../db/db';
import { getKey, openText, sealText } from '../db/secure';
import { newShareSecret, openJson, sealJson } from '../engine/tontineShare';
import { api } from './sync';
import { prettyPhone } from '../engine/standing';

export interface FamilyMember { email: string; status: 'pending' | 'active'; owner: boolean }
export interface FamilyInfo {
  id: string; name: string; owner: boolean; owner_email: string; me: string; members: FamilyMember[]; max: number; payload: string; active: boolean;
  /** plafond de dépense par jour de chaque membre, appliqué par le serveur */
  limits?: Record<string, number>; spent_today?: number;
  /** période du plafond de chaque membre (absent = par jour) */
  limit_periods?: Record<string, LimitPeriod>;
  /** parents qui gèrent avec le créateur, et ceux qui peuvent aussi régler les plafonds */
  managers?: string[]; limit_managers?: string[];
  /** ce compte peut-il régler les plafonds (créateur, ou parent qui en a reçu le droit) */
  can_set_limits?: boolean;
  /** famille en pause (incident) : plus aucun paiement ni dépense tant qu'un parent ne relance pas */
  suspended?: { at: string; by: string } | null;
  /** devise de la famille, connue du serveur (plafonds dans cette devise ; cagnotte en XOF seulement) */
  currency?: string;
  /** prénom de chaque membre, chiffré avec la clé de la famille */
  names?: Record<string, string>;
}
export interface FamilyState {
  family: FamilyInfo | null; can_create: boolean; invites: { id: string; name: string; owner_email: string }[];
  /** toutes les familles du compte (formule Groupes : plusieurs), et combien il peut en créer */
  families?: { id: string; name: string; owner: boolean; owner_email: string }[]; max_families?: number;
}
/** Réglages chiffrés. Caisse commune : part de chacun par mois, et qui la tient (numéro Mobile Money). */
export interface FamilySettings {
  budget: number; currency: string; share?: number; shareStart?: string; collect?: Collect & { holder: string };
  /** ancien plafond commun à tous, par jour (remplacé par limits) */
  dailyLimit?: number;
  /** plafond de dépense par jour pour chaque membre, recopié depuis le serveur (FamilyInfo.limits) ; absent ou 0 = pas de plafond */
  limits?: Record<string, number>;
  /** période du plafond, recopiée depuis le serveur (FamilyInfo.limit_periods) */
  limitPeriods?: Record<string, LimitPeriod>;
}
export type LimitPeriod = 'day' | 'week' | 'month';
/**
 * Ligne du budget commun. Un apport « declared » est un envoi Mobile Money direct que celui qui tient la caisse doit confirmer,
 * avec une ligne « confirm » (ref = id de l'apport).
 */
export interface FamilyLine {
  kind: 'depense' | 'apport' | 'confirm'; label: string; amount: number; currency: string; date: string;
  period?: string; status?: 'declared'; momoRef?: string; ref?: number; ok?: boolean;
}
/** srvKind / srvSpend : type et montant de dépense vus par le serveur (en clair, pour le plafond). */
export interface FamilyEntry extends FamilyLine { id: number; author: string; createdAt: string; srvKind?: string; srvSpend?: number }

const META = 'family-key';
const METAS = 'family-keys';

/** Clés de toutes les familles du compte sur ce téléphone (id → clé), chiffrées par le coffre. Reprend l'ancienne clé unique. */
async function allKeys(): Promise<Record<string, string>> {
  const k = getKey();
  if (!k) return {};
  const out: Record<string, string> = {};
  const old = await db.meta.get(META);
  if (old?.sealed) { try { const v = JSON.parse(openText(k, String(old.sealed))); if (v?.id && v?.key) out[v.id] = v.key; } catch { /* ignore */ } }
  const row = await db.meta.get(METAS);
  if (row?.sealed) { try { Object.assign(out, JSON.parse(openText(k, String(row.sealed)))); } catch { /* ignore */ } }
  return out;
}
export async function loadFamilyKey(id?: string): Promise<{ id: string; key: string } | null> {
  const keys = await allKeys();
  const fid = id ?? Object.keys(keys)[0];
  return fid && keys[fid] ? { id: fid, key: keys[fid] } : null;
}
/** Garde la clé d'une famille ; saveFamilyKey(null, id) oublie celle-ci (quitter ou supprimer la famille). */
export async function saveFamilyKey(v: { id: string; key: string } | null, forget?: string) {
  const k = getKey();
  if (!k) throw new Error('Ouvre d\'abord ton coffre.');
  const keys = await allKeys();
  if (v) keys[v.id] = v.key;
  else if (forget) delete keys[forget];
  await db.meta.put({ id: METAS, sealed: sealText(k, JSON.stringify(keys)) });
  await db.meta.delete(META);
}
/** Afficher une autre famille du compte. */
export const switchFamily = (id: string) => api('/family/switch/', { method: 'POST', body: JSON.stringify({ id }) }) as Promise<FamilyInfo>;

export function familyLink(id: string, key: string) {
  const base = `${location.origin}${location.pathname}`.replace(/\/$/, '');
  return `${base}/#/famille?rejoindre=${id}&cle=${key}`;
}
export function parseFamilyLink(text: string): { id: string; key: string } | null {
  const m = text.match(/rejoindre=([A-Za-z0-9_-]{16,64})&cle=([A-Za-z0-9_-]{40,64})/);
  return m ? { id: m[1], key: m[2] } : null;
}

/** Prénoms des membres, lus avec la clé de la famille (le serveur ne les voit pas). */
const NAMES = new Map<string, string>();
export function readNames(key: string, fam: FamilyInfo) {
  NAMES.clear();
  for (const [k, v] of Object.entries(fam.names ?? {})) {
    try { const n = String(openJson(key, v) ?? '').trim(); if (n) NAMES.set(k, n.slice(0, 40)); } catch { /* ignore */ }
  }
}
/** Le prénom du membre ; à défaut son numéro (joliment écrit) ou le début de son adresse. */
export function who(login: string): string {
  const n = NAMES.get(login);
  if (n) return n;
  return /^\+?\d{8,}$/.test(login) ? prettyPhone(login) : login.split('@')[0];
}
export const saveMyName = (key: string, name: string) =>
  api('/family/name/', { method: 'PUT', body: JSON.stringify({ name: name.trim() ? sealJson(key, name.trim().slice(0, 40)) : '' }) }) as Promise<FamilyInfo>;

export const getFamily = () => api('/family/') as Promise<FamilyState>;

export async function createFamily(name: string, settings: FamilySettings) {
  const s = newShareSecret();
  const r = await api('/family/', { method: 'POST', body: JSON.stringify({ id: s.id, name, payload: sealJson(s.key, settings), currency: settings.currency }) }) as FamilyInfo;
  await saveFamilyKey(s);
  return r;
}
export async function saveSettings(key: string, settings: FamilySettings, name?: string, limits?: Record<string, number>, limitPeriods?: Record<string, LimitPeriod>) {
  const { limits: _l, limitPeriods: _p, ...sealed } = settings; // eslint-disable-line @typescript-eslint/no-unused-vars
  return api('/family/', { method: 'PUT', body: JSON.stringify({ payload: sealJson(key, sealed), currency: settings.currency, ...(name ? { name } : {}), ...(limits ? { limits } : {}), ...(limitPeriods ? { limit_periods: limitPeriods } : {}) }) }) as Promise<FamilyInfo>;
}
/** Le serveur garde la devise de la famille (familles créées avant ce réglage : on la lui donne une fois). */
export const syncFamilyCurrency = (currency: string) => api('/family/', { method: 'PUT', body: JSON.stringify({ currency }) });

/** Plafonds seuls (parent qui en a reçu le droit) : le serveur refuse son propre plafond et celui du créateur. */
export const saveLimits = (limits: Record<string, number>, limitPeriods: Record<string, LimitPeriod>) =>
  api('/family/', { method: 'PUT', body: JSON.stringify({ limits, limit_periods: limitPeriods }) }) as Promise<FamilyInfo>;
export function readSettings(key: string, payload: string): FamilySettings | null {
  if (!payload) return null;
  try { return openJson(key, payload) as FamilySettings; } catch { return null; }
}
export const invite = (email: string) => api('/family/members/', { method: 'POST', body: JSON.stringify({ email }) }) as Promise<FamilyInfo>;
export const uninvite = (email: string) => api('/family/members/', { method: 'DELETE', body: JSON.stringify({ email }) });
export async function joinFamily(id: string, key: string) {
  const r = await api('/family/join/', { method: 'POST', body: JSON.stringify({ id }) }) as FamilyInfo;
  await saveFamilyKey({ id, key });
  return r;
}
/** Pause de toute la famille (tout parent, sans mot de passe) ; relancer demande le mot de passe du compte. */
export const suspendFamily = (on: boolean, proof?: string) =>
  api('/family/suspend/', { method: 'POST', body: JSON.stringify({ on, proof }) }) as Promise<FamilyInfo>;

export async function leaveFamily(id?: string) { await api('/family/', { method: 'DELETE', body: '{}' }); await saveFamilyKey(null, id); }

export async function listEntries(key: string): Promise<FamilyEntry[]> {
  const r = await api('/family/entries/') as { entries: { id: number; author: string; payload: string; created_at: string; kind?: string; spend?: number }[] };
  const out: FamilyEntry[] = [];
  for (const e of r.entries) {
    try { out.push({ ...(openJson(key, e.payload) as FamilyLine), id: e.id, author: e.author, createdAt: e.created_at, srvKind: e.kind ?? '', srvSpend: e.spend ?? 0 }); } catch { /* ligne illisible avec cette clé */ }
  }
  return out;
}
/** Le type et le montant d'une dépense partent aussi en clair : le serveur refuse ce qui dépasse le plafond du jour. */
export const addEntry = (key: string, line: FamilyLine) => api('/family/entries/', {
  method: 'POST', body: JSON.stringify({ payload: sealJson(key, line), kind: line.kind, spend: line.kind === 'depense' ? Math.round(line.amount) : 0 }),
});
export const deleteEntry = (id: number) => api(`/family/entries/${id}/`, { method: 'DELETE' });
