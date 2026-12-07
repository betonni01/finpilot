/** Cagnotte de la famille : l'argent reste chez FedaPay, FinPilot donne l'ordre de payer un vendeur. */
import { api } from './sync';

export type SpendStatus = 'awaiting' | 'sending' | 'sent' | 'failed' | 'refused' | 'cancelled';
export interface PotSpend {
  id: number; kind: 'achat' | 'transfert'; author: string; amount: number; phone: string; label: string; status: SpendStatus;
  test_mode: boolean; error: string; created_at: string; updated_at: string; decided_by: string;
}
export interface PotDeposit { reference: string; author: string; amount: number; status: string; test_mode: boolean; created_at: string }
export interface PotState {
  open: boolean; test_mode: boolean; balance: number; parent: boolean;
  managers: string[]; blocked: string[]; approve_above: number; me_blocked: boolean;
  /** numéro Mobile Money du compte : le seul où « Transférer » peut envoyer */
  my_number: string;
  limit: number; left_today: number | null;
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
export const spendPot = (kind: 'achat' | 'transfert', amount: number, phone: string, label: string) =>
  api('/family/pot/spend/', { method: 'POST', body: JSON.stringify({ kind, amount, phone, label, idempotency: key() }) }) as Promise<PotSpend>;

export const spendAction = (id: number, action: 'accept' | 'refuse' | 'cancel' | 'refresh') =>
  api(`/family/pot/spend/${id}/`, { method: 'POST', body: JSON.stringify({ action }) }) as Promise<PotSpend>;

/** Réglages de la cagnotte (parents) : accord au-delà d'un montant, membres bloqués, parents qui gèrent. */
export const savePotRules = (rules: { approve_above?: number; blocked?: string[]; managers?: string[] }) =>
  api('/family/', { method: 'PUT', body: JSON.stringify(rules) });

export const STATUS_LABEL: Record<SpendStatus, string> = {
  awaiting: 'attend un parent', sending: 'en cours d\'envoi', sent: 'envoyé', failed: 'échec, argent rendu', refused: 'refusé', cancelled: 'annulé',
};
