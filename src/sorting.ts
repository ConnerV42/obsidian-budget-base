import type { BudgetData, BudgetItem } from './parser';

export type ItemSortOption =
  | 'amount-desc'
  | 'amount-asc'
  | 'tag'
  | 'name'
  | 'name-desc'
  | 'account'
  | 'account-desc';

/** The sorts that have a command. */
export const SORT_COMMANDS: { id: string; name: string; sortBy: ItemSortOption }[] = [
  { id: 'sort-amount-desc', name: 'Sort items by amount, high to low', sortBy: 'amount-desc' },
  { id: 'sort-amount-asc', name: 'Sort items by amount, low to high', sortBy: 'amount-asc' },
  { id: 'sort-tag', name: 'Sort items by tag', sortBy: 'tag' },
  { id: 'sort-name', name: 'Sort items by name', sortBy: 'name' },
  { id: 'sort-account', name: 'Sort items by account', sortBy: 'account' }
];

// Order matters: when a list satisfies more than one option, the first match wins.
const DETECTABLE_SORT_OPTIONS: ItemSortOption[] = [
  'amount-desc',
  'amount-asc',
  'account',
  'account-desc',
  'name',
  'name-desc'
];

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

// Items without an account always sort last; ties fall back to amount, high to low.
function compareAccount(a: BudgetItem, b: BudgetItem, direction: 1 | -1): number {
  const accountA = a.account ?? '';
  const accountB = b.account ?? '';
  if (!accountA !== !accountB) {
    return accountA ? -1 : 1;
  }

  const byAccount = compareText(accountA, accountB) * direction;
  return byAccount !== 0 ? byAccount : b.amount - a.amount;
}

export function sortBudgetItems(items: BudgetItem[], sortBy: ItemSortOption): BudgetItem[] {
  const sorted = [...items];

  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'amount-desc':
        return b.amount - a.amount;
      case 'amount-asc':
        return a.amount - b.amount;
      case 'tag':
        return compareText(a.tag, b.tag);
      case 'name':
        return compareText(a.name, b.name);
      case 'name-desc':
        return compareText(b.name, a.name);
      case 'account':
        return compareAccount(a, b, 1);
      case 'account-desc':
        return compareAccount(a, b, -1);
      default:
        return 0;
    }
  });

  return sorted;
}

function isInSortOrder(items: BudgetItem[], sortBy: ItemSortOption): boolean {
  const sorted = sortBudgetItems(items, sortBy);
  return sorted.every((item, index) => item === items[index]);
}

/**
 * Report which column sort the list is currently in, if any.
 * The sort is a one-time reorder of the note, so this is derived from the
 * items instead of stored. Account sorts only count when an account exists.
 */
export function detectItemSort(items: BudgetItem[]): ItemSortOption | null {
  if (items.length < 2) return null;

  const hasAccount = items.some((item) => Boolean(item.account));
  for (const option of DETECTABLE_SORT_OPTIONS) {
    if (!hasAccount && (option === 'account' || option === 'account-desc')) continue;
    if (isInSortOrder(items, option)) return option;
  }

  return null;
}

/**
 * Sort all items of a budget into a single `Items` category.
 * Returns the same object when the items are already in that order.
 */
export function sortBudgetData(data: BudgetData, sortBy: ItemSortOption): BudgetData {
  const previousItems = data.categories.flatMap((category) => category.items);
  const sortedItems = sortBudgetItems(previousItems, sortBy);
  const alreadySorted = sortedItems.every((item, index) => item === previousItems[index]);
  if (alreadySorted) {
    return data;
  }

  return {
    ...data,
    categories: [{
      name: 'Items',
      items: sortedItems
    }]
  };
}
