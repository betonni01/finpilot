/**
 * Visage ou empreinte de l'appareil (Windows Hello, Face ID, Touch ID).
 * La phrase ne quitte pas l'appareil : elle est chiffrée avec une clé que seul le capteur peut redonner.
 */
import { db } from '../db/db';
import { b64, openText, randomBytes, sealText, unb64 } from '../db/secure';

const ID = 'biometric';
export interface BioSecrets { vault?: string; sync?: string }
interface BioRow { id: typeof ID; credId: string; salt: string; vault?: string; sync?: string }

function toBuf(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}
async function helloError(e: unknown): Promise<Error> {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') {
    const ready = await bioReady().catch(() => 'no-hello' as const);
    return new Error(ready === 'ready' ? 'La fenêtre de reconnaissance a été fermée. Réessaie, et choisis le visage si Windows le propose.' : HELLO_HELP);
  }
  if (name === 'NotSupportedError' || name === 'SecurityError') return new Error('Ce navigateur ne peut pas utiliser le visage. Ouvre FINPILOT dans Chrome ou Edge.');
  return e instanceof Error ? e : new Error('Reconnaissance impossible.');
}
function prfBytes(cred: PublicKeyCredential): Uint8Array | null {
  const ext = cred.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } };
  const raw = ext.prf?.results?.first;
  return raw && raw.byteLength >= 32 ? new Uint8Array(raw).slice(0, 32) : null;
}

export const HELLO_HELP = "Le visage n'est pas disponible ici. Active Windows Hello, puis ouvre FINPILOT dans Chrome ou Edge.";

export type BioReady = 'ready' | 'no-hello' | 'unsupported';

export async function bioReady(): Promise<BioReady> {
  if (!window.isSecureContext || !window.PublicKeyCredential) return 'unsupported';
  try {
    const caps = await PublicKeyCredential.getClientCapabilities?.();
    const flag = caps?.['extension:prf'] ?? caps?.prf;
    if (flag === false) return 'unsupported';
  } catch { return 'unsupported'; }
  try {
    return (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) ? 'ready' : 'no-hello';
  } catch { return 'no-hello'; }
}

export async function bioSupported(): Promise<boolean> {
  return (await bioReady()) === 'ready';
}

async function load(): Promise<BioRow | undefined> {
  return (await db.meta.get(ID)) as BioRow | undefined;
}
export async function hasBiometric(): Promise<boolean> {
  return !!(await load())?.credId;
}
export async function clearBiometric() {
  await db.meta.delete(ID);
}

async function prfKey(credId: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  let cred: PublicKeyCredential | null;
  try {
    cred = await navigator.credentials.get({
      publicKey: {
        challenge: toBuf(randomBytes(32)),
        allowCredentials: [{ id: toBuf(credId), type: 'public-key' }],
        userVerification: 'required',
        timeout: 60_000,
        extensions: { prf: { eval: { first: toBuf(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    }) as PublicKeyCredential | null;
  } catch (e) { throw await helloError(e); }
  if (!cred) throw new Error('Reconnaissance annulée.');
  const key = prfBytes(cred);
  if (!key) throw new Error('Cet appareil ne peut pas relier la phrase au visage ou à l\'empreinte.');
  return key;
}

async function createCredential(salt: Uint8Array): Promise<{ rawId: Uint8Array; key: Uint8Array | null }> {
  let cred: PublicKeyCredential | null;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        challenge: toBuf(randomBytes(32)),
        rp: { name: 'FINPILOT', id: location.hostname },
        user: { id: toBuf(randomBytes(16)), name: 'coffre@finpilot', displayName: 'Coffre FINPILOT' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        timeout: 60_000,
        attestation: 'none',
        extensions: { prf: { eval: { first: toBuf(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    }) as PublicKeyCredential | null;
  } catch (e) { throw await helloError(e); }
  if (!cred) throw new Error('Reconnaissance annulée.');
  return { rawId: new Uint8Array(cred.rawId), key: prfBytes(cred) };
}

function pack(key: Uint8Array, secrets: BioSecrets, base: Pick<BioRow, 'credId' | 'salt'>): BioRow {
  return {
    id: ID, ...base,
    vault: secrets.vault ? sealText(key, secrets.vault) : undefined,
    sync: secrets.sync ? sealText(key, secrets.sync) : undefined,
  };
}

/** Retient les phrases sur cet appareil. Le visage ou l'empreinte sera demandé. */
export async function enrollPhrases(secrets: BioSecrets): Promise<void> {
  if (!secrets.vault && !secrets.sync) throw new Error('Aucune phrase à retenir.');
  const existing = await load();
  if (existing?.credId) return rememberMore(secrets);
  const salt = randomBytes(32);
  const created = await createCredential(salt);
  const key = created.key ?? await prfKey(created.rawId, salt);
  await db.meta.put(pack(key, secrets, { credId: b64(created.rawId), salt: b64(salt) }));
}

/** Ajoute ou remplace une phrase déjà protégée par le même visage ou la même empreinte. */
export async function rememberMore(secrets: BioSecrets): Promise<void> {
  const row = await load();
  if (!row?.credId) return enrollPhrases(secrets);
  const key = await prfKey(unb64(row.credId), unb64(row.salt));
  const current: BioSecrets = {
    vault: row.vault ? openText(key, row.vault) : undefined,
    sync: row.sync ? openText(key, row.sync) : undefined,
  };
  await db.meta.put(pack(key, { ...current, ...secrets }, row));
}

/** Oublie le mot de passe du compte retenu (ancien mot de passe refusé par le serveur). */
export async function forgetSync(): Promise<void> {
  const row = await load();
  if (row?.sync) await db.meta.put({ ...row, sync: undefined });
}

/** Demande le visage ou l'empreinte et rend les phrases retenues sur cet appareil. */
export async function readPhrases(): Promise<BioSecrets> {
  const row = await load();
  if (!row?.credId) throw new Error('Aucune reconnaissance n\'est enregistrée sur cet appareil.');
  const key = await prfKey(unb64(row.credId), unb64(row.salt));
  return {
    vault: row.vault ? openText(key, row.vault) : undefined,
    sync: row.sync ? openText(key, row.sync) : undefined,
  };
}
