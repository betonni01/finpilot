/** Identifiant de connexion (numéro de téléphone ou e-mail) et dérivé du mot de passe envoyé au serveur. */
import { b64, deriveKey } from '../db/secure';

export const AUTH_ITER = 100_000;

/** Même règle que le serveur (server/sync/identity.py) : e-mail en minuscules, téléphone au format +229… */
export function normalizeLogin(value: string): string {
  const s = value.trim().toLowerCase();
  if (s.includes('@')) return s;
  let d = s.replace(/[\s.\-()/]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+') && /^\d+$/.test(d)) {
    if (d.length === 10 && d.startsWith('01')) d = '+229' + d;
    else if (d.length === 8) d = '+22901' + d;
    else d = '+' + d;
  }
  return d;
}
export const isEmail = (l: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(l);
export const isPhone = (l: string) => /^\+\d{8,15}$/.test(l);
export function loginError(value: string): string | null {
  const l = normalizeLogin(value);
  return isEmail(l) || isPhone(l) ? null : 'Saisis ton numéro de téléphone (ex. 01 97 12 34 56) ou ton adresse e-mail.';
}
/** Plus strict pour un nouveau compte : un chiffre en trop donnait « +0… », un compte introuvable ensuite. Même règle que server/sync/identity.py. */
export function newLoginError(value: string): string | null {
  const bad = loginError(value);
  if (bad) return bad;
  const s = value.trim().replace(/[\s.\-()/]/g, '');
  if (s.includes('@')) return null;
  if (/^\d+$/.test(s) && !s.startsWith('00') && !(s.length === 10 && s.startsWith('01')) && s.length !== 8)
    return 'Un numéro béninois a 10 chiffres et commence par 01 (ex. 01 97 12 34 56). Pour un autre pays, commence par + et l\'indicatif.';
  const l = normalizeLogin(value);
  if (l.startsWith('+0') || (l.startsWith('+229') && l.length !== 14)) return "Ce numéro n'est pas complet ou a un chiffre en trop. Exemple : 01 97 12 34 56.";
  return null;
}
export function passwordError(p: string): string | null {
  if (p.length < 8) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if (/^\d+$/.test(p) || /^(.)\1+$/.test(p) || /^(azerty|qwerty|password|motdepasse|12345678)/i.test(p)) return 'Mot de passe trop simple : mélange lettres et chiffres.';
  return null;
}

/**
 * Le serveur ne reçoit jamais le mot de passe : seulement ce dérivé. Le mot de passe protège aussi la clé
 * de chiffrement des données (avec un autre sel), que le serveur ne peut donc pas ouvrir.
 */
export async function authSecret(password: string, login: string): Promise<string> {
  return b64(await deriveKey(password, new TextEncoder().encode(`finpilot-auth|${login}`), AUTH_ITER));
}
