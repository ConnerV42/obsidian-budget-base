import { describe, expect, it } from 'vitest';
import type { BudgetData, BudgetItem } from './parser';
import { parseBudgetMarkdown, serializeBudgetMarkdown } from './parser';
import { setItemBills } from './bills';
import { sortBudgetData } from './sorting';
import { BudgetUndoHistory, describeBudgetChange, getLatestStep } from './undo';

const ITEMS: BudgetItem[] = [
  { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
  { tag: 'Vault', name: 'Savings', amount: 200 },
  { tag: 'Sub', name: 'Music', amount: 10.5 },
  { tag: 'Bill', name: 'Power', amount: 100 }
];

const makeBudget = (items: BudgetItem[] = ITEMS): BudgetData => ({
  type: 'budget',
  month: '2026-03',
  income: 1000,
  categories: [{ name: 'Items', items }]
});

const label = (items: BudgetItem[], from: BudgetItem[] = ITEMS) =>
  describeBudgetChange(makeBudget(from), makeBudget(items)).label;

const withItem = (index: number, patch: Partial<BudgetItem>) =>
  ITEMS.map((item, i) => (i === index ? { ...item, ...patch } : item));

describe('describeBudgetChange', () => {
  it('names deletes and adds', () => {
    expect(label(ITEMS.slice(1))).toBe('Deleted Rent, $500');
    expect(label(ITEMS.filter((item) => item.name !== 'Music'))).toBe('Deleted Music, $10.50');
    expect(label(ITEMS.filter((item) => item.tag !== 'Bill'))).toBe('Deleted 2 rows tagged Bill');
    expect(label([...ITEMS, { tag: 'Sub', name: 'News', amount: 5 }])).toBe('Added News');
  });

  it('names a change to one row', () => {
    expect(label(withItem(0, { amount: 600 }))).toBe('Changed Rent from $500 to $600');
    expect(label(withItem(0, { name: 'Lease' }))).toBe('Renamed Rent to Lease');
    expect(label(withItem(0, { tag: 'Home' }))).toBe('Changed the tag of Rent to Home');
    expect(label(withItem(1, { account: 'Checking' }))).toBe('Changed the account of Savings to Checking');
    expect(label(withItem(0, { account: undefined }))).toBe('Removed the account of Rent');
  });

  it('calls a cleared name a delete, because the note drops a row without a name', () => {
    const cleared = makeBudget(withItem(0, { name: '' }));
    expect(parseBudgetMarkdown(serializeBudgetMarkdown(cleared))?.categories[0].items).toHaveLength(3);
    expect(describeBudgetChange(makeBudget(), cleared)).toEqual({ label: 'Deleted Rent, $500', major: true });
  });

  it('names a new order', () => {
    const sorted = sortBudgetData(makeBudget(), 'amount-desc');
    expect(describeBudgetChange(makeBudget(), sorted)).toEqual({ label: 'Sorted by amount', major: true });
    expect(label([ITEMS[0], ITEMS[3], ITEMS[2], ITEMS[1]])).toBe('Sorted the list');
  });

  it('names a tag rename that covers several rows', () => {
    const renamed = ITEMS.map((item) => (item.tag === 'Bill' ? { ...item, tag: 'Home' } : item));
    expect(label(renamed)).toBe('Renamed the tag Bill to Home');
  });

  it('names bill changes', () => {
    const trash = { name: 'Trash', amount: 120, everyMonths: 12 };
    const club = { name: 'Club', amount: 60, everyMonths: 12 };
    const both = [setItemBills({ tag: 'Smoothed', name: 'Smoothed Bills', amount: 0 }, [trash, club])];
    const one = [setItemBills(both[0], [club])];
    expect(label(one, both)).toBe('Deleted Trash from Smoothed Bills');
    expect(label(both, one)).toBe('Added Trash to Smoothed Bills');
    expect(label([setItemBills(both[0], [trash, { ...club, amount: 72 }])], both))
      .toBe('Changed Club in Smoothed Bills');
  });

  it('names changes outside the list', () => {
    const budget = makeBudget();
    expect(describeBudgetChange(budget, { ...budget, paycheckDate: '2026-03-15' }).label).toBe('Changed the date');
    expect(describeBudgetChange(budget, { ...budget, tagColors: { Bill: '#dc2626' } }).label)
      .toBe('Changed the color of Bill');
    const compensation = { version: 3 as const, gross: 1000, taxPercentBps: 2500, retirementPercentBps: 1000 };
    expect(describeBudgetChange({ ...budget, compensation }, {
      ...budget,
      compensation: { ...compensation, taxPercentBps: 2600 }
    }).label).toBe('Changed tax');
  });
});

describe('BudgetUndoHistory', () => {
  const change = (name: string) => ({ label: name, major: true });

  it('steps back and forward one change at a time', () => {
    const [a, b, c] = [makeBudget(ITEMS.slice(0, 1)), makeBudget(ITEMS.slice(0, 2)), makeBudget(ITEMS.slice(0, 3))];
    const history = new BudgetUndoHistory();
    history.record(change('one'), a);
    history.record(change('two'), b);

    expect(history.undo(c)?.categories).toBe(b.categories);
    expect(getLatestStep(history.state)).toMatchObject({ action: 'redo', step: { label: 'two' } });
    expect(history.undo(b)?.categories).toBe(a.categories);
    expect(history.undo(a)).toBeNull();

    expect(history.redo(a)?.categories).toBe(b.categories);
    expect(getLatestStep(history.state)).toMatchObject({ action: 'undo', step: { label: 'one' } });
    expect(history.redo(b)?.categories).toBe(c.categories);
    expect(history.redo(c)).toBeNull();
    expect(history.state.restoreCount).toBe(4);
  });

  it('drops the redo steps after a new change', () => {
    const history = new BudgetUndoHistory();
    history.record(change('one'), makeBudget());
    history.undo(makeBudget([]));
    history.record(change('two'), makeBudget());
    expect(history.state.redo).toBeNull();
  });

  it('undoes back to the step that was tapped, and ignores a step that is gone', () => {
    const [a, b, c] = [makeBudget(ITEMS.slice(0, 1)), makeBudget(ITEMS.slice(0, 2)), makeBudget(ITEMS.slice(0, 3))];
    const history = new BudgetUndoHistory();
    history.record(change('one'), a);
    const shownId = history.state.undo?.id;
    history.record(change('two'), b);

    expect(history.undo(c, shownId)?.categories).toBe(a.categories);
    expect(history.undo(a, shownId)).toBeNull();
    expect(history.redo(a)?.categories).toBe(b.categories);
  });

  describe('after a row was moved by hand', () => {
    const [rent, savings, music, power] = ITEMS;
    const namesOf = (data: BudgetData | null) => data?.categories[0].items.map((item) => item.name);
    // The note is read again after a save, so every item is a new object then.
    const reread = (items: BudgetItem[]) => makeBudget(items.map((item) => ({ ...item })));
    const move = (history: BudgetUndoHistory, current: BudgetData, from: number, to: number) => {
      const items = [...current.categories[0].items];
      items.splice(to, 0, ...items.splice(from, 1));
      const after = makeBudget(items);
      history.followMove(current, after, to);
      return reread(items);
    };

    it('makes no step', () => {
      const history = new BudgetUndoHistory();
      move(history, makeBudget(), 0, 2);
      expect(history.state).toEqual({ undo: null, redo: null, restoreCount: 0 });
    });

    it('undoes an earlier delete and leaves the moved row in place', () => {
      const history = new BudgetUndoHistory();
      history.record(change('Deleted Music'), makeBudget());
      const current = move(history, reread([rent, savings, power]), 2, 0);

      expect(history.state.undo?.label).toBe('Deleted Music');
      const restored = history.undo(current);
      expect(namesOf(restored)).toEqual(['Power', 'Rent', 'Savings', 'Music']);
      expect(namesOf(history.redo(restored as BudgetData))).toEqual(['Power', 'Rent', 'Savings']);
    });

    it('undoes an earlier edit of the moved row in its new place', () => {
      const history = new BudgetUndoHistory();
      history.record(change('Renamed Rent'), makeBudget());
      const renamed = [{ ...rent, name: 'Lease', amount: 600 }, savings, music, power];
      history.record(change('Changed Power'), reread(renamed));
      const edited = [renamed[0], savings, music, { ...power, amount: 120 }];
      let current = move(history, reread(edited), 0, 3);
      current = move(history, current, 1, 0);

      const first = history.undo(current) as BudgetData;
      expect(first.categories[0].items.map((item) => [item.name, item.amount]))
        .toEqual([['Music', 10.5], ['Savings', 200], ['Power', 100], ['Lease', 600]]);
      const second = history.undo(first) as BudgetData;
      expect(second.categories[0].items.map((item) => [item.name, item.amount]))
        .toEqual([['Music', 10.5], ['Savings', 200], ['Power', 100], ['Rent', 500]]);
    });

    it('brings the whole old order back when a sort is undone', () => {
      const history = new BudgetUndoHistory();
      history.record(change('Deleted News'), makeBudget([{ tag: 'Sub', name: 'News', amount: 5 }, ...ITEMS]));
      history.record(change('Sorted by name'), makeBudget());
      const current = move(history, reread([music, power, rent, savings]), 0, 3);

      const unsorted = history.undo(current) as BudgetData;
      expect(namesOf(unsorted)).toEqual(['Rent', 'Savings', 'Music', 'Power']);
      expect(namesOf(history.undo(unsorted))).toEqual(['News', 'Rent', 'Savings', 'Music', 'Power']);
    });

    it('keeps redo, and the move with it', () => {
      const history = new BudgetUndoHistory();
      history.record(change('Deleted Music'), makeBudget());
      const restored = history.undo(makeBudget([rent, savings, power])) as BudgetData;
      const current = move(history, restored, 3, 0);
      expect(namesOf(history.redo(current))).toEqual(['Power', 'Rent', 'Savings']);
    });
  });

  it('keeps the current pane widths', () => {
    const history = new BudgetUndoHistory();
    history.record(change('one'), { ...makeBudget(), layout: { splitRatio: 0.3 } });
    expect(history.undo({ ...makeBudget([]), layout: { splitRatio: 0.5 } })?.layout).toEqual({ splitRatio: 0.5 });
  });
});
