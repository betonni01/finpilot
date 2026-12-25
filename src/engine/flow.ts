/**
 * Conversation de Pito pour faire une action de bout en bout : il remplit ce qu'il a compris, demande ce qui manque
 * (une question à la fois), récapitule, accepte une correction, puis attend le « oui ». Règles locales, aucun service externe.
 * Ce fichier ne touche pas aux données : l'enregistrement est fait par src/voice/actions.ts après confirmation.
 */
import { bits, cleanNames, cleanPerson, cleanText, findPhone, plain, type Bits } from './spoken';
import { NO, YES } from './voice';
import { FLOWS } from './flows';
import { fmtDate, type DStr } from './date';
import { fmt } from './money';
import type { Ledger } from './ledger';
import type { Snapshot } from './types';
import type { Feature } from '../plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Data = Record<string, any>;
export interface FlowEnv { s: Snapshot; L: Ledger; ref: DStr; main: string; /** limites de la formule (nombre de tontines, de membres) */ limit?: (k: string) => number | undefined; has?: (f: Feature) => boolean }
export interface Opt { id: string; label: string; /** autres façons de le dire, sans accents */ words?: string[] }
type Say = string | ((d: Data, e: FlowEnv) => string);

export interface Slot {
  key: string;
  /** nom de la ligne dans le récapitulatif */ label: string;
  kind: 'amount' | 'person' | 'text' | 'date' | 'choice' | 'names' | 'phone' | 'bool';
  ask?: Say;
  /** demandé, mais on peut répondre « non » ou « passe » */ optional?: boolean;
  /** jamais demandé : une valeur par défaut, affichée et corrigeable */ silent?: boolean;
  /** affiché, mais pas modifiable à la voix */ fixed?: boolean;
  /** date d'une chose déjà faite */ past?: boolean;
  when?: (d: Data, e: FlowEnv) => boolean;
  options?: (d: Data, e: FlowEnv) => Opt[];
  /** lecture propre à cette case, essayée en premier */ parse?: (t: string, d: Data, e: FlowEnv, said: string) => unknown;
  show?: (d: Data, e: FlowEnv) => string | undefined;
  /** mots qui désignent cette case quand on corrige */ words?: RegExp;
}
export interface FlowDef {
  id: string;
  title: Say;
  /** première question quand rien n'a été dit : on laisse tout dire d'un coup */ open?: Say;
  slots: Slot[];
  feature?: Feature;
  /** suppression, déconnexion : la voix est revérifiée à chaque fois */ danger?: boolean;
  /** rien à corriger case par case : « non » abandonne */ noFix?: boolean;
  /** calcule des cases à partir des autres (3 sacs à 5 000 chacun) */ derive?: (d: Data, e: FlowEnv) => Data | null;
  /** impossible pour l'instant : la raison */ block?: (d: Data, e: FlowEnv) => string | undefined;
  warn?: (d: Data, e: FlowEnv) => string | undefined;
  recap: (d: Data, e: FlowEnv) => string;
  /** question complète de confirmation, à la place du récapitulatif (« Veux-tu vraiment te déconnecter ? ») */ question?: Say;
  done: Say;
  /** remplit les cases à partir de l'élément choisi (modification) */ load?: (d: Data, e: FlowEnv) => Data;
  page: string;
}
export interface FlowState { id: string; data: Data; passed: string[]; /** on attend « que veux-tu changer ? » */ fix?: boolean; /** case redemandée après « change le montant » */ redo?: string }

export const say = (x: Say | undefined, d: Data, e: FlowEnv) => (typeof x === 'function' ? x(d, e) : x ?? '');
export const defOf = (st: FlowState): FlowDef => FLOWS[st.id];
const visible = (st: FlowState, e: FlowEnv) => defOf(st).slots.filter((x) => !x.when || x.when(st.data, e));
const has = (v: unknown) => v !== undefined && v !== null && v !== '';

export const CANCEL = /^(?:non )?(?:annule[rz]?|stop|arrete[rz]?|laisse(?: tomber)?|laisse ca|oublie|abandonne[rz]?|quitte[rz]?|tant pis|ferme|pas maintenant)\b/;
const SKIP = /^(?:non|nan|aucune?|rien|pas de|pas d'|pas (?:besoin|encore|prevu)|sans|passe|suivant|plus tard|je (?:ne )?sais pas|je (?:n'en )?(?:ai )?pas|y a pas|il n'y a pas|il y a pas|peu importe|comme tu veux|n'importe)\b/;
const REPEAT = /^(?:repete[rz]?|redis|redire|pardon|quoi|comment|hein|j'ai pas (?:compris|entendu)|je n'ai pas (?:compris|entendu))\b/;

