import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Delete, Paperclip, Trash2 } from 'lucide-react';
import { useData, useOptions } from '../state';
import { Button, Field, Input, Modal, MoneyInput, Select, Textarea, Toggle, useUI, Badge, cx } from './ui';
import { addDoc, convertBetween, executeOccurrence, newTx, save } from '../db/repo';
import { nowIso, uid } from '../db/db';
import { addDays, addMonths, fmtDate, today } from '../engine/date';
import { curShort, dec, fmt, payCurrencies, rateOf, toMajor, toMinor } from '../engine/money';
import { findDuplicate } from '../engine/insights';
import type { Freq, Rule, RuleKind, Tx, TxKind } from '../engine/types';

export const KIND_LABEL: Record<TxKind, string> = {
  expense: 'Dépense', income: 'Revenu', transfer: 'Transfert', debt_borrow: 'Emprunt reçu', debt_repay: 'Remboursement de dette',
  loan_out: 'Prêt accordé', loan_back: 'Remboursement reçu',
};
export const FREQ_LABEL: Record<Freq, string> = { once: 'Une seule fois', daily: 'Chaque jour', weekly: 'Chaque semaine', monthly: 'Chaque mois', quarterly: 'Chaque trimestre', yearly: 'Chaque année' };
export const RULE_KIND_LABEL: Record<RuleKind, string> = { income: 'Revenu', expense: 'Facture ou dépense', saving: 'Épargne programmée', debt_repay: 'Remboursement de dette', loan_back: 'Remboursement attendu', transfer: 'Transfert' };
export const METHODS = ['Carte bancaire', 'Virement', 'Prélèvement', 'Espèces', 'Mobile money', 'Chèque', 'Autre'].map((m) => ({ value: m, label: m }));

/** Catégories les plus courantes au Bénin, montrées en premier tant qu'on n'a pas d'habitudes. */
const COMMON_CATS = ['courses', 'deplacements', 'telephone', 'restaurants', 'electricite', 'eau', 'loyer', 'sante', 'carburant', 'cotisations', 'aide-familiale', 'divers', 'salaire', 'commerce', 'prestations', 'freelance', 'dons-recus', 'remb-recu'];

