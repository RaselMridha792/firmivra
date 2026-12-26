// Unit: Tax Planning Review 3 (R13). The starter strategies every new firm's library begins with:
// the set itself fits what the library and the database take, each one reads the figure its
// screening rule reads, and the copy runs only for a firm with no strategy at all.
import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@firmivra/db';
import { CreatePlanningStrategyRequest } from '@firmivra/types';
import { INPUT_KEYS } from '../../src/tax-planning/catalog.js';
import { RULES } from '../../src/tax-planning/screening.service.js';
import {
  addStarterStrategies,
  STARTER_STRATEGIES,
  starterStrategyRows,
} from '../../src/tax-planning/starter-strategies.js';

const FIRM = '0199c0e0-0a00-7000-8000-00000000000a';

describe('the starter strategies', () => {
  it('are strategies the library itself would take, with names unique ignoring case', () => {
    expect(STARTER_STRATEGIES.length).toBeGreaterThan(0);
    for (const s of STARTER_STRATEGIES) {
      const parsed = CreatePlanningStrategyRequest.safeParse(s);
      expect(parsed.success, `${s.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      // The database's own limits (tax_planning_strategies_shape).
      expect(s.name.length).toBeLessThanOrEqual(120);
      expect(s.description.length).toBeLessThanOrEqual(2000);
      for (const key of s.requiredInputs) expect(INPUT_KEYS.has(key), key).toBe(true);
    }
    const names = STARTER_STRATEGIES.map((s) => s.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every screening rule a strategy that reads its figure', () => {
    for (const rule of RULES) {
      expect(
        STARTER_STRATEGIES.some((s) => s.requiredInputs.includes(rule.inputKey)),
        rule.id,
      ).toBe(true);
    }
  });

  it("become the firm's own rows, in the shape the library writes", () => {
    const rows = starterStrategyRows(FIRM);
    expect(rows).toHaveLength(STARTER_STRATEGIES.length);
    for (const [i, row] of rows.entries()) {
      const s = STARTER_STRATEGIES[i]!;
      expect(row).toEqual({
        businessId: FIRM,
        name: s.name,
        category: s.category,
        description: s.description,
        defaultPriority: s.defaultPriority,
        eligibility: { criteria: s.eligibility },
        requiredInputs: s.requiredInputs,
        requiredDocuments: s.requiredDocuments,
        implementationChecklist: s.implementationChecklist.map((label) => ({ label })),
      });
    }
  });
});

describe('addStarterStrategies', () => {
  const txWith = (existing: { id: string } | null) => {
    const findFirst = vi.fn().mockResolvedValue(existing);
    const createMany = vi.fn().mockResolvedValue({ count: STARTER_STRATEGIES.length });
    const tx = { taxPlanningStrategy: { findFirst, createMany } } as unknown as TxClient;
    return { tx, findFirst, createMany };
  };

  it('copies the set into a firm with no strategy, scoped to that firm', async () => {
    const { tx, findFirst, createMany } = txWith(null);
    expect(await addStarterStrategies(tx, FIRM)).toBe(STARTER_STRATEGIES.length);
    // Any strategy counts, also an archived one: the check has no other filter.
    expect(findFirst).toHaveBeenCalledWith({ where: { businessId: FIRM }, select: { id: true } });
    expect(createMany).toHaveBeenCalledWith({
      data: starterStrategyRows(FIRM),
      skipDuplicates: true,
    });
  });

  it('leaves a firm that has any strategy exactly as it is', async () => {
    const { tx, createMany } = txWith({ id: '0199c0e0-0a00-7000-8000-00000000000b' });
    expect(await addStarterStrategies(tx, FIRM)).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });
});
