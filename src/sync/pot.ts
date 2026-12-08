/** Cagnotte de la famille : l'argent reste chez FedaPay, FinPilot donne l'ordre de payer un vendeur. */
import { api, getConfig } from './sync';
import { authSecret } from './identity';
import { hasBiometric, readPhrases } from '../security/biometric';

export type SpendStatus = 'awaiting' | 'sending' | 'sent' | 'failed' | 'refused' | 'cancelled';
export interface PotSpend {
  id: number; kind: 'achat' | 'transfert'; author: string; amount: number; phone: string; label: string; status: SpendStatus;
  test_mode: boolean; error: string; created_at: string; updated_at: string; decided_by: string;
}
export interface PotDeposit { reference: string; author: string; amount: number; status: string; test_mode: boolean; created_at: string }
export interface PotState {
  open: boolean; test_mode: boolean; currency_ok?: boolean; balance: number; parent: boolean;
  managers: string[]; blocked: string[]; approve_above: number; me_blocked: boolean; hold_until?: string | null; suspended?: boolean;
  /** numéro Mobile Money du compte : le seul où « Transférer » peut envoyer */
  my_number: string;
  /** numéro Mobile Money de chaque membre (visible des parents seulement) */
  wallets: Record<string, string>;
  vendors: { phone: string; name: string }[]; vendors_only: boolean;
  /** left_today : ce qui reste pour la période du plafond (jour, semaine ou mois) */
  limit: number; limit_period?: 'day' | 'week' | 'month'; left_today: number | null;
  spends: PotSpend[]; deposits: PotDeposit[];
}

const key = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 64);

export const getPot = () => api('/family/pot/') as Promise<PotState>;

export async function topupPot(amount: number): Promise<{ redirect_url: string; payment: { reference: string }; test_mode: boolean }> {
  const back = `${location.origin}${location.pathname}`;
  return api('/family/pot/topup/', { method: 'POST', body: JSON.stringify({ amount, return_to: back, idempotency: key() }) });
}
/** Mode test FinPilot (sans FedaPay) : le versement est confirmé tout de suite, sans vrai argent. */
export const simulatePayment = (ref: string) => api(`/payments/${ref}/simulate/`, { method: 'POST', body: '{}' });

/** achat : au vendeur ; transfert : vers son propre Mobile Money (le serveur choisit le numéro du compte). */
export const spendPot = (kind: 'achat' | 'transfert', amount: number, phone: string, label: string, proof: string) =>
  api('/family/pot/spend/', { method: 'POST', body: JSON.stringify({ kind, amount, phone, label, proof, idempotency: key() }) }) as Promise<PotSpend>;

export const spendAction = (id: number, action: 'accept' | 'refuse' | 'cancel' | 'refresh', proof?: string) =>
  api(`/family/pot/spend/${id}/`, { method: 'POST', body: JSON.stringify({ action, proof }) }) as Promise<PotSpend>;

/** Réglages de la cagnotte (parents) : accord au-delà d'un montant, membres bloqués, parents qui gèrent. */
export const savePotRules = (rules: { approve_above?: number; blocked?: string[]; managers?: string[]; limit_managers?: string[]; wallets?: Record<string, string>; vendors?: { phone: string; name: string }[]; vendors_only?: boolean }) =>
  api('/family/', { method: 'PUT', body: JSON.stringify(rules) });

export const STATUS_LABEL: Record<SpendStatus, string> = {
  awaiting: 'attend un parent', sending: 'en cours d\'envoi', sent: 'envoyé', failed: 'échec, argent rendu', refused: 'refusé', cancelled: 'annulé',
};

/**
 * Preuve que c'est bien la personne : l'empreinte (qui rend la phrase secrète retenue sur l'appareil) ou la phrase tapée.
 * Le serveur la vérifie : avoir le téléphone et le coffre ouverts ne suffit pas pour payer.
 */
export async function proofFrom(phrase: string): Promise<string> {
  const c = await getConfig();
  if (!c?.email) throw new Error('Non connecté');
  return authSecret(phrase, c.email);
}
export async function proofFromFingerprint(): Promise<string | null> {
  if (!(await hasBiometric())) return null;
  const p = await readPhrases();
  return p.sync ? proofFrom(p.sync) : null;
}