const ORD: [RegExp, number][] = [[/\b(?:le |la )?(?:premiere?|1er|1ere|numero 1)\b/, 0], [/\b(?:le |la )?(?:deuxieme|seconde?|numero 2)\b/, 1], [/\b(?:le |la )?(?:troisieme|numero 3)\b/, 2], [/\b(?:le |la )?(?:quatrieme|numero 4)\b/, 3], [/\b(?:le |la )?derniere?\b/, -1]];
const has_ = (t: string, w: string) => ` ${t} `.includes(` ${w} `);
/** Choix nommé dans la phrase. loose : un seul mot du nom suffit (réponse à la question). */
export function pickOption(t: string, opts: Opt[], loose = true): string | undefined {
  const named = opts.map((o) => ({ o, n: plain(o.label) }));
  const full = named.filter(({ o, n }) => has_(t, n) || o.words?.some((w) => has_(t, w))).sort((a, b) => b.n.length - a.n.length);
  if (full.length) return full[0].o.id;
  const words = named.map(({ o, n }) => ({ o, k: n.split(' ').filter((w) => w.length > 3 && !COMMON.has(w) && has_(t, w)).length })).filter((x) => x.k).sort((a, b) => b.k - a.k);
  if (words.length && (words.length === 1 || words[0].k > words[1].k)) return words[0].o.id;
  if (!loose) return undefined;
  for (const [re, i] of ORD) if (re.test(t)) return opts[i < 0 ? opts.length - 1 : i]?.id;
  return undefined;
}
const COMMON = new Set('tontine cotisation compte dette pour avec dans mois banque argent projet budget objectif epargne money cash facture depense franc francs'.split(' '));

/** Valeur dite pour une case. current : c'est la réponse à la question posée. */
function read(x: Slot, b: Bits, said: string, st: FlowState, e: FlowEnv, current: boolean): unknown {
  const own = x.parse?.(b.t, st.data, e, said);
  if (has(own) && (x.kind !== 'choice' || !x.options || x.options(st.data, e).some((o) => o.id === own))) return own;
  switch (x.kind) {
    case 'amount': return b.amount ? { v: b.amount, cur: b.currency } : undefined;
    case 'date': return b.date;
    case 'choice': return pickOption(b.t, x.options?.(st.data, e) ?? [], current);
    case 'phone': return findPhone(b.t) ?? undefined;
    case 'bool': return !current ? undefined : YES.test(b.t) ? true : NO.test(b.t) || SKIP.test(b.t) ? false : undefined;
    case 'names': return current ? cleanNames(said) : undefined;
    case 'person': return current && !/^pour /.test(b.rest) ? cleanPerson(b.rest, said) : undefined;
    case 'text': return current ? cleanText(b.rest, said) : undefined;
  }
}
function put(st: FlowState, x: Slot, v: unknown): FlowState {
  const data = { ...st.data };
  if (x.kind === 'amount' && v && typeof v === 'object') { data[x.key] = (v as { v: number }).v; data.currency = (v as { cur?: string }).cur ?? data.currency; }
  else data[x.key] = v;
  return { ...st, data, passed: st.passed.filter((k) => k !== x.key) };
}

/** Choisit tout seul quand il n'y a qu'une possibilité, et charge l'élément à modifier. */
export function settle(st: FlowState, e: FlowEnv): FlowState {
  let cur = st;
  const def = defOf(st);
  for (let i = 0; i < 3; i++) {
    for (const x of visible(cur, e)) {
      if (x.kind !== 'choice' || cur.data.unknown || x.silent || x.optional || has(cur.data[x.key]) || cur.redo === x.key) continue;
      const o = x.options?.(cur.data, e) ?? [];
      if (o.length === 1) cur = put(cur, x, o[0].id);
    }
    if (def.load && has(cur.data.editId) && !cur.data.loaded) cur = { ...cur, data: { ...def.load(cur.data, e), ...cur.data, loaded: true }, fix: true };
  }
  return cur;
}

