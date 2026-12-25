/**
 * « J'ai fini », « c'est tout » : la phrase qui dit à Pito que c'est à lui de parler (choix de Beto : jamais un simple silence).
 * Sans aucun import, pour rester à l'abri des imports circulaires.
 */
const LETTERS: [RegExp, string][] = [[/[’`]/g, "'"], [/[àâä]/g, 'a'], [/[éèêë]/g, 'e'], [/[îï]/g, 'i'], [/[ôö]/g, 'o'], [/[ùûü]/g, 'u'], [/ç/g, 'c']];
const END = new RegExp("(?:^|[\\s,.;:!?])(?:(?:ok|okay|voila|bon|et|puis|donc|alors)[\\s,.]+)*"
  + "(?:j'ai\\s+(?:tout\\s+)?(?:fini[est]?|finie|fini(?:r|t)|termin(?:e|er|ee))|(?:c'est|s'est|ces|ses|cest|c\\s+est)\\s+(?:tout|tous|tou|toute)(?:\\s+(?:c'est\\s+)?(?:bon|fini))?|voila\\s+c'est\\s+(?:bon|fini))"
  + "(?:[\\s,.]+(?:merci|pito|python|maintenant|pour\\s+moi|tu\\s+peux\\s+(?:parler|repondre|y\\s+aller)))*[\\s.!?…]*$");
/** Texte sans la phrase de fin si elle termine ce qui est dit, sinon null. « C'est tout ce que j'ai dépensé » ne termine rien. */
export function endOfTalk(said: string): string | null {
  let t = said.toLowerCase();
  for (const [re, to] of LETTERS) t = t.replace(re, to);
  if (t.length !== said.length) return null;
  const m = END.exec(t);
  return m ? said.slice(0, m.index).replace(/[\s,;:]+$/, '').trim() : null;
}
/** Enlève aussi une phrase de fin répétée (« j'ai fini, c'est tout »). */
export function withoutEnd(said: string): string {
  let t = said.trim();
  for (let i = 0; i < 3; i++) { const x = endOfTalk(t); if (x === null) return t; t = x; }
  return t;
}