export function TxForm({ open, onClose, initial, onDelete }: { open: boolean; onClose: () => void; initial?: Partial<Tx>; onDelete?: () => void }) {
  const { s, L, main } = useData();
  const o = useOptions();
  const ui = useUI();
  const editing = !!initial?.id;
  const [t, setT] = useState<Partial<Tx>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [recurring, setRecurring] = useState(false);
  const [freq, setFreq] = useState<Freq>('monthly');
  const [more, setMore] = useState(false);
  /** Devise dans laquelle la personne a payé, si ce n'est pas celle du compte (null = celle du compte). */
  const [foreign, setForeign] = useState<string | null>(null);
  const manualFx = useRef(false);
  useEffect(() => {
    if (!open) return;
    setMore(!!initial?.id);
    const firstAcc = s.accounts.find((a) => !a.archived && !a.projectId)?.id ?? s.accounts[0]?.id;
    setT({ kind: 'expense', date: today(), accountId: firstAcc, label: '', ...initial });
    setForeign(initial?.origCurrency && initial.origCurrency !== L.accCur(initial.accountId ?? firstAcc) ? initial.origCurrency : null);
    manualFx.current = !!initial?.origCurrency;
    setFiles([]); setRecurring(false);
  }, [open]); // eslint-disable-line
  const set = (p: Partial<Tx>) => setT((x) => ({ ...x, ...p }));
  const cur = L.accCur(t.accountId);
  const toCur = L.accCur(t.toAccountId);
  const payCur = foreign && foreign !== cur ? foreign : cur;
  const isForeign = payCur !== cur;
  const payKnown = !isForeign || (Number.isFinite(rateOf(payCur, L.main, s.rates)) && Number.isFinite(rateOf(cur, L.main, s.rates)));
  const entered = isForeign ? t.origAmount ?? null : t.amount ?? null;
  const setEntered = (v: number | null) => (isForeign ? set({ origAmount: v ?? 0 }) : set({ amount: v ?? 0 }));
  const pickCur = (c: string) => {
    const was = entered ? toMinor(toMajor(entered, payCur), c) : entered;
    manualFx.current = false;
    if (c === cur) { setForeign(null); set({ amount: was ?? 0, origAmount: undefined, origCurrency: undefined }); }
    else { setForeign(c); set({ origAmount: was ?? 0, origCurrency: c, ...(isForeign ? {} : { amount: 0 }) }); }
  };
  // Le compte choisi est déjà dans la devise payée : plus de conversion.
  useEffect(() => {
    if (open && foreign && foreign === cur) { setForeign(null); set({ amount: t.origAmount || t.amount || 0, origAmount: undefined, origCurrency: undefined }); }
  }, [cur]); // eslint-disable-line
  // Montant sur le compte = montant payé converti au taux enregistré (corrigeable à la main).
  useEffect(() => {
    if (!open || !isForeign || manualFx.current) return;
    if (!t.origAmount || !payKnown) { if (!t.origAmount) set({ amount: 0 }); return; }
    let cancel = false;
    convertBetween(t.origAmount, payCur, cur).then((v) => { if (!cancel && !manualFx.current && v > 0) set({ amount: v }); });
    return () => { cancel = true; };
  }, [open, isForeign, t.origAmount, payCur, cur, payKnown]); // eslint-disable-line
  const kind = (t.kind ?? 'expense') as TxKind;
  const isDebtKind = ['debt_borrow', 'debt_repay', 'loan_out', 'loan_back'].includes(kind);
  const project = s.projects.find((p) => p.id === t.projectId);
  const dup = useMemo(() => (t.amount && t.accountId && t.date ? findDuplicate(s.txs, { id: t.id ?? '', accountId: t.accountId, amount: t.amount, date: t.date, label: t.label ?? '' }) : undefined), [t.amount, t.accountId, t.date, t.label, s.txs, t.id]);
  const topCats = useMemo(() => {
    const want = kind === 'income' ? 'income' : 'expense';
    const used = new Map<string, number>();
    for (const x of s.txs.slice(-400)) if (x.categoryId && x.kind === kind) used.set(x.categoryId, (used.get(x.categoryId) ?? 0) + 1);
    // Compte neuf : les catégories du quotidien d'abord (sinon l'ordre alphabétique montrait « Abonnement transport », « Assurance »… et cachait Courses).
    const rank = (id: string) => { const i = COMMON_CATS.indexOf(id); return i < 0 ? 99 : i; };
    return s.categories.filter((c) => !c.archived && (c.kind === want || c.kind === 'both')).sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0) || rank(a.id) - rank(b.id)).slice(0, 10);
  }, [s.categories, s.txs, kind]);
  const debtsForKind = o.debts.filter((d) => { const debt = s.debts.find((x) => x.id === d.value); return kind === 'debt_borrow' || kind === 'debt_repay' ? debt?.direction === 'dette' : debt?.direction === 'creance'; });

  const manualRate = useRef<number | null>(null);
  const pair = useRef('');
  const fxKnown = cur === toCur || (Number.isFinite(rateOf(cur, L.main, s.rates)) && Number.isFinite(rateOf(toCur, L.main, s.rates)));
  useEffect(() => {
    if (!open) { manualRate.current = null; pair.current = ''; return; }
    if (kind !== 'transfer' || editing || !t.accountId || !t.toAccountId || cur === toCur || !t.amount || !fxKnown) return;
    const p = `${t.accountId}>${t.toAccountId}`;
    if (pair.current !== p) { pair.current = p; manualRate.current = null; }
    if (manualRate.current != null) {
      const rate = manualRate.current;
      setT((x) => ({ ...x, toAmount: Math.max(0, Math.round((x.amount ?? 0) * rate)) }));
      return;
    }
    let cancel = false;
    convertBetween(t.amount, cur, toCur).then((v) => {
      if (cancel || manualRate.current != null || !(v > 0)) return;
      setT((x) => ({ ...x, toAmount: v }));
    });
    return () => { cancel = true; };
  }, [open, kind, editing, t.amount, t.accountId, t.toAccountId, cur, toCur, fxKnown]);

  async function submit() {
    if (isForeign && !(t.origAmount && t.origAmount > 0)) return ui.toast('Indique un montant', 'err');
    if (!t.amount || t.amount <= 0) return ui.toast(isForeign ? `Taux inconnu : indique le montant en ${curShort(cur) === 'F' ? 'FCFA' : cur} sur le compte` : 'Indique un montant', 'err');
    if (!t.accountId) return ui.toast('Choisis un compte', 'err');
    if (kind === 'transfer' && !t.toAccountId) return ui.toast('Choisis le compte qui reçoit l\'argent (« Vers le compte »).', 'err');
    if (kind === 'transfer' && t.toAccountId === t.accountId) return ui.toast('Le compte de départ et celui qui reçoit doivent être différents.', 'err');
    if (kind === 'transfer' && cur !== toCur && !(t.toAmount && t.toAmount > 0)) return ui.toast(fxKnown ? 'Montant reçu invalide' : 'Taux inconnu : indique le montant reçu', 'err');
    if (isDebtKind && !t.debtId) return ui.toast('Associe la dette ou la créance concernée', 'err');
    const label = t.label?.trim() || (kind === 'transfer' ? `Transfert vers ${o.accName(t.toAccountId)}` : o.cat(t.categoryId)?.name ?? KIND_LABEL[kind]);
    const tx: Tx = { ...newTx({ kind, amount: t.amount, accountId: t.accountId }), ...t, label, kind } as Tx;
    if (kind !== 'transfer') { delete tx.toAccountId; delete tx.toAmount; }
    if (kind === 'transfer' && cur === toCur) tx.toAmount = tx.amount;
    if (isForeign) { tx.origCurrency = payCur; tx.origAmount = t.origAmount; } else { delete tx.origAmount; delete tx.origCurrency; }
    const ids = [...(tx.docIds ?? [])];
    for (const f of files) ids.push((await addDoc(f, kind === 'income' ? 'Revenus' : 'Justificatifs', { type: 'tx', id: tx.id })).id);
    tx.docIds = ids;
    await save('txs', tx, editing ? `Opération modifiée : ${label}` : `Nouvelle opération : ${label}`);
    if (recurring && !editing && (kind === 'expense' || kind === 'income' || kind === 'transfer')) {
      const r: Rule = { id: uid(), label, kind: kind as RuleKind, amount: tx.amount, accountId: tx.accountId, toAccountId: tx.toAccountId, categoryId: tx.categoryId, freq, interval: 1, startDate: freq === 'weekly' ? addDays(tx.date, 7) : addMonths(tx.date, freq === 'monthly' ? 1 : freq === 'quarterly' ? 3 : 12), endDate: null, certainty: 'certaine', essential: !!o.cat(tx.categoryId)?.essential, active: true, payee: tx.payee, projectId: tx.projectId, createdAt: nowIso(), updatedAt: nowIso() };
      await save('rules', r, `Récurrence créée : ${label}`);
    }
    const done = kind === 'income' ? 'Revenu enregistré.' : kind === 'expense' ? 'Dépense enregistrée.' : kind === 'transfer' ? 'Transfert enregistré.' : kind === 'debt_repay' || kind === 'loan_back' ? 'Remboursement enregistré.' : kind === 'debt_borrow' ? 'Dette enregistrée.' : kind === 'loan_out' ? 'Créance enregistrée.' : 'Opération enregistrée.';
    ui.toast(editing ? 'Opération mise à jour.' : done);
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title={editing ? "Modifier l'opération" : 'Nouvelle opération'} footer={<>{editing && onDelete && <Button variant="ghost" className="mr-auto text-rose-600" icon={<Trash2 size={16} />} onClick={onDelete}>Supprimer</Button>}<Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={submit}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-white/5">
          {(['expense', 'income', 'transfer'] as TxKind[]).map((k) => (
            <button key={k} onClick={() => set({ kind: k })} className={cx('rounded-xl py-2.5 text-sm font-bold transition', kind === k ? (k === 'expense' ? 'bg-rose-600 text-white' : k === 'income' ? 'bg-brand-600 text-white dark:bg-brand-500 dark:text-slate-950' : 'bg-sky-600 text-white') : 'text-slate-500 dark:text-slate-400')}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        {!editing && <AmountPad key={payCur} value={entered} currency={payCur} kind={kind} onChange={setEntered} currencies={payCurrencies(cur)} onCurrency={pickCur} verb={kind === 'income' || kind === 'debt_borrow' || kind === 'loan_back' ? 'Reçu en' : kind === 'transfer' ? 'Envoyé en' : 'Payé en'} />}
        {isForeign && (
          <Field label={`Montant sur le compte (${curShort(cur) === 'F' ? 'FCFA' : cur})`} hint={payKnown ? `Calculé au taux enregistré. Corrige-le si ${kind === 'income' ? 'tu as reçu' : 'le compte a été débité de'} un autre montant.` : 'Taux inconnu : indique le montant réellement débité ou reçu sur le compte.'}>
            <MoneyInput value={t.amount || null} onChange={(v) => { manualFx.current = true; set({ amount: v ?? 0 }); }} currency={cur} />
          </Field>
        )}
        {!editing && !isDebtKind && kind !== 'transfer' && (
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {topCats.map((c) => <button key={c.id} onClick={() => set({ categoryId: t.categoryId === c.id ? undefined : c.id })} className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold ring-1 transition', t.categoryId === c.id ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white' : 'ring-slate-200 text-slate-600 dark:ring-white/10 dark:text-slate-300')}><span>{c.icon}</span>{c.name}</button>)}
          </div>
        )}
        {!editing && (
          <button type="button" onClick={() => setMore(!more)} className="flex w-full items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-left text-sm dark:bg-white/5">
            <span className="min-w-0 truncate text-slate-600 dark:text-slate-300"><b className="text-slate-800 dark:text-slate-100">{o.accName(t.accountId)}</b> · {t.date === today() ? 'aujourd\'hui' : fmtDate(t.date ?? today())}{t.label ? ` · ${t.label}` : ''}</span>
            <span className="flex shrink-0 items-center gap-1 font-semibold text-brand-700 dark:text-brand-300">{more ? 'Moins' : 'Détails'}<ChevronDown size={16} className={more ? 'rotate-180 transition' : 'transition'} /></span>
          </button>
        )}
        {(editing || more || isDebtKind || kind === 'transfer') && <>
        {kind !== 'transfer' && <Select value={['expense', 'income', 'transfer'].includes(kind) ? '' : kind} onChange={(e) => set({ kind: (e.target.value || 'expense') as TxKind })}
          options={[{ value: '', label: 'Autres types : dettes et prêts…' }, ...(['debt_borrow', 'debt_repay', 'loan_out', 'loan_back'] as TxKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))]} />}
        <div className="grid grid-cols-2 gap-3">
          {editing && <Field label={isForeign ? `Montant payé (${curShort(payCur)})` : 'Montant'}><MoneyInput value={entered} onChange={setEntered} currency={payCur} autoFocus /></Field>}
          <Field label="Date"><Input type="date" value={t.date ?? ''} onChange={(e) => set({ date: e.target.value })} /></Field>
          {editing && <Field label="Devise"><Select value={payCur} onChange={(e) => pickCur(e.target.value)} options={payCurrencies(cur)} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={kind === 'transfer' ? 'Depuis le compte' : kind === 'income' || kind === 'debt_borrow' || kind === 'loan_back' ? 'Compte crédité' : 'Compte débité'}><Select value={t.accountId ?? ''} onChange={(e) => set({ accountId: e.target.value, ...(e.target.value === t.toAccountId ? { toAccountId: undefined } : {}) })} options={o.accounts} /></Field>
          {kind === 'transfer'
            ? <Field label="Vers le compte"><Select value={t.toAccountId ?? ''} onChange={(e) => set({ toAccountId: e.target.value })} options={[{ value: '', label: 'Choisir…' }, ...o.accounts.filter((a) => a.value !== t.accountId)]} /></Field>
            : isDebtKind
              ? <Field label={kind.startsWith('debt') ? 'Dette concernée' : 'Créance concernée'}><Select value={t.debtId ?? ''} onChange={(e) => set({ debtId: e.target.value })} options={[{ value: '', label: 'Choisir…' }, ...debtsForKind]} /></Field>
              : <Field label="Catégorie"><Select value={t.categoryId ?? ''} onChange={(e) => set({ categoryId: e.target.value || undefined })} options={[{ value: '', label: 'Sans catégorie' }, ...o.catOpts(kind === 'income' ? 'income' : 'expense')]} /></Field>}
        </div>
        {kind === 'transfer' && t.toAccountId && cur !== toCur && (
          <Field label={`Montant reçu (${toCur})`} hint={fxKnown ? 'Calculé avec le taux enregistré. Si tu le corriges, ce taux est conservé quand le montant envoyé change.' : 'Taux inconnu : saisis le montant réellement reçu. Il ne sera pas remis à zéro.'}><MoneyInput value={t.toAmount ?? null} onChange={(v) => { const next = v ?? 0; if (t.amount) manualRate.current = next / t.amount; set({ toAmount: next }); }} currency={toCur} /></Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Libellé"><Input value={t.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="ex. Marché, crédit, transport" /></Field>
          <Field label={kind === 'income' ? 'Source / payeur' : 'Bénéficiaire'}><Input value={t.payee ?? ''} onChange={(e) => set({ payee: e.target.value })} /></Field>
        </div>
        {kind !== 'transfer' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mode de paiement"><Select value={t.method ?? ''} onChange={(e) => set({ method: e.target.value || undefined })} options={[{ value: '', label: 'Non précisé' }, ...METHODS]} /></Field>
            {kind === 'expense'
              ? <Field label="Priorité"><Select value={t.priority ?? ''} onChange={(e) => set({ priority: (e.target.value || undefined) as Tx['priority'] })} options={[{ value: '', label: 'Non précisé' }, { value: 'essentielle', label: 'Essentielle' }, { value: 'utile', label: 'Utile' }, { value: 'confort', label: 'Confort' }]} /></Field>
              : kind === 'income' ? <Field label="Imposable"><div className="flex h-10 items-center"><Toggle checked={!!t.taxable} onChange={(v) => set({ taxable: v })} label={t.taxable ? 'Oui' : 'Non'} /></div></Field> : <div />}
          </div>
        )}
        {(kind === 'expense' || kind === 'income') && o.projects.length > 0 && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Projet associé" hint={t.projectId && L.isPersonal(t.accountId) && kind === 'expense' ? 'Payé depuis un compte personnel : compté comme apport au projet, pas comme consommation.' : undefined}><Select value={t.projectId ?? ''} onChange={(e) => set({ projectId: e.target.value || undefined, phaseId: undefined })} options={[{ value: '', label: 'Aucun' }, ...o.projects]} /></Field>
            {project?.phases.length ? <Field label="Phase"><Select value={t.phaseId ?? ''} onChange={(e) => set({ phaseId: e.target.value || undefined })} options={[{ value: '', label: 'Aucune' }, ...project.phases.map((p) => ({ value: p.id, label: p.name }))]} /></Field> : <div />}
          </div>
        )}
        <Field label="Commentaire"><Textarea value={t.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} rows={2} /></Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <Paperclip size={16} /> {files.length ? `${files.length} justificatif(s)` : 'Joindre un justificatif (photo, PDF)'}
            <input type="file" multiple accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
          </label>
          {!editing && ['expense', 'income', 'transfer'].includes(kind) && (
            <div className="flex items-center gap-2"><Toggle checked={recurring} onChange={setRecurring} label="Répéter" />{recurring && <Select className="h-8 w-36 text-xs" value={freq} onChange={(e) => setFreq(e.target.value as Freq)} options={(['weekly', 'monthly', 'quarterly', 'yearly'] as Freq[]).map((f) => ({ value: f, label: FREQ_LABEL[f] }))} />}</div>
          )}
        </div>
        </>}
        {dup && !isForeign && <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Doublon possible : « {dup.label} » du {fmtDate(dup.date)} pour {fmt(dup.amount, cur)} sur ce compte.</div>}
      </div>
    </Modal>
  );
}

export function RuleForm({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: Partial<Rule> }) {
  const { s, L } = useData();
  const o = useOptions();
  const ui = useUI();
  const [r, setR] = useState<Partial<Rule>>({});
  useEffect(() => {
    if (!open) return;
    setR({ kind: 'expense', freq: 'monthly', interval: 1, startDate: today(), certainty: 'certaine', essential: false, active: true, accountId: s.accounts.find((a) => !a.archived && !a.projectId)?.id, ...initial });
  }, [open]); // eslint-disable-line
  const set = (p: Partial<Rule>) => setR((x) => ({ ...x, ...p }));
  const cur = L.accCur(r.accountId);
  async function submit() {
    if (!r.label?.trim()) return ui.toast('Donne un nom à l\'opération', 'err');
    if (!r.amount) return ui.toast('Indique un montant', 'err');
    if (!r.accountId) return ui.toast('Choisis un compte', 'err');
    if (r.kind === 'saving' && !r.goalId) return ui.toast('Choisis l\'objectif d\'épargne', 'err');
    if ((r.kind === 'debt_repay' || r.kind === 'loan_back') && !r.debtId) return ui.toast('Associe la dette ou la créance', 'err');
    if (r.kind === 'transfer' && !r.toAccountId) return ui.toast('Choisis le compte de destination', 'err');
    const row = { id: uid(), createdAt: nowIso(), updatedAt: nowIso(), ...r } as Rule;
    await save('rules', row, initial?.id ? `Engagement modifié : ${row.label}` : `Engagement créé : ${row.label}`);
    const done = r.kind === 'income' ? 'Revenu enregistré.' : r.kind === 'expense' ? 'Dépense planifiée.' : r.kind === 'saving' ? 'Épargne enregistrée.' : r.kind === 'debt_repay' || r.kind === 'loan_back' ? 'Remboursement enregistré.' : 'Engagement enregistré.';
    ui.toast(initial?.id ? 'Engagement mis à jour.' : done);
    onClose();
  }
  const k = r.kind as RuleKind;
  return (
    <Modal open={open} onClose={onClose} title={initial?.id ? 'Modifier l\'opération planifiée' : 'Nouvelle opération planifiée'} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={submit}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type"><Select value={k} onChange={(e) => set({ kind: e.target.value as RuleKind })} options={(Object.keys(RULE_KIND_LABEL) as RuleKind[]).map((x) => ({ value: x, label: RULE_KIND_LABEL[x] }))} /></Field>
          <Field label="Nom"><Input value={r.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="ex. Loyer, vente, tontine" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Montant"><MoneyInput value={r.amount ?? null} onChange={(v) => set({ amount: v ?? 0 })} currency={cur} /></Field>
          <Field label={k === 'income' || k === 'loan_back' ? 'Compte crédité' : 'Compte débité'}><Select value={r.accountId ?? ''} onChange={(e) => set({ accountId: e.target.value })} options={o.accounts} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Fréquence"><Select value={r.freq} onChange={(e) => set({ freq: e.target.value as Freq })} options={(Object.keys(FREQ_LABEL) as Freq[]).map((f) => ({ value: f, label: FREQ_LABEL[f] }))} /></Field>
          <Field label={r.freq === 'once' ? 'Date prévue' : 'Première échéance'}><Input type="date" value={r.startDate ?? ''} onChange={(e) => set({ startDate: e.target.value })} /></Field>
          <Field label="Fin (optionnelle)"><Input type="date" disabled={r.freq === 'once'} value={r.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} /></Field>
        </div>
        {r.freq !== 'once' && <Field label="Tous les… (intervalle)" hint="ex. 2 = un mois sur deux"><Input type="number" min={1} value={r.interval ?? 1} onChange={(e) => set({ interval: Math.max(1, Number(e.target.value) || 1) })} /></Field>}
        {(k === 'expense' || k === 'income') && <Field label="Catégorie"><Select value={r.categoryId ?? ''} onChange={(e) => set({ categoryId: e.target.value || undefined, essential: !!o.cat(e.target.value)?.essential || r.essential })} options={[{ value: '', label: 'Sans catégorie' }, ...o.catOpts(k === 'income' ? 'income' : 'expense')]} /></Field>}
        {k === 'saving' && <Field label="Objectif d'épargne"><Select value={r.goalId ?? ''} onChange={(e) => set({ goalId: e.target.value })} options={[{ value: '', label: 'Choisir…' }, ...o.goals]} /></Field>}
        {(k === 'debt_repay' || k === 'loan_back') && <Field label={k === 'debt_repay' ? 'Dette' : 'Créance'}><Select value={r.debtId ?? ''} onChange={(e) => set({ debtId: e.target.value })} options={[{ value: '', label: 'Choisir…' }, ...o.debts.filter((d) => s.debts.find((x) => x.id === d.value)?.direction === (k === 'debt_repay' ? 'dette' : 'creance'))]} /></Field>}
        {k === 'transfer' && <Field label="Vers le compte"><Select value={r.toAccountId ?? ''} onChange={(e) => set({ toAccountId: e.target.value })} options={[{ value: '', label: 'Choisir…' }, ...o.accounts.filter((a) => a.value !== r.accountId)]} /></Field>}
        <div className="grid grid-cols-2 gap-3">
          {(k === 'income' || k === 'loan_back') ? (
            <Field label="Certitude" hint="Seuls les revenus certains entrent dans le disponible réel."><Select value={r.certainty} onChange={(e) => set({ certainty: e.target.value as Rule['certainty'] })} options={[{ value: 'certaine', label: 'Certaine (contrat, aide versée)' }, { value: 'probable', label: 'Probable' }, { value: 'incertaine', label: 'Incertaine' }]} /></Field>
          ) : <Field label="Charge essentielle"><div className="flex h-10 items-center"><Toggle checked={!!r.essential} onChange={(v) => set({ essential: v })} label={r.essential ? 'Oui (fonds d\'urgence)' : 'Non'} /></div></Field>}
          {o.projects.length > 0 && <Field label="Projet"><Select value={r.projectId ?? ''} onChange={(e) => set({ projectId: e.target.value || undefined })} options={[{ value: '', label: 'Aucun' }, ...o.projects]} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Bénéficiaire / source"><Input value={r.payee ?? ''} onChange={(e) => set({ payee: e.target.value })} /></Field>
          <Field label="Rappel (jours avant)"><Input type="number" min={0} value={r.reminderDays ?? ''} placeholder={String(s.settings.reminderDays)} onChange={(e) => set({ reminderDays: e.target.value === '' ? undefined : Number(e.target.value) })} /></Field>
        </div>
        <Field label="Notes"><Textarea rows={2} value={r.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
        {initial?.id && <Toggle checked={!!r.active} onChange={(v) => set({ active: v })} label={r.active ? 'Active' : 'Suspendue'} />}
      </div>
    </Modal>
  );
}

/** Confirmer une occurrence planifiée (payé, reçu, partiel). */
export function ExecuteForm({ open, onClose, rule, date, remaining }: { open: boolean; onClose: () => void; rule?: Rule; date?: string; remaining?: number }) {
  const { L } = useData();
  const o = useOptions();
  const ui = useUI();
  const [amount, setAmount] = useState<number | null>(null);
  const [d, setD] = useState(today());
  const [acc, setAcc] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { if (open && rule) { setAmount(remaining ?? rule.amount); setD(today()); setAcc(rule.accountId); setNote(''); } }, [open]); // eslint-disable-line
  if (!rule || !date) return null;
  const cur = L.accCur(acc);
  const income = rule.kind === 'income' || rule.kind === 'loan_back';
  async function go(full?: boolean) {
    if (!amount) return ui.toast('Montant requis', 'err');
    await executeOccurrence(rule!, date!, { amount, actualDate: d, accountId: acc, note, full });
    ui.toast(income ? 'Encaissement enregistré.' : 'Paiement enregistré.');
    onClose();
  }
  return (
    <Modal open={open} onClose={onClose} title={`${income ? 'Encaisser' : 'Payer'} : ${rule.label}`} footer={<>
      <Button variant="ghost" onClick={onClose}>Annuler</Button>
      {amount != null && remaining != null && amount < remaining && <Button onClick={() => go(true)}>Solder avec ce montant</Button>}
      <Button variant="primary" onClick={() => go()}>{amount != null && remaining != null && amount < remaining ? 'Paiement partiel' : 'Confirmer'}</Button>
    </>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-500">Échéance prévue le <b>{fmtDate(date, 'long')}</b>, reste <Badge>{fmt(remaining ?? rule.amount, L.accCur(rule.accountId))}</Badge>. La transaction réelle sera créée et le solde du compte mis à jour.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Montant effectif"><MoneyInput value={amount} onChange={setAmount} currency={cur} /></Field>
          <Field label="Date effective"><Input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field>
        </div>
        <Field label="Compte"><Select value={acc} onChange={(e) => setAcc(e.target.value)} options={o.accounts} /></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Saisie du montant au doigt : gros chiffres, pavé numérique, « 000 » pour le franc CFA. */
function AmountPad({ value, currency, kind, onChange, currencies, onCurrency, verb = 'Payé en' }: { value: number | null; currency: string; kind: TxKind; onChange: (minor: number | null) => void; currencies?: { value: string; label: string }[]; onCurrency?: (c: string) => void; verb?: string }) {
  const decimals = dec(currency) > 0;
  const [txt, setTxt] = useState(value ? String(toMajor(value, currency)).replace('.', ',') : '');
  const push = (k: string) => {
    let next = txt;
    if (k === 'del') next = txt.slice(0, -1);
    else if (k === ',') next = txt.includes(',') || !txt ? txt || '0,' : txt + ',';
    else if (txt.includes(',') && txt.split(',')[1].length >= dec(currency)) return;
    else next = (txt === '0' ? '' : txt) + k;
    if (next.replace(/\D/g, '').length > 12) return;
    setTxt(next);
    const n = Number(next.replace(',', '.'));
    onChange(next && Number.isFinite(n) && n > 0 ? toMinor(n, currency) : null);
  };
  const shown = txt ? Number(txt.replace(',', '.')).toLocaleString('fr-FR', { maximumFractionDigits: dec(currency) }) + (txt.endsWith(',') ? ',' : '') : '0';
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', decimals ? ',' : '000', '0', 'del'];
  return (
    <div>
      <div className={cx('num py-3 text-center text-5xl font-extrabold tracking-tight', kind === 'income' || kind === 'debt_borrow' || kind === 'loan_back' ? 'text-brand-600 dark:text-brand-400' : kind === 'transfer' ? 'text-sky-600' : 'text-slate-900 dark:text-white')}>
        {shown}<span className="ml-2 text-lg font-bold text-slate-500">{curShort(currency)}</span>
      </div>
      {currencies && onCurrency && (
        <div className="-mt-1 mb-3 flex justify-center">
          <label className="relative inline-flex items-center gap-1 rounded-full bg-slate-100 py-1.5 pl-3 pr-2 text-sm font-semibold text-slate-700 dark:bg-white/5 dark:text-slate-200">
            {verb} {currencies.find((c) => c.value === currency)?.label ?? currency}<ChevronDown size={15} />
            <select aria-label="Devise" value={currency} onChange={(e) => onCurrency(e.target.value)} className="absolute inset-0 cursor-pointer text-base opacity-0">
              {currencies.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {keys.map((k) => (
          <button key={k} type="button" aria-label={k === 'del' ? 'Effacer' : k} onClick={() => push(k)}
            className="flex h-14 items-center justify-center rounded-2xl bg-slate-100 text-2xl font-bold text-slate-800 transition active:scale-95 active:bg-slate-200 dark:bg-white/5 dark:text-slate-100 dark:active:bg-white/10">
            {k === 'del' ? <Delete size={22} /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}
