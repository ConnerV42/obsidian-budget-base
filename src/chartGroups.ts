import type { BudgetItem } from './parser';
import { normalizeTag } from './tagUtils';

export type ChartGroupBy = 'tag' | 'account';

export interface ChartGroup {
  /** Stable id of the group. The group of items without an account has ''. */
  key: string;
  label: string;
  value: number;
  /** Largest amount first. */
  items: BudgetItem[];
}

export const NO_ACCOUNT_LABEL = 'No account';

/**
 * Group items for the chart, largest group first. Groups that add up to
 * nothing are left out. Accounts match without regard to case, and the first
 * spelling wins.
 */
export function groupItemsForChart(items: BudgetItem[], groupBy: ChartGroupBy): ChartGroup[] {
  const groups = new Map<string, ChartGroup>();

  for (const item of items) {
    const account = item.account?.trim() ?? '';
    const label = groupBy === 'tag' ? normalizeTag(item.tag) : account || NO_ACCOUNT_LABEL;
    const key = groupBy === 'tag' ? label : account.toLowerCase();
    const group = groups.get(key);
    if (group) {
      group.value += item.amount;
      group.items.push(item);
    } else {
      groups.set(key, { key, label, value: item.amount, items: [item] });
    }
  }

  return [...groups.values()]
    .filter((group) => group.value > 0)
    .map((group) => ({ ...group, items: [...group.items].sort((a, b) => b.amount - a.amount) }))
    .sort((a, b) => b.value - a.value);
}

// Number of `--budget-account-N` colors in styles.css.
const ACCOUNT_COLOR_COUNT = 8;

/**
 * Colors by account key. They follow the A to Z order of the accounts, not the
 * amounts, so an account keeps its color when an amount changes.
 */
export function getAccountColors(groups: ChartGroup[]): Record<string, string> {
  const keys = groups.map((group) => group.key).filter((key) => key !== '').sort();
  const colors: Record<string, string> = { '': 'var(--budget-account-none)' };
  keys.forEach((key, index) => {
    colors[key] = index < ACCOUNT_COLOR_COUNT
      ? `var(--budget-account-${index + 1})`
      : 'var(--budget-account-none)';
  });
  return colors;
}