/** Prochaine question, ou null quand tout est là. */
export function nextSlot(st: FlowState, e: FlowEnv): Slot | null {
  const vis = visible(st, e);
  if (st.redo) { const r = vis.find((x) => x.key === st.redo); if (r) return r; }
  return vis.find((x) => !x.silent && !x.fixed && x.ask && !has(st.data[x.key]) && !st.passed.includes(x.key)) ?? null;
}

export interface Turn { st: FlowState; /** ce que Pito dit */ say: string; stage: 'ask' | 'confirm' | 'fix' | 'blocked' | 'yes' | 'cancel'; slot?: Slot }

const listOf = (o: Opt[]) => o.slice(0, 5).map((x) => x.label);
export function askText(x: Slot, st: FlowState, e: FlowEnv): string {
  if (st.data.doubt && x.kind === 'amount' && st.redo === x.key) return st.data.doubt;
  const q = say(x.ask, st.data, e) || `${x.label} : que dois-je mettre ?`;
  const o = x.kind === 'choice' ? x.options?.(st.data, e) ?? [] : [];
  return o.length > 1 && o.length <= 6 && !/ou /.test(q) ? `${q} ${listOf(o).slice(0, -1).join(', ')} ou ${listOf(o).slice(-1)[0]} ?`.replace(/\?\s+(.)/, (_, c) => `? ${c}`) : q;
}

/** Après chaque réponse : question suivante, blocage, ou récapitulatif. */
export function turn(state: FlowState, e: FlowEnv, lead = '', fresh = false): Turn {
  let st = settle(state, e);
  const def = defOf(st);
  // « Remboursement ou autre dépense ? » : la réponse mène à la bonne action.
  if (st.data.alts && st.data.pick != null) return turn(st.data.alts[Number(st.data.pick)].st, e, '', true);
  const more = def.derive?.(st.data, e);
  if (more) st = { ...st, data: { ...st.data, ...more } };
  const L = (s: string) => (lead ? `${lead} ${s}` : s);
  if (st.data.unknown) return { st, say: L(st.data.unknown), stage: 'blocked' };
  const why = def.block?.(st.data, e);
  if (why) return { st, say: L(why), stage: 'blocked' };
  const x = nextSlot(st, e);
  if (x && !(st.fix && x.key === 'reason')) {
    const nothing = fresh && def.open && !st.data.edit && !visible(st, e).some((y) => !y.silent && !y.fixed && y.kind !== 'choice' && has(st.data[y.key]));
    return { st, say: L(nothing ? say(def.open, st.data, e) : askText(x, st, e)), stage: 'ask', slot: x };
  }
  if (st.fix) return { st, say: L(`${def.recap(st.data, e)} Que veux-tu changer ?`), stage: 'fix' };
  const w = def.warn?.(st.data, e);
  if (def.question) return { st, say: L(`${say(def.question, st.data, e)}${w ? ` ${w}` : ''}`), stage: 'confirm' };
  return { st, say: L(`Je récapitule. ${def.recap(st.data, e)}${w ? ` ${w}` : ''} Puis-je confirmer ?`), stage: 'confirm' };
}

export function begin(id: string, data: Data, e: FlowEnv, said?: string): FlowState {
  let st = settle({ id, data, passed: [] }, e);
  if (said) st = absorb(st, said, e, null);
  return settle(st, e);
}

