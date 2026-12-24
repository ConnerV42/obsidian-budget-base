import { describe, expect, it } from 'vitest';
import { parseBudgetMarkdown, serializeBudgetMarkdown } from '../../src/parser';
import { benchMonths, benchNotes } from './vault.mjs';

describe('bench notes', () => {
  it('counts the months from today, also over a new year', () => {
    expect(benchMonths(new Date(2026, 11, 31))).toEqual({ previous: '2026-11', current: '2026-12', next: '2027-01' });
  });

  it('are budgets that the plugin can read and write', () => {
    const budgets = Object.entries(benchNotes(new Date(2026, 11, 1))).filter(([name]) => name.startsWith('budget/'));
    expect(budgets).toHaveLength(3);
    for (const [, text] of budgets) {
      const data = parseBudgetMarkdown(text);
      expect(data?.type).toBe('budget');
      expect(serializeBudgetMarkdown(data)).toContain('takeHome: 675');
    }
  });
});
