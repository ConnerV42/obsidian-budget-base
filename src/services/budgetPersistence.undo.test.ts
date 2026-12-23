import type { TFile } from 'obsidian';
import { describe, expect, it } from 'vitest';
import type { BudgetData } from '../parser';
import { parseBudgetMarkdown, serializeBudgetMarkdown } from '../parser';
import { BudgetPersistenceService, BudgetUpdateOptions } from './budgetPersistence';

const file = { path: '2026-03-budget.md', basename: '2026-03-budget' } as unknown as TFile;

const NOTE = serializeBudgetMarkdown({
  type: 'budget',
  month: '2026-03',
  income: 675,
  compensation: { version: 3, gross: 1000, taxPercentBps: 2500, retirementPercentBps: 1000 },
  categories: [{
    name: 'Items',
    items: [
      { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
      { tag: 'Vault', name: 'Savings', amount: 100 }
    ]
  }]
});

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function setup() {
  let content = NOTE;
  const service = new BudgetPersistenceService({
    readFile: async () => content,
    writeFile: async (_file, next) => { content = next; },
    getFileByPath: () => file,
    parseBudget: parseBudgetMarkdown,
    serializeBudget: serializeBudgetMarkdown
  });
  // What the dashboard does on every render.
  const open = () => service.getLatestData(file.path, parseBudgetMarkdown(content) as BudgetData, content);
  const change = async (update: (prev: BudgetData) => BudgetData, options?: BudgetUpdateOptions) => {
    await service.updateBudgetFile(file, update, options);
    await settle();
    open();
  };
  open();
  return {
    service,
    open,
    change,
    read: () => content,
    writeOutside: (next: string) => { content = next; },
    labels: () => {
      const { undo, redo } = service.getUndoState(file.path);
      return [undo?.label ?? null, redo?.label ?? null];
    }
  };
}

const deleteFirst = (prev: BudgetData): BudgetData => ({
  ...prev,
  categories: [{ name: 'Items', items: prev.categories[0].items.slice(1) }]
});
const setFirstAmount = (amount: number) => (prev: BudgetData): BudgetData => ({
  ...prev,
  categories: [{ name: 'Items', items: prev.categories[0].items.map((item, i) => (i === 0 ? { ...item, amount } : item)) }]
});

const moveFirstTo = (to: number) => (prev: BudgetData): BudgetData => {
  const items = [...prev.categories[0].items];
  items.splice(to, 0, ...items.splice(0, 1));
  return { ...prev, categories: [{ name: 'Items', items }] };
};

describe('undo in the persistence service', () => {
  it('saves a moved row without a step, and undo of an earlier change keeps the move', async () => {
    const { service, change, read, labels, open } = setup();
    const rows = () => read().split('\n').filter((line) => /^\| (Rent|Savings)/.test(line)).map((line) => line.split(' | ')[0].slice(2));

    await change(moveFirstTo(1), { movedRowTo: 1 });
    expect(rows()).toEqual(['Savings', 'Rent']);
    expect(labels()).toEqual([null, null]);

    await change(setFirstAmount(150));
    await change(moveFirstTo(1), { movedRowTo: 1 });
    expect(labels()).toEqual(['Changed Savings from $100 to $150', null]);
    expect(rows()).toEqual(['Rent', 'Savings']);

    service.undo(file);
    await settle();
    open();
    // Both rows are back in the order of the note at the start, with the old amount.
    expect(read()).toBe(NOTE);
  });

  it('writes the exact earlier note back, and redo writes the change again', async () => {
    const { service, change, read, labels, open } = setup();
    await change(setFirstAmount(600));
    const afterEdit = read();
    await change(deleteFirst);
    const afterDelete = read();
    expect(labels()).toEqual(['Deleted Rent, $600', null]);

    service.undo(file);
    await settle();
    open();
    expect(read()).toBe(afterEdit);
    service.undo(file);
    await settle();
    open();
    expect(read()).toBe(NOTE);
    expect(labels()).toEqual([null, 'Changed Rent from $500 to $600']);

    service.redo(file);
    service.redo(file);
    await settle();
    open();
    expect(read()).toBe(afterDelete);
  });

  it('brings a row back when its name was cleared', async () => {
    const { service, change, read } = setup();
    await change((prev) => ({
      ...prev,
      categories: [{ name: 'Items', items: prev.categories[0].items.map((item, i) => (i === 0 ? { ...item, name: '' } : item)) }]
    }));
    service.undo(file);
    await settle();
    expect(read()).toBe(NOTE);
  });

  it('makes no step for an edit that changes nothing, or for the pane widths', async () => {
    const { change, labels, read } = setup();
    await change(setFirstAmount(500));
    await change((prev) => ({ ...prev, layout: { splitRatio: 0.4 } }));
    expect(labels()).toEqual([null, null]);

    await change(deleteFirst);
    await change((prev) => ({ ...prev, layout: { splitRatio: 0.5 } }));
    expect(labels()).toEqual(['Deleted Rent, $500', null]);
    expect(read()).toContain('splitRatio: 0.5');
  });

  it('never undoes over a change that came from outside', async () => {
    const { service, change, read, writeOutside, labels, open } = setup();
    await change(deleteFirst);
    const outside = read().replace('| 100 |', '| 150 |');
    expect(outside).not.toBe(read());
    writeOutside(outside);
    open();

    expect(labels()).toEqual([null, null]);
    service.undo(file);
    await settle();
    expect(read()).toBe(outside);

    // A new edit starts a new history. The old steps do not come back.
    await change(setFirstAmount(175));
    service.undo(file);
    await settle();
    open();
    expect(read()).toBe(outside);
    expect(labels()[0]).toBeNull();
  });

  it('opens a conflict when the outside change was not seen yet', async () => {
    const { service, change, read, writeOutside, labels } = setup();
    await change(deleteFirst);
    const outside = read().replace('| 100 |', '| 150 |');
    writeOutside(outside);

    service.undo(file);
    await settle();
    expect(read()).toBe(outside);
    expect(service.getConflictState(file.path)).not.toBeNull();
    expect(labels()).toEqual([null, null]);
  });
});
