// Tax Planning Review 3: no plan event or strategy category reaches a screen as its raw code.
import { describe, expect, it } from 'vitest';
import {
  STRATEGY_CATEGORY_LABELS,
  StrategyCategory,
  TAX_PLAN_EVENT_LABELS,
  TaxPlanEventKind,
} from '../../src/index.js';

const inWords = (labels: Record<string, string>, codes: readonly string[]) => {
  expect(Object.keys(labels).sort()).toEqual([...codes].sort());
  for (const code of codes) {
    expect(labels[code]?.trim(), code).toBeTruthy();
    expect(labels[code], code).not.toMatch(/^[A-Z_]+$/);
  }
};

describe('tax planning labels', () => {
  it('every tax plan event has a label for the history', () => {
    inWords(TAX_PLAN_EVENT_LABELS, TaxPlanEventKind.options);
  });

  it('every strategy category has a label', () => {
    inWords(STRATEGY_CATEGORY_LABELS, StrategyCategory.options);
  });
});
