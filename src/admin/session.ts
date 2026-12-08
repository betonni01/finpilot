/** Session d'un espace de l'équipe (administration, ou service client MINIYI qui réutilise ce fichier sur son propre site).
 *  Distincte du coffre et du jeton de l'application.
 *
 *  Règles :
 *  - l'interface n'affiche « connecté » qu'après une réponse du serveur (voir checkSession), jamais sur la seule
 *    présence d'un jeton dans l'onglet ;
 *  - un refus qui veut dire « cette session ne vaut plus rien » (jeton expiré et non renouvelable, jeton d'un autre
 *    espace, compte retiré) ferme la session partout et ramène à la connexion, au lieu d'un écran vide ;
 *  - les onglets du même site partagent la session et un seul renouvelle le jeton à la fois (sinon le jeton de
 *    renouvellement, à usage unique, était grillé par l'autre onglet). */
import { download } from '../ui/ui';
import { defaultServer } from '../sync/sync';

const ACCESS = 'finpilot.admin.access';
const REFRESH = 'finpilot.admin.refresh';
const MFA = 'finpilot.admin.mfa';

export function adminServer() {
  return defaultServer();
}

const get = (k: string) => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k: string, v: string) => { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch { /* navigation privée */ } };

export function adminAccess() {
  return get(ACCESS);
}

/* ------------------------------------------------------------------ fin de session */
export type SessionEnd = 'expired' | 'logout';
const ended = new Set<(why: SessionEnd) => void>();
/** Appelé quand la session ne vaut plus rien (ici ou dans un autre onglet). */
export function onSessionEnd(fn: (why: SessionEnd) => void) {
  ended.add(fn);
  return () => { ended.delete(fn); };
}
const fire = (why: SessionEnd) => ended.forEach((fn) => fn(why));

/* ------------------------------------------------------------------ partage entre onglets du même site */
type Msg = { t: 'ask' } | { t: 'session'; access: string; refresh: string; mfa: string } | { t: 'end'; why: SessionEnd };
const channel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('finpilot.team.session') : null;
const share = () => {
  const s = { access: get(ACCESS), refresh: get(REFRESH), mfa: get(MFA) };
  if (s.access) channel?.postMessage({ t: 'session', ...s } satisfies Msg);
};
channel?.addEventListener('message', (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.t === 'ask') share();
  else if (m.t === 'session') {
    // Un autre onglet vient de se connecter ou de renouveler le jeton : on prend le même, sinon notre jeton de
    // renouvellement, déjà remplacé, serait refusé.
    put(ACCESS, m.access); put(REFRESH, m.refresh); if (m.mfa) put(MFA, m.mfa);
  } else if (m.t === 'end') { wipe(); fire(m.why); }
});

/** Un nouvel onglet demande la session aux onglets déjà ouverts (300 ms au plus). */
async function adoptSession(): Promise<boolean> {
  if (get(ACCESS)) return true;
  if (!channel) return false;
  channel.postMessage({ t: 'ask' } satisfies Msg);
  for (let i = 0; i < 6 && !get(ACCESS); i++) await new Promise((r) => setTimeout(r, 50));
  return !!get(ACCESS);
}

function wipe() {
  put(ACCESS, ''); put(REFRESH, ''); put(MFA, '');
}

export function rememberMfa(token: string) {
  put(MFA, token);
  share();
}

/** Ferme la session dans cet onglet et dans les autres onglets du même site. */
export function clearAdminSession(why: SessionEnd = 'logout') {
  wipe();
  channel?.postMessage({ t: 'end', why } satisfies Msg);
  fire(why);
}

export function saveAdminSession(access: string, refresh: string) {
  put(ACCESS, access);
  put(REFRESH, refresh);
  share();
}

/** La session est perdue pour de bon : on nettoie partout et on prévient l'interface (retour à la connexion). */
function expire() {
  if (!get(ACCESS) && !get(REFRESH)) return;
  clearAdminSession('expired');
}

