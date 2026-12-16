import { describe, expect, it } from 'vitest';
import type { BudgetItem } from './parser';
import { getAccountColors, groupItemsForChart } from './chartGroups';

const item = (name: string, tag: string, amount: number, account?: string): BudgetItem =>
  account ? { tag, name, amount, account } : { tag, name, amount };

const ITEMS = [
  item('Hobby', 'Flex', 50, 'Checking'),
  item('Rent', 'Bill', 500, 'Checking'),
  item('Internet', 'bill', 70, 'Card'),
  item('Savings', 'Vault', 200),
  item('Music', 'Flex', 10, 'card'),
  item('Old card', 'Flex', 0, 'Store Card')
];

const summary = (groupBy: 'tag' | 'account') =>
  groupItemsForChart(ITEMS, groupBy).map((group) => [group.label, group.value, group.items.map((i) => i.name)]);

describe('groupItemsForChart', () => {
  it('groups by account, with the items that have none in their own group', () => {
    expect(summary('account')).toEqual([
      ['Checking', 550, ['Rent', 'Hobby']],
      ['No account', 200, ['Savings']],
      ['Card', 80, ['Internet', 'Music']]
    ]);
  });

  it('groups by tag', () => {
    expect(summary('tag')).toEqual([
      ['Bill', 570, ['Rent', 'Internet']],
      ['Vault', 200, ['Savings']],
      ['Flex', 60, ['Hobby', 'Music', 'Old card']]
    ]);
  });

  it('does not mix an account named "No account" with items that have none', () => {
    const groups = groupItemsForChart([item('A', 'Flex', 20, 'No account'), item('B', 'Flex', 10)], 'account');
    expect(groups.map((group) => [group.key, group.value])).toEqual([['no account', 20], ['', 10]]);
  });
});

describe('getAccountColors', () => {
  it('keeps the color of an account when the amounts change', () => {
    const before = getAccountColors(groupItemsForChart(ITEMS, 'account'));
    const after = getAccountColors(groupItemsForChart([...ITEMS, item('Trip', 'Flex', 900, 'Card')], 'account'));
    expect(after).toEqual(before);
    expect(before.card).not.toBe(before.checking);
  });
});
