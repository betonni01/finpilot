import { useEffect } from 'react';
import { db } from '../db/db';
import { listProfiles } from '../db/profiles';
import { isOldHost, NEW_APP, newHomeReady } from '../engine/moving';

/** Passé ce délai, la personne a pu commencer à taper son code : on ne la déplace plus. */
const TOO_LATE = 3000;

/**
 * À l'ancienne adresse, quelqu'un qui n'a encore rien enregistré commence directement à la nouvelle.
 * Dès qu'il existe un coffre, une clé ou un deuxième profil ici, on ne bouge pas : ses données sont rattachées à cette adresse.
 */
export function Newcomers() {
  useEffect(() => {
    if (!isOldHost(location.hostname)) return;
    const t0 = Date.now();
    (async () => {
      if (listProfiles().length > 1 || !(await newHomeReady())) return;
      await db.open();
      if ((await db.meta.get('vault')) || (await db.meta.get('keys')) || (await db.accounts.count())) return;
      if (Date.now() - t0 < TOO_LATE) location.replace(NEW_APP + location.hash);
    })().catch(() => {});
  }, []);
  return null;
}
