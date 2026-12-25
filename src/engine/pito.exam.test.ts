import { describe, expect, it } from 'vitest';
import { ask } from './assistant';
import { REF, s, sMember } from './fixture.benin';
import { turn, type FlowEnv } from './flow';
import { route } from './flows';
import { Ledger } from './ledger';
import type { Snapshot } from './types';
import { EXAM, type Want } from './pito.exam';

const env = (s: Snapshot): FlowEnv => ({ s, L: new Ledger(s, REF), ref: REF, main: 'XOF' });
interface Got { flow?: string; data?: Record<string, any>; to?: string; says: string; stage?: string }
/** Ce que Pito fait et dit, sans le micro ni l'écran. */
function pito(said: string, data: Snapshot): Got {
  const e = env(data);
  const r = route(said, e);
  if (r.flow) { const t = turn(r.flow, e, '', true); return { flow: t.st.id, data: t.st.data, says: t.say, stage: t.stage }; }
  if (r.cant) return { says: r.cant };
  if (r.lost) return { says: r.lost.text.join(' ') };
  if (r.hand) return { to: r.hand.page, says: r.hand.say };
  const i = r.intent;
  if (i?.type === 'question') return { says: ask(e.L, i.text).text.join(' ') };
  if (i?.type === 'nav') return { to: i.to, says: `J'ouvre ${i.label}.` };
  if (i?.type === 'simulate') return { to: '/simulations', says: `Simulation : ${i.label}, ${i.amount.toLocaleString('fr-FR')} F CFA${i.installments ? `, sur ${i.installments} mois` : ''}.` };
  return { says: JSON.stringify(r) };
}
const fits = (g: Got, w: Want) => (!w.flow || [w.flow].flat().includes(g.flow ?? '')) && (!w.to || g.to === w.to)
  && (!w.says || w.says.test(g.says)) && !w.never?.test(g.says)
  && Object.entries(w.data ?? {}).every(([k, v]) => JSON.stringify(g.data?.[k]) === JSON.stringify(v));

describe.each([['sans part suivie', s], ['part de tontine suivie', sMember]] as [string, Snapshot][])('%s', (_n, data) => describe.each(Object.entries(EXAM))('%s', (_, cases) => {
  it.each(cases)('%s', (said, want) => {
    const g = pito(said, data);
    const brief = `${g.flow ?? g.to ?? 'réponse'}${g.stage ? ` (${g.stage})` : ''} : ${g.says.replace(/\s/g, ' ').slice(0, 260)}`;
    expect([want].flat().some((w) => fits(g, w)), `Pito → ${brief}`).toBe(true);
  });
}));
