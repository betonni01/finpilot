import type { DebtView } from './debtShare';
import { openJson, type TontineView } from './tontineShare';

export function openShared(key: string, payload: string): { kind: 'tontine'; view: TontineView } | { kind: 'debt'; view: DebtView } {
  const v = openJson(key, payload) as { kind?: string; name?: string; person?: string; participants?: unknown; movements?: unknown };
  if (v && v.kind === 'debt' && typeof v.person === 'string' && Array.isArray(v.movements)) return { kind: 'debt', view: v as DebtView };
  if (v && typeof v.name === 'string' && Array.isArray(v.participants)) return { kind: 'tontine', view: v as TontineView };
  throw new Error('Suivi illisible.');
}
