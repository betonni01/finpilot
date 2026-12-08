/** Session du portail d'administration. Distincte du coffre et du jeton de l'application. */
import { download } from '../ui/ui';
import { defaultServer } from '../sync/sync';

const ACCESS = 'finpilot.admin.access';
const REFRESH = 'finpilot.admin.refresh';
const MFA = 'finpilot.admin.mfa';

export function adminServer() {
  return defaultServer();
}

export function adminAccess() {
  try { return sessionStorage.getItem(ACCESS) || ''; } catch { return ''; }
}

export function rememberMfa(token: string) {
  try { sessionStorage.setItem(MFA, token); } catch { /* navigation privée */ }
}

export function clearAdminSession() {
  try {
    sessionStorage.removeItem(ACCESS);
    sessionStorage.removeItem(REFRESH);
    sessionStorage.removeItem(MFA);
  } catch { /* navigation privée */ }
}

export function saveAdminSession(access: string, refresh: string) {
  sessionStorage.setItem(ACCESS, access);
  sessionStorage.setItem(REFRESH, refresh);
}

// Plusieurs appels partent ensemble quand le jeton expire : un seul renouvellement, partagé par tous.
// Sinon le même jeton de renouvellement servait plusieurs fois et la session était perdue.
let refreshing: Promise<string> | null = null;
function refreshAccess() {
  if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  const refresh = sessionStorage.getItem(REFRESH);
  if (!refresh) return '';
  const res = await fetch(`${adminServer()}/api/auth/token/refresh/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh }),
  });
  if (!res.ok) { clearAdminSession(); setTimeout(() => location.reload(), 1500); return ''; }
  const data = await res.json();
  if (data.access) sessionStorage.setItem(ACCESS, data.access);
  if (data.refresh) sessionStorage.setItem(REFRESH, data.refresh);
  return data.access as string;
}

export async function adminApi(path: string, init: RequestInit = {}, retry = true): Promise<any> {
  const headers = new Headers(init.headers);
  // Un envoi de fichiers (FormData) fixe lui-même son type : on n'y touche pas.
  if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const access = adminAccess();
  if (access && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${access}`);
  const mfa = sessionStorage.getItem(MFA);
  if (mfa) headers.set('X-Finpilot-Mfa', mfa);
  const res = await fetch(`${adminServer()}/api${path}`, { ...init, headers });
  if (res.status === 401 && retry && sessionStorage.getItem(REFRESH)) {
    const next = await refreshAccess();
    if (next) return adminApi(path, init, false);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.error || 'Action impossible');
  return data;
}

export function pilot(path: string, init: RequestInit = {}) {
  return adminApi(`/pilotage${path}`, init);
}

export async function downloadReport(kind: string, excel = false) {
  const access = adminAccess();
  if (!access) throw new Error('Connexion au portail requise');
  const mfa = sessionStorage.getItem(MFA) || '';
  const res = await fetch(`${adminServer()}/api/pilotage/reports/${kind}/?export=${excel ? 'excel' : 'csv'}`, {
    headers: { Authorization: `Bearer ${access}`, ...(mfa ? { 'X-Finpilot-Mfa': mfa } : {}) },
  });
  if (!res.ok) throw new Error('Export impossible');
  download(await res.blob(), `finpilot-${kind}.${excel ? 'xls' : 'csv'}`);
}

/** Un fichier privé (pièce jointe, vocal) lu avec la session de l'équipe. */
export async function teamBlob(path: string, retry = true): Promise<Blob> {
  const headers = new Headers();
  const access = adminAccess();
  if (access) headers.set('Authorization', `Bearer ${access}`);
  const mfa = sessionStorage.getItem(MFA);
  if (mfa) headers.set('X-Finpilot-Mfa', mfa);
  const res = await fetch(`${adminServer()}/api${path}`, { headers });
  if (res.status === 401 && retry && sessionStorage.getItem(REFRESH)) {
    const next = await refreshAccess();
    if (next) return teamBlob(path, false);
  }
  if (!res.ok) throw new Error('Fichier indisponible');
  return res.blob();
}
