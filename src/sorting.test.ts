import { describe, expect, it } from 'vitest';
import type { BudgetData, BudgetItem } from './parser';
import { detectItemSort, sortBudgetData, sortBudgetItems } from './sorting';

function makeItems(): BudgetItem[] {
  return [
    { tag: 'Utility', name: 'Water', amount: 50 },
    { tag: 'bill', name: 'Mortgage', amount: 1500 },
    { tag: 'subscription', name: 'Netflix', amount: 9.5 },
    { tag: 'Flex', name: 'Haircut', amount: 30 }
  ];
}

describe('sortBudgetItems', () => {
  it('sorts by amount descending', () => {
    const sorted = sortBudgetItems(makeItems(), 'amount-desc');
    expect(sorted.map((item) => item.amount)).toEqual([1500, 50, 30, 9.5]);
  });

  it('sorts by amount ascending', () => {
    const sorted = sortBudgetItems(makeItems(), 'amount-asc');
    expect(sorted.map((item) => item.amount)).toEqual([9.5, 30, 50, 1500]);
  });

  it('sorts by tag case-insensitively', () => {
    const sorted = sortBudgetItems(makeItems(), 'tag');
    expect(sorted.map((item) => item.tag)).toEqual(['bill', 'Flex', 'subscription', 'Utility']);
  });

  it('sorts by name case-insensitively', () => {
    const sorted = sortBudgetItems(makeItems(), 'name');
    expect(sorted.map((item) => item.name)).toEqual(['Haircut', 'Mortgage', 'Netflix', 'Water']);
  });

  it('does not mutate input array', () => {
    const original = makeItems();
    const before = original.map((item) => item.name);
    void sortBudgetItems(original, 'amount-desc');
    expect(original.map((item) => item.name)).toEqual(before);
  });
});

function makeAccountItems(): BudgetItem[] {
  return [
    { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
    { tag: 'Vault', name: 'Savings', amount: 200 },
    { tag: 'Sub', name: 'Music', amount: 10, account: 'credit' },
    { tag: 'Bill', name: 'Water', amount: 40, account: 'Checking' },
    { tag: 'Sub', name: 'Video', amount: 20, account: 'Credit' }
  ];
}

describe('sortBudgetItems by account', () => {
  it('sorts A to Z, case-insensitively, with amount high to low inside an account and blanks last', () => {
    const sorted = sortBudgetItems(makeAccountItems(), 'account');
    expect(sorted.map((item) => item.name)).toEqual(['Rent', 'Water', 'Video', 'Music', 'Savings']);
  });

  it('sorts Z to A and still keeps blanks last', () => {
    const sorted = sortBudgetItems(makeAccountItems(), 'account-desc');
    expect(sorted.map((item) => item.name)).toEqual(['Video', 'Music', 'Rent', 'Water', 'Savings']);
  });

  it('sorts by name descending', () => {
    const sorted = sortBudgetItems(makeAccountItems(), 'name-desc');
    expect(sorted.map((item) => item.name)).toEqual(['Water', 'Video', 'Savings', 'Rent', 'Music']);
  });
});

describe('detectItemSort', () => {
  it('reports the sort the list is in', () => {
    const items = makeAccountItems();
    expect(detectItemSort(items)).toBeNull();
    expect(detectItemSort(sortBudgetItems(items, 'amount-desc'))).toBe('amount-desc');
    expect(detectItemSort(sortBudgetItems(items, 'amount-asc'))).toBe('amount-asc');
    expect(detectItemSort(sortBudgetItems(items, 'account'))).toBe('account');
    expect(detectItemSort(sortBudgetItems(items, 'account-desc'))).toBe('account-desc');
    expect(detectItemSort(sortBudgetItems(items, 'name'))).toBe('name');
    expect(detectItemSort(sortBudgetItems(items, 'name-desc'))).toBe('name-desc');
  });

  it('never reports an account sort when no item has an account', () => {
    const items: BudgetItem[] = [
      { tag: 'Bill', name: 'Beta', amount: 5 },
      { tag: 'Bill', name: 'Alpha', amount: 5 }
    ];
    expect(detectItemSort(items)).toBe('amount-desc');
    expect(detectItemSort([items[0]])).toBeNull();
  });
});

describe('sortBudgetData', () => {
  const base: BudgetData = {
    type: 'budget',
    month: '2026-03',
    income: 1000,
    categories: [
      { name: 'Fixed', items: [{ tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' }] },
      { name: 'Other', items: [{ tag: 'Sub', name: 'Music', amount: 10, account: 'Credit' }] }
    ]
  };

  it('returns the same object when the order does not change', () => {
    expect(sortBudgetData(base, 'amount-desc')).toBe(base);
  });

  it('flattens into one Items category and keeps the account field', () => {
    const sorted = sortBudgetData(base, 'amount-asc');
    expect(sorted.categories).toEqual([
      {
        name: 'Items',
        items: [
          { tag: 'Sub', name: 'Music', amount: 10, account: 'Credit' },
          { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' }
        ]
      }
    ]);
  });
});
