import { describe, expect, it } from 'vitest';
import { allocateSavings } from './goalPlan';

describe('allocateSavings', () => {
  it('couvre les échéances avant le reste', () => {
    const r = allocateSavings(30000, [
      { id: 'moto', left: 200000, need: 20000, priority: 2 },
      { id: 'urgence', left: 50000, need: 0, priority: 1 },
    ]);
    expect(r.get('moto')).toBeGreaterThanOrEqual(20000);
    expect((r.get('moto') ?? 0) + (r.get('urgence') ?? 0)).toBeLessThanOrEqual(30000);
    expect(r.get('urgence')).toBeGreaterThan(0);
  });
  it('ne dépasse jamais ce qui manque', () => {
    const r = allocateSavings(100000, [{ id: 'a', left: 10000, need: 0, priority: 1 }, { id: 'b', left: 5000, need: 0, priority: 3 }]);
    expect(r.get('a')).toBe(10000);
    expect(r.get('b')).toBe(5000);
  });
  it('rien à répartir', () => {
    expect(allocateSavings(0, [{ id: 'a', left: 1000, need: 500, priority: 1 }]).size).toBe(0);
  });
});
