/**
 * Déménagement de l'application vers le domaine de MINIYI.
 * Les données vivent dans le navigateur, rattachées à l'adresse du site : à la nouvelle adresse, l'appli s'ouvre vide.
 * Personne n'est donc redirigé d'office. L'ancienne adresse propose de déménager, et seulement quand la nouvelle répond.
 */
export const NEW_HOST = 'finpilot.miniyi.bj';
export const NEW_APP = `https://${NEW_HOST}/`;
/** Retenu à l'ancienne adresse une fois la personne partie. */
export const MOVED_KEY = 'finpilot.moved';
const OLD_HOSTS = ['finpilot-pilotage.web.app', 'finpilot-pilotage.firebaseapp.com'];
export const isOldHost = (host: string) => OLD_HOSTS.includes(host);

export type MoveWay = 'account' | 'reconnect' | 'none';
/** account : tout est dans le compte en ligne. reconnect : un compte existe, mais la session est fermée. none : rien en ligne. */
export function moveWay(c?: { enabled?: boolean; access?: string; email?: string } | null): MoveWay {
  if (c?.enabled && c.access) return 'account';
  return c?.email ? 'reconnect' : 'none';
}

/** On ne laisse partir que si rien n'attend d'être envoyé et que le dernier envoi a réussi après le début de l'opération. */
export function safeToMove(c: { lastError?: string | null; lastSyncAt?: string | null } | undefined, pending: number, startedAt: number): boolean {
  return !!c && !c.lastError && pending === 0 && !!c.lastSyncAt && Date.parse(c.lastSyncAt) >= startedAt;
}

/** La nouvelle adresse est-elle en service (domaine relié, certificat prêt) ? */
export async function newHomeReady(get: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await get(`${NEW_APP}ici.json`, { cache: 'no-store', credentials: 'omit' });
    return r.ok && (await r.json())?.app === 'finpilot';
  } catch { return false; }
}
