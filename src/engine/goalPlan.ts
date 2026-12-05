/** Répartit un montant à épargner entre des objectifs : d'abord ce qu'il faut pour tenir les échéances (par priorité), puis le reste au prorata de la priorité. */
export interface GoalNeed { id: string; left: number; need: number; priority: 1 | 2 | 3 }

export function allocateSavings(amount: number, goals: GoalNeed[]): Map<string, number> {
  const out = new Map<string, number>();
  let rest = Math.max(0, Math.round(amount));
  const open = goals.filter((g) => g.left > 0).sort((a, b) => a.priority - b.priority);
  for (const g of open) {
    const give = Math.min(rest, Math.max(0, Math.min(g.need, g.left)));
    if (give > 0) { out.set(g.id, give); rest -= give; }
  }
  // Le reste, au poids de la priorité (1 : 3 parts, 2 : 2 parts, 3 : 1 part), sans dépasser ce qui manque.
  for (let round = 0; round < 5 && rest > 0; round++) {
    const room = open.filter((g) => (out.get(g.id) ?? 0) < g.left);
    const weight = room.reduce((n, g) => n + (4 - g.priority), 0);
    if (!weight) break;
    let used = 0;
    for (const g of room) {
      const share = Math.floor((rest * (4 - g.priority)) / weight);
      const give = Math.min(share, g.left - (out.get(g.id) ?? 0));
      if (give > 0) { out.set(g.id, (out.get(g.id) ?? 0) + give); used += give; }
    }
    if (!used) break;
    rest -= used;
  }
  return out;
}
