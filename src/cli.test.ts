import { describe, expect, it } from 'vitest';
import { appendItem, buildItem, changeItem, describeBudget } from './cli';
import { setItemBills } from './bills';
import type { BudgetData } from './parser';

const BUDGET: BudgetData = {
  type: 'budget',
  month: '2026-03',
  income: 675,
  compensation: { version: 3, gross: 1000, taxPercentBps: 2500, retirementPercentBps: 1000 },
  categories: [{
    name: 'Items',
    items: [
      { tag: 'Bill', name: 'Rent', amount: 400, account: 'Checking' },
      setItemBills({ tag: 'Smoothed', name: 'Smoothed Bills', amount: 0 }, [
        { name: 'Insurance', amount: 600, everyMonths: 6, dueMonth: 3, amountSet: '2026-01-10' }
      ])
    ]
  }]
};
const TODAY = '2026-03-02';
const namesOf = (data: BudgetData) => data.categories.flatMap(({ items }) => items.map((item) => item.name));

describe('CLI commands', () => {
  it('shows a budget with its bills', () => {
    expect(describeBudget(BUDGET, 'a.md')).toEqual({
      month: '2026-03',
      path: 'a.md',
      gross: 1000,
      takeHome: 675,
      allocated: 500,
      left: 175,
      items: [
        { name: 'Rent', tag: 'Bill', account: 'Checking', amount: 400 },
        {
          name: 'Smoothed Bills', tag: 'Smoothed', amount: 100,
          bills: [{ name: 'Insurance', amount: 600, every: '6 months', due: 'Mar' }]
        }
      ]
    });
  });

  it('adds an item and uses the spelling of an account that exists', () => {
    const item = buildItem(BUDGET, { name: ' Trash ', amount: '$1,010.50', tag: 'bill', account: 'checking' });
    expect(item).toEqual({ tag: 'Bill', name: 'Trash', amount: 1010.5, account: 'Checking' });
    const next = appendItem(BUDGET, item);
    expect(namesOf(next)).toEqual(['Rent', 'Smoothed Bills', 'Trash']);
    expect(next.categories[0].items[0]).toBe(BUDGET.categories[0].items[0]);
  });

  it('changes only the fields that are given', () => {
    const { item } = changeItem(BUDGET, { item: 'rent', amount: '450', account: 'true' });
    expect(item).toEqual({ tag: 'Bill', name: 'Rent', amount: 450 });
  });

  it('changes one bill, and the item amount follows', () => {
    const { item } = changeItem(BUDGET, { item: 'smoothed bills', bill: 'insurance', amount: '1200', every: '1 year', due: 'June' }, TODAY);
    expect(item.amount).toBe(100);
    expect(item.bills).toEqual([{ name: 'Insurance', amount: 1200, everyMonths: 12, dueMonth: 6, amountSet: TODAY }]);
  });

  it.each([
    [{ item: 'Nothing', amount: '1' }, 'No item named "Nothing". There is: Rent, Smoothed Bills.'],
    [{ item: 'Rent' }, 'Nothing to change. Give one of: name=, tag=, account=, amount='],
    [{ item: 'Rent', amount: '-5' }, '"-5" is not an amount. Example: amount=50'],
    [{ item: 'Rent', name: 'true' }, 'name=<text> is missing.'],
    [{ item: 'Rent', bill: 'Insurance', amount: '1' }, '"Rent" has no bills.'],
    [{ item: 'Smoothed Bills', bill: 'Insurance', every: 'often' }, '"often" is not an interval. Example: every="6 months"'],
    [{ item: 'Smoothed Bills', bill: 'Insurance', due: 'soon' }, '"soon" is not a month. Example: due=Mar']
  ])('refuses %j', (params: Record<string, string>, message) => {
    expect(() => changeItem(BUDGET, params)).toThrow(message);
  });

  it('refuses a typed amount for an item with bills, a double name, and a locked budget', () => {
    expect(() => changeItem(BUDGET, { item: 'Smoothed Bills', amount: '5' })).toThrow('comes from its bills');
    const twice = appendItem(BUDGET, { tag: 'Bill', name: 'Rent', amount: 1 });
    expect(() => changeItem(twice, { item: 'Rent', amount: '5' })).toThrow('2 items are named "Rent"');
    const locked: BudgetData = { ...BUDGET, compensation: undefined };
    expect(() => appendItem(locked, { tag: 'Bill', name: 'Trash', amount: 1 })).toThrow('no gross pay');
  });
});