/* ------------------------------------------------------------------ renouvellement */
// Plusieurs appels partent ensemble quand le jeton expire : un seul renouvellement, partagé par tous, et un seul
// onglet à la fois (verrou du navigateur). Sinon le même jeton de renouvellement servait deux fois.
let refreshing: Promise<string> | null = null;
type Locks = { request: (name: string, fn: () => Promise<string>) => Promise<unknown> };
function refreshAccess(used: string) {
  if (!refreshing) {
    const run = () => doRefresh(used);
    const locks = (navigator as Navigator & { locks?: Locks }).locks;
    refreshing = (locks ? (locks.request("finpilot.team.refresh", run) as unknown as Promise<string>) : run()).finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function doRefresh(used: string) {
  // Pendant l'attente du verrou, un autre onglet a pu renouveler : on prend son jeton sans en redemander un.
  const now = get(ACCESS);
  if (now && now !== used) return now;
  const refresh = get(REFRESH);
  if (!refresh) return '';
  let res: Response;
  try {
    res = await fetch(`${adminServer()}/api/auth/token/refresh/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh }) });
  } catch {
    return ''; // réseau coupé : la session reste, l'appel échoue simplement
  }
  if (res.status === 401 || res.status === 400) { expire(); return ''; }
  if (!res.ok) return '';
  const data = await res.json().catch(() => ({}));
  if (!data.access) return '';
  put(ACCESS, data.access);
  if (data.refresh) put(REFRESH, data.refresh);
  share();
  return data.access as string;
}

/* ------------------------------------------------------------------ appels */
export class TeamError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

function headersFor(init: RequestInit) {
  const headers = new Headers(init.headers);
  // Un envoi de fichiers (FormData) fixe lui-même son type : on n'y touche pas.
  if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  return headers;
}

async function fail(res: Response): Promise<never> {
  const data = await res.json().catch(() => ({}));
  throw new TeamError(data.detail || data.error || 'Action impossible', res.status, data.code || '');
}

/** Appel hors session (connexion, activation) : aucun jeton de l'onglet ajouté, aucun renouvellement. */
export async function publicApi(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${adminServer()}/api${path}`, { ...init, headers: headersFor(init) });
  if (!res.ok) await fail(res);
  return res.json().catch(() => ({}));
}

async function authed(path: string, init: RequestInit, retry = true): Promise<Response> {
  const headers = headersFor(init);
  const access = get(ACCESS);
  if (access) headers.set('Authorization', `Bearer ${access}`);
  const mfa = get(MFA);
  if (mfa) headers.set('X-Finpilot-Mfa', mfa);
  const res = await fetch(`${adminServer()}/api${path}`, { ...init, headers });
  if (res.status === 401 && retry && get(REFRESH)) {
    const next = await refreshAccess(access);
    if (next) return authed(path, init, false);
  }
  if (res.status === 401) expire();
  else if (res.status === 403) {
    const code = await res.clone().json().then((d) => d?.code).catch(() => '');
    if (code === 'session') expire();
  }
  return res;
}

export async function adminApi(path: string, init: RequestInit = {}): Promise<any> {
  const res = await authed(path, init);
  if (!res.ok) await fail(res);
  return res.json().catch(() => ({}));
}

export function pilot(path: string, init: RequestInit = {}) {
  return adminApi(`/pilotage${path}`, init);
}

export type SessionCheck = { state: 'ok'; me: any } | { state: 'mfa' } | { state: 'none' } | { state: 'offline'; message: string };

/** Demande au serveur si la session de cet onglet vaut pour cet espace, avant d'afficher quoi que ce soit.
 *  ok : espace affiché ; mfa : code à redemander ; none : connexion ; offline : serveur injoignable (la session reste). */
export async function checkSession(mePath: string): Promise<SessionCheck> {
  if (!(await adoptSession())) return { state: 'none' };
  for (let attempt = 0; ; attempt++) {
    try {
      return { state: 'ok', me: await adminApi(mePath) };
    } catch (e) {
      if (e instanceof TeamError && e.code === 'mfa') return { state: 'mfa' };
      if (!get(ACCESS) || (e instanceof TeamError && (e.status === 401 || e.code === 'session'))) return { state: 'none' };
      // Serveur qui se réveille (offre gratuite de Render) ou réseau coupé : la session n'est pas en cause.
      if (attempt >= 2) return { state: 'offline', message: (e as Error).message };
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

export async function downloadReport(kind: string, excel = false) {
  const res = await authed(`/pilotage/reports/${kind}/?export=${excel ? 'excel' : 'csv'}`, {});
  if (!res.ok) throw new Error('Export impossible');
  download(await res.blob(), `finpilot-${kind}.${excel ? 'xls' : 'csv'}`);
}

/** Un fichier privé (pièce jointe, vocal) lu avec la session de l'équipe. */
export async function teamBlob(path: string): Promise<Blob> {
  const res = await authed(path, {});
  if (!res.ok) throw new Error('Fichier indisponible');
  return res.blob();
}
