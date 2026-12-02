/** Empreinte d'une ligne signée. Si le montant change, l'empreinte change et l'ancienne signature ne compte plus. */

export async function digestOf(value: unknown): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function paymentBody(participantId: string, period: string, amount: number, dates: string[]) {
  return { v: 1, kind: 'payment' as const, participantId, period, amount, dates: [...dates].sort() };
}

export function monthBody(period: string, lines: { participantId: string; amount: number; dates: string[] }[]) {
  const sorted = lines
    .map((l) => ({ participantId: l.participantId, amount: l.amount, dates: [...l.dates].sort() }))
    .sort((a, b) => a.participantId.localeCompare(b.participantId));
  return { v: 1, kind: 'month' as const, period, lines: sorted };
}

export function repaymentBody(id: string, date: string, amount: number) {
  return { v: 1, kind: 'repayment' as const, id, date, amount };
}