/** Range dans les cases vides tout ce qu'une phrase contient. */
export function absorb(st: FlowState, said: string, e: FlowEnv, current: Slot | null): FlowState {
  let cur = st;
  const vis = visible(st, e);
  const b = bits(said, e.ref, e.main, (current ?? vis.find((x) => x.kind === 'date'))?.past);
  if (current) {
    const v = read(current, b, said, st, e, true);
    if (has(v)) cur = { ...put(cur, current, v), redo: undefined };
  }
  for (const x of vis) {
    if (x === current || x.fixed || (has(st.data[x.key]) && !x.silent)) continue;
    // Une réponse libre (un nom) ne remplit pas une autre case de texte ; un choix doit être nommé clairement.
    const v = read(x, b, said, cur, e, false);
    if (has(v) && !(current?.kind === x.kind && has(cur.data[current.key]))) cur = put(cur, x, v);
  }
  // Montant et objet dans la même réponse (« 2 000 francs, zém ») : ce qui reste est le nom.
  if (current?.kind === 'amount' && has(cur.data[current.key])) {
    const name = visible(cur, e).find((x) => (x.kind === 'text' || x.kind === 'person') && !x.silent && x.key !== 'reason' && !has(cur.data[x.key]));
    const rest = b.rest.replace(/\b(?:environ|a peu pres|a peu|seulement|exactement|juste|je crois|je pense|a payer|en tout|ca fait|j'ai (?:depense|paye|recu|achete)|je dois|il y a|y a|combien)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const v = name && rest ? (name.kind === 'person' ? cleanPerson(rest, said) : cleanText(rest, said)) : undefined;
    if (v) cur = put(cur, name!, v);
  }
  return cur;
}

/** Réponse à une question. */
export function answer(st: FlowState, said: string, e: FlowEnv): Turn {
  const x = nextSlot(st, e);
  const t = plain(said);
  if (CANCEL.test(t)) return { st, say: 'D\'accord, j\'annule. Rien n\'est enregistré.', stage: 'cancel' };
  if (!x) return confirm(st, said, e);
  if (REPEAT.test(t)) return turn(st, e);
  const next = absorb(st, said, e, x);
  if (!has(next.data[x.key]) || (st.redo === x.key && next.redo)) {
    if (x.optional && SKIP.test(t)) return turn({ ...next, redo: undefined, passed: [...next.passed, x.key], data: { ...next.data, [x.key]: undefined } }, e);
    // Une autre case a été remplie : on avance, la question reviendra.
    if (JSON.stringify(next.data) !== JSON.stringify(st.data)) return turn(next, e);
    return { st, say: `Je n'ai pas bien compris. ${askText(x, st, e)}`, stage: 'ask', slot: x };
  }
  return turn(next, e);
}

const DEFWORDS: Record<Slot['kind'], RegExp> = {
  amount: /\b(?:montant|somme|prix|chiffre)\b/, date: /\b(?:date|echeance|jour)\b/, person: /\b(?:personne|nom|prenom)\b/, text: /\b(?:nom|libelle|objet)\b/,
  choice: /(?!)/, names: /\b(?:membres?|participants?|noms)\b/, phone: /\b(?:numero|telephone)\b/, bool: /(?!)/,
};
const FIXLEAD = /^(?:(?:oui|non|nan|pas|mais|plutot|en fait|attends|change[rz]?|corrige[rz]?|modifie[rz]?|remplace[rz]?|mets|met|mettre|repousse|reporte|c'est|c'etait|ce n'est pas ca|c'est pas ca|je veux|il faut|la|le|les|l'|moi)(?=\s|$)\s*)+/;

/** Correction pendant le récapitulatif : « non, c'est 6 000 », « change la date au 20 janvier », « le montant ». */
export function applyFix(st: FlowState, said: string, e: FlowEnv): FlowState | null {
  const vis = visible(st, e).filter((x) => !x.fixed && x.key !== 'editId' && x.key !== 'reason');
  const t = plain(said).replace(FIXLEAD, '');
  const named = vis.map((x) => ({ x, m: t.match(x.words ?? DEFWORDS[x.kind]) })).filter((y) => y.m).sort((a, b) => a.m!.index! - b.m!.index!)[0];
  const done = (n: FlowState): FlowState => ({ ...n, fix: false, redo: undefined });
  if (named) {
    const tail = t.slice(named.m!.index! + named.m![0].length).replace(/^\s*(?:c'est|c'etait|est|sera|devient|en|a|au|par|pour|sur|de|du|il faut|mets|plutot)\s+/g, '').trim();
    const v = tail ? read(named.x, { ...bits(tail, e.ref, e.main, named.x.past) }, tailOf(said, tail), st, e, true) : undefined;
    return has(v) ? done(put(st, named.x, v)) : { ...st, fix: false, redo: named.x.key };
  }
  const b = bits(t, e.ref, e.main, vis.find((x) => x.kind === 'date')?.past);
  let cur = st;
  let n = 0;
  for (const x of vis) {
    if (x.kind === 'person' || x.kind === 'text' || x.kind === 'names' || x.kind === 'bool') continue;
    const v = read(x, b, said, cur, e, false);
    const same = x.kind === 'amount' ? (v as { v: number } | undefined)?.v === cur.data[x.key] : v === cur.data[x.key];
    if (has(v) && !same && !(x.kind === 'amount' && n)) { cur = put(cur, x, v); n++; }
  }
  if (n) return done(cur);
  const who = vis.find((x) => x.kind === 'person') ?? vis.find((x) => x.kind === 'text' && !x.silent);
  if (who && /\b(?:c'est|a|pour|mets|plutot|appelle)\b|^non \S+$/.test(plain(said)) && b.rest) {
    const v = who.kind === 'person' ? cleanPerson(b.rest, said) : cleanText(b.rest, said);
    if (v && v !== st.data[who.key]) return done(put(st, who, v));
  }
  return null;
}
/** Fin de la phrase d'origine (avec accents et majuscules) qui correspond aux derniers mots. */
const tailOf = (said: string, tail: string) => said.trim().split(/\s+/).slice(-Math.max(1, tail.split(' ').length + 1)).join(' ');

/** Réponse au récapitulatif. */
export function confirm(st: FlowState, said: string, e: FlowEnv): Turn {
  const t = plain(said);
  const yes = YES.test(t) || /^(?:je veux|confirmer|je valide|valider|affirmatif|correct|c'est (?:correct|exact|bien ca|ok)|vas y|allez y|allez|go|absolument|voila|bien sur|enregistre)\b/.test(t);
  if (!st.fix && yes && !/\b(?:mais|sauf|plutot|change|corrige|modifie|attends|pas)\b/.test(t)) return { st, say: '', stage: 'yes' };
  if (CANCEL.test(t)) return { st, say: 'D\'accord, j\'annule. Rien n\'est enregistré.', stage: 'cancel' };
  if (REPEAT.test(t)) return turn(st, e);
  const fixed = applyFix(st, said, e);
  if (fixed) return turn(fixed, e, 'D\'accord.');
  if (st.fix) return { st, say: 'Je n\'ai pas compris. Dis par exemple « le montant est 6 000 » ou « change la date ». Sinon, dis « annule ».', stage: 'fix' };
  if (NO.test(t)) {
    if ((defOf(st).danger && !defOf(st).load) || defOf(st).noFix) return { st, say: 'D\'accord, je ne fais rien.', stage: 'cancel' };
    return { st: { ...st, fix: true }, say: 'D\'accord. Que veux-tu changer ? Par exemple « le montant est 6 000 ». Ou dis « annule ».', stage: 'fix' };
  }
  return { st, say: 'Je n\'ai pas compris. Dis « oui » pour confirmer, « non » pour corriger, ou « annule ».', stage: 'confirm' };
}

/** Lignes du récapitulatif à l'écran. */
export function rows(st: FlowState, e: FlowEnv): { key: string; k: string; v: string; editable: boolean }[] {
  return visible(st, e).flatMap((x) => {
    if (x.key === 'editId') return [];
    const v = x.show ? x.show(st.data, e) : shown(x, st, e);
    return v ? [{ key: x.key, k: x.label, v, editable: !x.fixed }] : [];
  });
}
function shown(x: Slot, st: FlowState, e: FlowEnv): string | undefined {
  const v = st.data[x.key];
  if (!has(v)) return undefined;
  if (x.kind === 'amount') return fmt(v, st.data.currency ?? e.main);
  if (x.kind === 'date') return fmtDate(v, 'long');
  if (x.kind === 'choice') return x.options?.(st.data, e).find((o) => o.id === v)?.label ?? String(v);
  if (x.kind === 'names') return (v as string[]).join(', ');
  if (x.kind === 'bool') return v ? 'oui' : 'non';
  return String(v);
}

/** La phrase répond-elle déjà à la question en cours ? Sert à ne pas faire attendre après « cinq mille ». */
export function answersNow(st: FlowState, said: string, e: FlowEnv): boolean {
  const x = nextSlot(st, e);
  const t = plain(said);
  return CANCEL.test(t) || (!!x && (has(read(x, bits(said, e.ref, e.main, x.past), said, st, e, true)) || (!!x.optional && SKIP.test(t))));
}
/** Parmi ce que le téléphone croit avoir entendu, la proposition qui répond le mieux à la question en cours. */
export function pickAnswer(cands: string[], st: FlowState, e: FlowEnv): string {
  const ok = (c: string) => {
    const x = nextSlot(st, e);
    const t = plain(c);
    if (CANCEL.test(t)) return true;
    if (!x) return YES.test(t) || NO.test(t) || !!applyFix(st, c, e);
    return has(read(x, bits(c, e.ref, e.main, x.past), c, st, e, true)) || (!!x.optional && SKIP.test(t));
  };
  return cands.find(ok) ?? cands[0] ?? '';
}
