// @vitest-environment jsdom
import { h } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/preact';
import type { BudgetData } from '../parser';
import { BudgetUndoHistory, describeBudgetChange } from '../undo';
import { BudgetView } from './BudgetView';

const DATA: BudgetData = {
  type: 'budget',
  month: '2026-03',
  income: 0,
  compensation: { version: 3, gross: 1000, taxPercentBps: 0, retirementPercentBps: 0 },
  categories: [{ name: 'Items', items: [
    { tag: 'Bill', name: 'Rent', amount: 500 },
    { tag: 'Vault', name: 'Savings', amount: 200 }
  ] }]
};

function Harness() {
  const [data, setData] = useState(DATA);
  const history = useRef(new BudgetUndoHistory()).current;
  const restore = (next: BudgetData | null) => { if (next) setData(next); };

  return (
    <BudgetView
      data={data}
      onUpdate={(update, options) => {
        const next = typeof update === 'function' ? update(data) : update;
        if (options?.movedRowTo !== undefined) history.followMove(data, next, options.movedRowTo);
        else history.record(describeBudgetChange(data, next), data);
        setData(next);
      }}
      mobileUiScale={1}
      onMobileUiScaleChange={() => {}}
      undoState={history.state}
      onUndo={(stepId) => restore(history.undo(data, stepId))}
      onRedo={(stepId) => restore(history.redo(data, stepId))}
    />
  );
}

const names = (container: Element) =>
  Array.from(container.querySelectorAll('.budget-item-name')).map((name) => name.textContent);

function addItem(name: string) {
  fireEvent.input(screen.getByLabelText('Item name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
}

describe('BudgetView undo notice', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('shows in the add card for an item added there, and undoes and redoes it', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    const card = within(screen.getByRole('group', { name: 'New item' }));
    expect(card.getByText('New item')).not.toBeNull();

    addItem('Trash');
    expect(card.getByRole('status').textContent).toMatch(/^Added Trash/);
    expect(card.queryByText('New item')).toBeNull();

    fireEvent.click(card.getByRole('button', { name: 'Undo' }));
    expect(names(container)).toEqual(['Rent', 'Savings']);
    fireEvent.click(card.getByRole('button', { name: 'Redo' }));
    expect(names(container)).toEqual(['Rent', 'Savings', 'Trash']);
  });

  it('says nothing about a row that was moved, and keeps offering the change before it', () => {
    const { container } = render(<Harness />);
    const dock = () => container.querySelector('.budget-undo-dock')?.textContent ?? '';
    const moveDown = (index: number) => {
      fireEvent.click(container.querySelectorAll('.budget-item')[index]);
      fireEvent.keyDown(container.querySelector('.budget-item-rows')!, { key: 'ArrowDown', altKey: true });
    };

    moveDown(0);
    expect(names(container)).toEqual(['Savings', 'Rent']);
    expect(dock()).not.toContain('Undo');

    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    addItem('Trash');
    moveDown(0);
    const card = within(screen.getByRole('group', { name: 'New item' }));
    fireEvent.click(card.getByRole('button', { name: 'Undo' }));
    expect(names(container)).toEqual(['Rent', 'Savings']);
  });

  it('leaves every other change to the bar', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    const card = within(screen.getByRole('group', { name: 'New item' }));
    addItem('Trash');

    const remove = container.querySelector<HTMLElement>('.budget-item .budget-item-delete')!;
    fireEvent.click(remove);
    expect(names(container)).toEqual(['Savings', 'Trash']);
    expect(card.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(container.querySelector('.budget-undo-dock')?.textContent).toMatch(/^Deleted Rent.*Undo$/);
  });
});
