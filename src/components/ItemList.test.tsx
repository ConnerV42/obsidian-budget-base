// @vitest-environment jsdom
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import type { BudgetItem, BudgetItemField } from '../parser';
import type { ItemSortOption } from '../sorting';
import { setItemBills } from '../bills';
import { applyItemFieldUpdate, createBudgetItem } from './BudgetView';
import { ItemList } from './ItemList';
import { collectAccountOptions, filterAccountOptions } from './AccountSuggest';

// Not in any column order, so no header shows a sort arrow.
const ITEMS: BudgetItem[] = [
  { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
  { tag: 'Vault', name: 'Savings', amount: 200 },
  { tag: 'Sub', name: 'Music', amount: 10, account: 'Credit Card' },
  { tag: 'Bill', name: 'Power', amount: 100, account: 'Checking' }
];

interface Spies {
  onItemUpdate: (index: number, field: BudgetItemField, value: string | number) => void;
  onAddItem: (tag: string, name: string, amount: number, account?: string) => void;
  onSortItems: (sortBy: ItemSortOption) => void;
  onDeleteItem: (index: number) => void;
  onReorderItem: (fromIndex: number, toIndex: number) => void;
}

function makeSpies() {
  return {
    onItemUpdate: vi.fn<Spies['onItemUpdate']>(),
    onAddItem: vi.fn<Spies['onAddItem']>(),
    onSortItems: vi.fn<Spies['onSortItems']>(),
    onDeleteItem: vi.fn<Spies['onDeleteItem']>(),
    onReorderItem: vi.fn<Spies['onReorderItem']>()
  };
}

// The note is read again after a save, so every item is a new object then.
const reread = (items: BudgetItem[]) => items.map((item) => ({ ...item }));

// Mirrors BudgetView: the list is controlled, and updates go through the same helpers.
function ItemListHarness({
  initialItems = ITEMS,
  disabled = false,
  spies
}: {
  initialItems?: BudgetItem[];
  disabled?: boolean;
  spies: Spies;
}) {
  const [items, setItems] = useState(initialItems);

  return (
    <ItemList
      items={items}
      tagColors={{}}
      disabled={disabled}
      onItemUpdate={(index, field, value) => {
        spies.onItemUpdate(index, field, value);
        setItems((prev) => prev.map((item, i) => (i === index ? applyItemFieldUpdate(item, field, value) : item)));
      }}
      onItemBillsChange={(index, update) => {
        setItems((prev) => prev.map((item, i) => (i === index ? setItemBills(item, update(item.bills ?? [])) : item)));
      }}
      onAddItem={(tag, name, amount, account, bills) => {
        spies.onAddItem(tag, name, amount, account);
        setItems((prev) => [...prev, createBudgetItem(tag, name, amount, account, bills)]);
      }}
      onDeleteItem={(index) => {
        spies.onDeleteItem(index);
        setItems((prev) => reread(prev.filter((_, i) => i !== index)));
      }}
      onReorderItem={(from, to) => {
        spies.onReorderItem(from, to);
        setItems((prev) => {
          const next = [...prev];
          next.splice(to, 0, ...next.splice(from, 1));
          return reread(next);
        });
      }}
      onSortItems={spies.onSortItems}
    />
  );
}

function renderList(props: { initialItems?: BudgetItem[]; disabled?: boolean } = {}) {
  const spies = makeSpies();
  const view = render(<ItemListHarness spies={spies} {...props} />);
  const rows = () => Array.from(view.container.querySelectorAll<HTMLElement>('.budget-item'));
  const accountInput = () => view.container.querySelector<HTMLInputElement>('.budget-item-account-input');
  return { ...view, spies, rows, accountInput };
}

function startAccountEdit(row: HTMLElement) {
  const target = row.querySelector<HTMLElement>('.budget-item-account.clickable, .budget-item-account-empty');
  if (!target) throw new Error('Row has no account control');
  fireEvent.click(target);
}

function typeInto(input: HTMLInputElement, value: string) {
  fireEvent.input(input, { target: { value } });
}

describe('ItemList column header', () => {
  it('renders one row per item and keeps the header out of the rows', () => {
    const { rows, container } = renderList();

    expect(rows()).toHaveLength(ITEMS.length);
    expect(container.querySelectorAll('.budget-item-header')).toHaveLength(1);
    expect(container.querySelector('.budget-item-header')?.classList.contains('budget-item')).toBe(false);
  });

  it('hides the header when there are no items', () => {
    const { container } = renderList({ initialItems: [] });
    expect(container.querySelector('.budget-item-header')).toBeNull();
  });

  it('sorts by the default direction of each column when the list is unsorted', () => {
    const { spies } = renderList();

    fireEvent.click(screen.getByRole('button', { name: 'Item' }));
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));

    expect(spies.onSortItems.mock.calls).toEqual([['name'], ['account'], ['amount-desc']]);
    expect(screen.getByRole('button', { name: 'Account' }).getAttribute('aria-sort')).toBeNull();
  });

  it('reverses the direction when the list is already in that column order', () => {
    const byAmount: BudgetItem[] = [
      { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
      { tag: 'Vault', name: 'Savings', amount: 200 },
      { tag: 'Bill', name: 'Power', amount: 100, account: 'Checking' }
    ];
    const { spies } = renderList({ initialItems: byAmount });

    const amountButton = screen.getByRole('button', { name: 'Amount' });
    expect(amountButton.getAttribute('aria-sort')).toBe('descending');
    expect(amountButton.classList.contains('active')).toBe(true);
    expect(screen.getByRole('button', { name: 'Item' }).getAttribute('aria-sort')).toBeNull();

    fireEvent.click(amountButton);
    expect(spies.onSortItems).toHaveBeenLastCalledWith('amount-asc');
  });

  it('marks the account column when the list is in account order', () => {
    // Account A to Z, items without an account last, amount high to low inside an account.
    const byAccount: BudgetItem[] = [
      { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
      { tag: 'Bill', name: 'Power', amount: 100, account: 'Checking' },
      { tag: 'Sub', name: 'Music', amount: 10, account: 'Credit Card' },
      { tag: 'Vault', name: 'Savings', amount: 200 }
    ];
    const { spies } = renderList({ initialItems: byAccount });

    const accountButton = screen.getByRole('button', { name: 'Account' });
    expect(accountButton.getAttribute('aria-sort')).toBe('ascending');

    fireEvent.click(accountButton);
    expect(spies.onSortItems).toHaveBeenLastCalledWith('account-desc');
  });
});

describe('ItemList account cell', () => {
  it('shows the account as text and an add control on rows without one', () => {
    const { rows } = renderList();

    expect(rows()[0].querySelector('.budget-item-account')?.textContent).toBe('Checking');
    expect(rows()[1].querySelector('.budget-item-account')).toBeNull();
    expect(rows()[1].querySelector('.budget-item-account-empty')?.textContent).toBe('+ Account');
    expect(rows()[1].querySelector('.budget-item-account-cell')?.classList.contains('is-empty')).toBe(true);
    expect(rows()[0].querySelector('.budget-item-account-cell')?.classList.contains('is-empty')).toBe(false);
  });

  it('opens an inline input with done-key hints and no inputmode', () => {
    const { rows, accountInput } = renderList();

    startAccountEdit(rows()[0]);
    const input = accountInput()!;

    expect(input.value).toBe('Checking');
    expect(input.classList.contains('budget-inline-edit-input')).toBe(true);
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('enterkeyhint')).toBe('done');
    expect(input.getAttribute('autocapitalize')).toBe('off');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.hasAttribute('inputmode')).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it('commits on Enter and keeps the casing as typed', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[0]);
    typeInto(accountInput()!, 'eBank joint');
    fireEvent.keyDown(accountInput()!, { key: 'Enter' });

    expect(spies.onItemUpdate.mock.calls).toEqual([[0, 'account', 'eBank joint']]);
    expect(accountInput()).toBeNull();
    expect(rows()[0].querySelector('.budget-item-account')?.textContent).toBe('eBank joint');
  });

  it('commits on blur with whitespace collapsed', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[1]);
    typeInto(accountInput()!, '  Savings   Bank ');
    fireEvent.blur(accountInput()!);

    expect(spies.onItemUpdate.mock.calls).toEqual([[1, 'account', 'Savings Bank']]);
    expect(rows()[1].querySelector('.budget-item-account')?.textContent).toBe('Savings Bank');
  });

  it('does not commit on Escape', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[0]);
    typeInto(accountInput()!, 'Other');
    fireEvent.keyDown(accountInput()!, { key: 'Escape' });

    expect(spies.onItemUpdate).not.toHaveBeenCalled();
    expect(accountInput()).toBeNull();
    expect(rows()[0].querySelector('.budget-item-account')?.textContent).toBe('Checking');
  });

  it('does not commit when the value did not change', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[0]);
    fireEvent.blur(accountInput()!);
    startAccountEdit(rows()[1]);
    fireEvent.blur(accountInput()!);

    expect(spies.onItemUpdate).not.toHaveBeenCalled();
  });

  it('clears the account when the input is emptied', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[0]);
    typeInto(accountInput()!, '   ');
    fireEvent.keyDown(accountInput()!, { key: 'Enter' });

    expect(spies.onItemUpdate.mock.calls).toEqual([[0, 'account', '']]);
    expect(rows()[0].querySelector('.budget-item-account')).toBeNull();
    expect(rows()[0].querySelector('.budget-item-account-empty')).not.toBeNull();
  });

  it('renders plain text and no controls when locked', () => {
    const { rows, container } = renderList({ disabled: true });

    const account = rows()[0].querySelector('.budget-item-account')!;
    expect(account.textContent).toBe('Checking');
    expect(account.classList.contains('clickable')).toBe(false);
    expect(container.querySelector('.budget-item-account-empty')).toBeNull();

    fireEvent.click(account);
    expect(container.querySelector('input')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Account' }).disabled).toBe(true);
  });
});

describe('ItemList account suggestions', () => {
  it('lists the accounts in use, most used first, and filters by typed text', () => {
    const { rows, accountInput } = renderList();

    startAccountEdit(rows()[1]);
    const optionTexts = () => screen.queryAllByRole('option').map((option) => option.textContent);

    expect(optionTexts()).toEqual(['Checking', 'Credit Card']);
    expect(accountInput()!.getAttribute('aria-expanded')).toBe('true');

    typeInto(accountInput()!, 'CRED');
    expect(optionTexts()).toEqual(['Credit Card']);

    typeInto(accountInput()!, 'zzz');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(accountInput()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('offers the other accounts when the input opens on an existing account', () => {
    const { rows, accountInput } = renderList();
    const optionTexts = () => screen.queryAllByRole('option').map((option) => option.textContent);

    // Not yet typed in: the current value is not a search, and it is left out.
    startAccountEdit(rows()[0]);
    expect(optionTexts()).toEqual(['Credit Card']);

    // Typed text filters again.
    typeInto(accountInput()!, 'Check');
    expect(optionTexts()).toEqual(['Checking']);
  });

  it('commits the stored spelling when an option is picked, and only once', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[1]);
    typeInto(accountInput()!, 'check');
    const input = accountInput()!;
    const pointerDown = fireEvent.pointerDown(screen.getByRole('option', { name: 'Checking' }));
    // A late blur from the old input must not commit the typed text.
    fireEvent.blur(input);

    expect(pointerDown).toBe(false); // preventDefault keeps focus in the input
    expect(spies.onItemUpdate.mock.calls).toEqual([[1, 'account', 'Checking']]);
    expect(rows()[1].querySelector('.budget-item-account')?.textContent).toBe('Checking');
  });

  it('picks the highlighted option with the arrow keys and Enter', () => {
    const { rows, accountInput, spies } = renderList();

    startAccountEdit(rows()[1]);
    fireEvent.keyDown(accountInput()!, { key: 'ArrowDown' });
    fireEvent.keyDown(accountInput()!, { key: 'ArrowDown' });

    const active = screen.getByRole('option', { name: 'Credit Card' });
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(accountInput()!.getAttribute('aria-activedescendant')).toBe(active.id);

    fireEvent.keyDown(accountInput()!, { key: 'Enter' });
    expect(spies.onItemUpdate.mock.calls).toEqual([[1, 'account', 'Credit Card']]);
  });

  it('de-duplicates without regard to case and keeps the first spelling', () => {
    const options = collectAccountOptions([
      { tag: 'Bill', name: 'A', amount: 1, account: 'checking' },
      { tag: 'Bill', name: 'B', amount: 1, account: 'Savings' },
      { tag: 'Bill', name: 'C', amount: 1, account: 'CHECKING' },
      { tag: 'Bill', name: 'D', amount: 1 },
      { tag: 'Bill', name: 'E', amount: 1, account: 'Cash' }
    ]);

    expect(options).toEqual(['checking', 'Cash', 'Savings']);
  });

  it('filters by substring, hides an exact match, and caps the list', () => {
    const options = ['Checking', 'Credit Card', 'Savings', 'Joint Checking'];

    expect(filterAccountOptions(options, 'check')).toEqual(['Checking', 'Joint Checking']);
    expect(filterAccountOptions(options, ' checking ')).toEqual(['Joint Checking']);
    expect(filterAccountOptions(options, '')).toEqual(options);
    expect(filterAccountOptions(options, 'Savings', { showAll: true })).toEqual([
      'Checking', 'Credit Card', 'Joint Checking'
    ]);
    expect(filterAccountOptions(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], '')).toHaveLength(6);
  });
});

describe('ItemList keyboard order', () => {
  it('moves from name to account to amount with Tab, and back with Shift+Tab', () => {
    const { rows, container, accountInput } = renderList();

    fireEvent.click(rows()[0].querySelector('.budget-item-name')!);
    const nameInput = container.querySelector<HTMLInputElement>('.budget-item-name-input')!;
    expect(nameInput.value).toBe('Rent');

    fireEvent.keyDown(nameInput, { key: 'Tab' });
    expect(accountInput()?.value).toBe('Checking');
    expect(container.querySelector('.budget-item-name-input')).toBeNull();

    fireEvent.keyDown(accountInput()!, { key: 'Tab' });
    const amountInput = container.querySelector<HTMLInputElement>('.budget-item-input')!;
    expect(amountInput.value).toBe('500');
    expect(accountInput()).toBeNull();

    fireEvent.keyDown(amountInput, { key: 'Tab', shiftKey: true });
    expect(accountInput()?.value).toBe('Checking');
  });

  it('opens an empty account input when Tab reaches a row without an account', () => {
    const { rows, container, accountInput, spies } = renderList();

    fireEvent.click(rows()[1].querySelector('.budget-item-name')!);
    fireEvent.keyDown(container.querySelector('.budget-item-name-input')!, { key: 'Tab' });

    expect(accountInput()?.value).toBe('');
    typeInto(accountInput()!, 'Cash');
    fireEvent.keyDown(accountInput()!, { key: 'Tab' });

    expect(spies.onItemUpdate).toHaveBeenLastCalledWith(1, 'account', 'Cash');
    expect(container.querySelector<HTMLInputElement>('.budget-item-input')?.value).toBe('200');
  });
});

const nameOf = (row: Element | null | undefined) =>
  row?.querySelector('.budget-item-name')?.textContent
  ?? row?.querySelector<HTMLInputElement>('.budget-item-name-input')?.value;

function renderRows(props: Parameters<typeof renderList>[0] = {}) {
  const view = renderList(props);
  const rowsEl = view.container.querySelector<HTMLElement>('.budget-item-rows')!;
  return {
    ...view,
    rowsEl,
    names: () => view.rows().map(nameOf),
    selected: () => nameOf(view.container.querySelector('.budget-item-group.row-focused')),
    press: (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(rowsEl, { key, ...init })
  };
}

describe('ItemList delete', () => {
  it('deletes with one click and keeps another row selected', () => {
    const { rows, names, selected, spies } = renderRows();

    fireEvent.click(rows()[3]);
    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Delete Rent' }));

    expect(spies.onDeleteItem.mock.calls).toEqual([[0]]);
    expect(names()).toEqual(['Savings', 'Music', 'Power']);
    expect(selected()).toBe('Power');
  });

  it('ignores the second half of a double click, which would hit the next row', () => {
    const { rows, spies } = renderRows();

    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Delete Rent' }), { detail: 1 });
    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Delete Savings' }), { detail: 2 });

    expect(spies.onDeleteItem).toHaveBeenCalledTimes(1);
  });
});

describe('ItemList delete during an edit', () => {
  it('saves the open edit on its own row before the rows move up', () => {
    const { rows, names, container, spies } = renderRows();

    fireEvent.click(rows()[2].querySelector('.budget-item-name')!);
    typeInto(container.querySelector<HTMLInputElement>('.budget-item-name-input')!, 'Radio');
    // A tap on a button does not take the focus from the input on an iPhone.
    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Delete Rent' }));

    expect(spies.onItemUpdate.mock.calls).toEqual([[2, 'name', 'Radio']]);
    expect(spies.onDeleteItem.mock.calls).toEqual([[0]]);
    expect(names()).toEqual(['Savings', 'Radio', 'Power']);
    expect(container.querySelector('.budget-inline-edit-input')).toBeNull();
  });
});

describe('ItemList keys', () => {
  it('selects with the arrow keys and stops at the ends', () => {
    const { press, selected } = renderRows();

    press('ArrowDown');
    expect(selected()).toBe('Rent');
    press('ArrowUp');
    expect(selected()).toBe('Rent');
    for (let i = 0; i < 9; i++) press('ArrowDown');
    expect(selected()).toBe('Power');
    press('Escape');
    expect(selected()).toBeUndefined();
  });

  it('moves the selected row with Alt and an arrow key', () => {
    const { press, rows, names, selected, spies } = renderRows();

    press('ArrowDown', { altKey: true });
    expect(spies.onReorderItem).not.toHaveBeenCalled();

    fireEvent.click(rows()[0]);
    press('ArrowUp', { altKey: true });
    press('ArrowDown', { altKey: true });
    press('ArrowDown', { altKey: true });

    expect(spies.onReorderItem.mock.calls).toEqual([[0, 1], [1, 2]]);
    expect(names()).toEqual(['Savings', 'Music', 'Rent', 'Power']);
    expect(selected()).toBe('Rent');
  });

  it('deletes the selected row, selects the next one, and stops while the key is held', () => {
    const { press, rows, names, selected, spies } = renderRows();

    press('Delete');
    expect(spies.onDeleteItem).not.toHaveBeenCalled();

    fireEvent.click(rows()[1]);
    press('Delete');
    expect(names()).toEqual(['Rent', 'Music', 'Power']);
    expect(selected()).toBe('Music');

    press('Backspace', { repeat: true });
    expect(names()).toHaveLength(3);
  });

  it('edits the name with Enter, and the keys then belong to the input', () => {
    const { press, rows, container, spies } = renderRows();

    fireEvent.click(rows()[1]);
    press('Enter');
    const input = container.querySelector<HTMLInputElement>('.budget-item-name-input')!;
    expect(input.value).toBe('Savings');

    fireEvent.keyDown(input, { key: 'Backspace' });
    fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true });
    expect(spies.onDeleteItem).not.toHaveBeenCalled();
    expect(spies.onReorderItem).not.toHaveBeenCalled();

    typeInto(input, 'Cushion');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(spies.onItemUpdate).toHaveBeenCalledWith(1, 'name', 'Cushion');
    expect(document.activeElement?.classList.contains('budget-item-rows')).toBe(true);
  });

  it('does nothing when the list is locked', () => {
    const { press, spies, selected } = renderRows({ disabled: true });

    press('ArrowDown');
    press('Delete');
    expect(selected()).toBeUndefined();
    expect(spies.onDeleteItem).not.toHaveBeenCalled();
  });
});

describe('ItemList drag', () => {
  const ROW_HEIGHT = 40;

  // jsdom has no layout, so each row gets its place from its order.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW_HEIGHT);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      const groups = Array.from(this.parentElement?.querySelectorAll('.budget-item-group') ?? []);
      return Math.max(0, groups.indexOf(this)) * ROW_HEIGHT;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const at = (clientY: number, pointerType = 'mouse') =>
    ({ clientX: 100, clientY, pointerType, pointerId: 1, isPrimary: true, button: 0 });
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('moves a row with the mouse from any part of it, and keeps it selected', () => {
    const { rows, names, selected, spies, container } = renderRows();
    const name = rows()[0].querySelector<HTMLElement>('.budget-item-name')!;

    fireEvent.pointerDown(name, at(20));
    fireEvent.pointerMove(document, at(24));
    expect(container.querySelector('.dragging')).toBeNull();
    fireEvent.pointerMove(document, at(105));
    expect(nameOf(container.querySelector('.dragging'))).toBe('Rent');

    fireEvent.pointerUp(document, at(105));
    fireEvent.click(name); // The browser sends this after the drag.

    expect(spies.onReorderItem.mock.calls).toEqual([[0, 2]]);
    expect(names()).toEqual(['Savings', 'Music', 'Rent', 'Power']);
    expect(selected()).toBe('Rent');
    expect(container.querySelector('.budget-item-name-input')).toBeNull();
    expect(container.querySelector('.dragging, .is-dragging')).toBeNull();
    expect(Array.from(container.querySelectorAll<HTMLElement>('.budget-item-group')).every((row) => !row.style.translate))
      .toBe(true);
  });

  it('does not edit after the second of two quick drags', () => {
    const { rows, spies, container } = renderRows();
    const drag = (index: number, from: number, to: number, ms: number) => {
      const name = rows()[index].querySelector<HTMLElement>('.budget-item-name')!;
      fireEvent.pointerDown(name, at(from));
      fireEvent.pointerMove(document, at(to));
      void wait(ms);
      fireEvent.pointerUp(document, at(to));
      fireEvent.click(name);
    };

    drag(0, 20, 65, 0);
    void wait(100);
    drag(2, 100, 145, 250);

    expect(spies.onReorderItem.mock.calls).toEqual([[0, 1], [2, 3]]);
    expect(container.querySelector('.budget-item-name-input')).toBeNull();
  });

  it('picks a row up after a finger rests on it, but not while the finger scrolls', () => {
    const { rows, spies, container } = renderRows();

    fireEvent.pointerDown(rows()[1], at(60, 'touch'));
    fireEvent.pointerMove(document, at(90, 'touch'));
    void wait(400);
    fireEvent.pointerMove(document, at(160, 'touch'));
    expect(container.querySelector('.dragging')).toBeNull();
    fireEvent.pointerUp(document, at(160, 'touch'));
    expect(spies.onReorderItem).not.toHaveBeenCalled();

    fireEvent.pointerDown(rows()[1], at(60, 'touch'));
    void wait(60);
    expect(nameOf(container.querySelector('.row-pressed'))).toBe('Savings');
    void wait(300);
    expect(nameOf(container.querySelector('.dragging'))).toBe('Savings');
    fireEvent.pointerMove(document, at(20, 'touch'));
    fireEvent.pointerUp(document, at(20, 'touch'));
    expect(spies.onReorderItem.mock.calls).toEqual([[1, 0]]);
  });

  it('puts the row back when the system takes the touch away', () => {
    const { rows, names, spies, container } = renderRows();
    const handle = rows()[0].querySelector('.budget-item-drag-handle')!;

    fireEvent.pointerDown(handle, at(20, 'touch'));
    fireEvent.pointerMove(document, at(140, 'touch'));
    fireEvent.pointerCancel(document, at(140, 'touch'));

    expect(spies.onReorderItem).not.toHaveBeenCalled();
    expect(names()).toEqual(['Rent', 'Savings', 'Music', 'Power']);
    expect(container.querySelector('.dragging, .is-dragging')).toBeNull();
    expect(rows()[0].parentElement?.style.translate).toBe('');
  });

  it('puts the row back when a second finger lands', () => {
    const { rows, spies, container } = renderRows();

    fireEvent.pointerDown(rows()[0], at(20, 'touch'));
    void wait(350);
    fireEvent.pointerMove(document, at(140, 'touch'));
    fireEvent.pointerDown(rows()[3], { ...at(150, 'touch'), pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(document, at(140, 'touch'));

    expect(spies.onReorderItem).not.toHaveBeenCalled();
    expect(container.querySelector('.dragging, .is-dragging')).toBeNull();
  });
});

describe('ItemList add card', () => {
  const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
  const card = () => screen.queryByRole('group', { name: 'New item' });
  const picker = (title: 'Tag' | 'Account') => within(screen.getByRole('group', { name: title }));
  const labels = (title: 'Tag' | 'Account') => picker(title).getAllByRole('button').map((chip) => chip.textContent);
  const selected = (title: 'Tag' | 'Account') =>
    picker(title).getAllByRole('button').filter((chip) => chip.getAttribute('aria-pressed') === 'true')
      .map((chip) => chip.textContent);
  const choose = (title: 'Tag' | 'Account', label: string) =>
    fireEvent.click(picker(title).getByRole('button', { name: label }));
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const press = (label: string, key: string) => fireEvent.keyDown(field(label), { key });

  function openCard(props: Parameters<typeof renderList>[0] = {}) {
    const view = renderList(props);
    fireEvent.click(button('+ Add item'));
    return view;
  }

  it('starts empty on the name, with no tag and no account', () => {
    openCard();

    expect(document.activeElement).toBe(field('Item name'));
    expect(field('Item name').value).toBe('');
    expect(field('Amount').value).toBe('');
    expect(labels('Tag')).toEqual(['Bill', 'Sub', 'Vault', '+ New']);
    expect(labels('Account')).toEqual(['No account', 'Checking', 'Credit Card', '+ New']);
    expect(selected('Tag')).toEqual([]);
    expect(selected('Account')).toEqual(['No account']);
    expect(button('Add item').disabled).toBe(true);
  });

  it('adds the item, stays open, and keeps the tag and account for the next one', () => {
    const { spies, rows } = openCard();

    typeInto(field('Item name'), ' Trash ');
    typeInto(field('Amount'), '$1,050');
    choose('Tag', 'Sub');
    choose('Account', 'Credit Card');
    fireEvent.click(button('Add item'));

    expect(spies.onAddItem).toHaveBeenLastCalledWith('Sub', 'Trash', 1050, 'Credit Card');
    expect(rows()[ITEMS.length].querySelector('.budget-item-account')?.textContent).toBe('Credit Card');
    expect(field('Item name').value).toBe('');
    expect(field('Amount').value).toBe('');
    expect(document.activeElement).toBe(field('Item name'));

    typeInto(field('Item name'), 'Membership');
    press('Item name', 'Enter');
    expect(document.activeElement).toBe(field('Amount'));
    typeInto(field('Amount'), '50');
    press('Amount', 'Enter');
    expect(spies.onAddItem).toHaveBeenLastCalledWith('Sub', 'Membership', 50, 'Credit Card');
    expect(spies.onAddItem).toHaveBeenCalledTimes(2);
  });

  it('adds without an account or a tag, and a second tap clears a choice', () => {
    const { spies } = openCard();

    choose('Tag', 'Bill');
    choose('Tag', 'Bill');
    choose('Account', 'Checking');
    expect(selected('Account')).toEqual(['Checking']);
    choose('Account', 'Checking');
    expect(selected('Account')).toEqual(['No account']);
    choose('Account', 'Checking');
    choose('Account', 'No account');
    expect(selected('Account')).toEqual(['No account']);

    typeInto(field('Item name'), 'Gift');
    fireEvent.click(button('Add item'));
    expect(spies.onAddItem.mock.calls).toEqual([['Item', 'Gift', 0, undefined]]);
  });

  it('takes a new tag and a new account, and uses the known spelling', () => {
    const { spies } = openCard();

    fireEvent.click(button('New tag'));
    expect(document.activeElement).toBe(field('New tag'));
    typeInto(field('New tag'), ' garden  tools ');
    press('New tag', 'Enter');
    expect(selected('Tag')).toEqual(['Garden tools']);
    expect(document.activeElement).toBe(field('Item name'));

    fireEvent.click(button('New account'));
    typeInto(field('New account'), 'checking');
    void act(() => field('New account').blur());
    expect(selected('Account')).toEqual(['Checking']);

    // Typed text that was not confirmed is used too.
    fireEvent.click(button('New account'));
    typeInto(field('New account'), 'Joint  card');
    typeInto(field('Item name'), 'Trash');
    fireEvent.click(button('Add item'));
    expect(spies.onAddItem.mock.calls).toEqual([['Garden tools', 'Trash', 0, 'Joint card']]);
    expect(selected('Account')).toEqual(['Joint card']);
  });

  it('drops the new tag on Escape, and the card on the next one', () => {
    openCard();
    choose('Tag', 'Bill');
    fireEvent.click(button('New tag'));
    typeInto(field('New tag'), 'Mistake');
    press('New tag', 'Escape');
    expect(selected('Tag')).toEqual(['Bill']);
    expect(labels('Tag')).not.toContain('Mistake');

    typeInto(field('Item name'), 'Trash');
    press('Item name', 'Escape');
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(button('+ Add item'));

    fireEvent.click(button('+ Add item'));
    expect(field('Item name').value).toBe('');
    expect(selected('Tag')).toEqual(['Bill']);
  });

  it('keeps the buttons in place while the card is open', () => {
    openCard();
    choose('Tag', 'Vault');
    for (const name of ['One', 'Two', 'Three']) {
      typeInto(field('Item name'), name);
      fireEvent.click(button('Add item'));
    }
    expect(labels('Tag')).toEqual(['Bill', 'Sub', 'Vault', '+ New']);

    fireEvent.click(button('Close'));
    fireEvent.click(button('+ Add item'));
    expect(labels('Tag')).toEqual(['Vault', 'Bill', 'Sub', '+ New']);
  });
});

describe('BudgetView item helpers', () => {
  it('sets, normalizes, and removes the account key', () => {
    const base: BudgetItem = { tag: 'Bill', name: 'Rent', amount: 500 };

    const withAccount = applyItemFieldUpdate(base, 'account', '  Joint   Checking ');
    expect(withAccount).toEqual({ tag: 'Bill', name: 'Rent', amount: 500, account: 'Joint Checking' });
    expect(base).toEqual({ tag: 'Bill', name: 'Rent', amount: 500 });

    const cleared = applyItemFieldUpdate(withAccount, 'account', '   ');
    expect(cleared).toEqual({ tag: 'Bill', name: 'Rent', amount: 500 });
    expect(Object.prototype.hasOwnProperty.call(cleared, 'account')).toBe(false);
  });

  it('keeps the account when another field changes', () => {
    const item: BudgetItem = { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' };

    expect(applyItemFieldUpdate(item, 'amount', '600')).toEqual({ ...item, amount: 600 });
    expect(applyItemFieldUpdate(item, 'name', 'Lease')).toEqual({ ...item, name: 'Lease' });
    expect(applyItemFieldUpdate(item, 'tag', 'Home')).toEqual({ ...item, tag: 'Home' });
  });

  it('creates an item without an account key when none is given', () => {
    expect(createBudgetItem('Bill', 'Rent', 500, ' Checking ')).toEqual({
      tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking'
    });

    const plain = createBudgetItem('Bill', 'Rent', 500, '  ');
    expect(Object.prototype.hasOwnProperty.call(plain, 'account')).toBe(false);
    expect(createBudgetItem('Bill', 'Rent', 500)).toEqual({ tag: 'Bill', name: 'Rent', amount: 500 });
  });
});

describe('ItemList bills', () => {
  const WITH_BILLS: BudgetItem[] = [
    { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
    setItemBills({ tag: 'Bill', name: 'Yearly Stuff', amount: 0 }, [
      { name: 'Insurance', amount: 600, everyMonths: 6, dueMonth: 3, amountSet: '2026-01-10' },
      { name: 'Trash', amount: 60, everyMonths: 3 }
    ])
  ];
  const cell = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const commit = (label: string, value: string) => {
    void act(() => cell(label).focus());
    fireEvent.input(cell(label), { target: { value } });
    void act(() => cell(label).blur());
  };
  const amountOf = (row: HTMLElement) => row.querySelector('.budget-item-amount')?.textContent;

  it('opens the sheet from the chevron and from the calculated amount', () => {
    const { rows } = renderList({ initialItems: WITH_BILLS });
    expect(screen.queryByRole('table')).toBeNull();
    expect(amountOf(rows()[1])).toBe('$120');

    fireEvent.click(screen.getByRole('button', { name: 'Bills in Yearly Stuff' }));
    const table = screen.getByRole('table', { name: 'Bills in Yearly Stuff' });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent).filter(Boolean))
      .toEqual(['Bill', 'Amount', 'Every', 'Due', 'Monthly']);
    expect(table.querySelector('tfoot')?.textContent).toContain('$1,440.00');
    // The date is saved in the note for later reading, and is not shown.
    expect(table.textContent).not.toContain('2026');

    fireEvent.click(rows()[1].querySelector('.budget-item-amount')!);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('recalculates the row when a bill amount or interval changes', () => {
    const { rows } = renderList({ initialItems: WITH_BILLS });
    fireEvent.click(screen.getByRole('button', { name: 'Bills in Yearly Stuff' }));

    commit('Amount of Trash', '$120');
    expect(amountOf(rows()[1])).toBe('$140');
    expect(cell('Amount of Trash').value).toBe('120.00');

    fireEvent.change(screen.getByLabelText('How often Trash is due'), { target: { value: '12' } });
    expect(amountOf(rows()[1])).toBe('$110');
  });

  it('keeps the saved value on Escape', () => {
    const { rows } = renderList({ initialItems: WITH_BILLS });
    fireEvent.click(screen.getByRole('button', { name: 'Bills in Yearly Stuff' }));
    const input = cell('Amount of Trash');
    void act(() => input.focus());
    fireEvent.input(input, { target: { value: '999' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(amountOf(rows()[1])).toBe('$120');
    expect(cell('Amount of Trash').value).toBe('60.00');
  });

  it('offers smoothed bills in the add card only', () => {
    const { rows, container } = renderList();
    expect(container.textContent).not.toContain('Smooth');
    expect(container.querySelector('.budget-bills-toggle')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    fireEvent.click(screen.getByRole('button', { name: /Smooth out bills/ }));
    expect(screen.queryByLabelText('Amount')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add bills' }));
    expect(screen.queryByRole('group', { name: 'New item' })).toBeNull();
    const row = rows()[ITEMS.length];
    expect(row.querySelector('.budget-item-name')?.textContent).toBe('Smoothed Bills');
    expect(row.querySelector('.budget-item-tag')?.textContent).toBe('Smoothed');
    expect(amountOf(row)).toBe('$0');

    const name = cell('Name of new bill');
    expect(document.activeElement).toBe(name);
    fireEvent.input(name, { target: { value: 'Membership' } });
    const amount = cell('Amount of new bill');
    void act(() => amount.focus());
    // The new row becomes a saved row without losing the focus.
    expect(document.activeElement).toBe(cell('Amount of Membership'));
    expect(cell('Amount of Membership')).toBe(amount);

    fireEvent.input(amount, { target: { value: '120' } });
    void act(() => amount.blur());
    expect(amountOf(rows()[ITEMS.length])).toBe('$10');
  });

  it('keeps what was typed in the add card, and an empty sheet can be opened again', () => {
    const { rows } = renderList();
    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    typeInto(screen.getByLabelText<HTMLInputElement>('Item name'), 'Car Costs');
    fireEvent.click(screen.getByRole('button', { name: 'Checking' }));
    fireEvent.click(screen.getByRole('button', { name: /Smooth out bills/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to a normal row' }));
    expect(screen.getByLabelText('Amount')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Smooth out bills/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add bills' }));
    const row = rows()[ITEMS.length];
    expect(row.querySelector('.budget-item-name')?.textContent).toBe('Car Costs');
    expect(row.querySelector('.budget-item-account')?.textContent).toBe('Checking');

    const toggle = screen.getByRole('button', { name: 'Bills in Car Costs' });
    fireEvent.click(toggle);
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(toggle);
    expect(cell('Name of new bill')).not.toBeNull();
  });

  it('asks once before it removes a bill, and stays smoothed after the last one', () => {
    const { rows } = renderList({ initialItems: WITH_BILLS });
    fireEvent.click(screen.getByRole('button', { name: 'Bills in Yearly Stuff' }));

    for (const bill of ['Trash', 'Insurance']) {
      fireEvent.click(screen.getByRole('button', { name: `Remove ${bill}` }));
      fireEvent.click(screen.getByRole('button', { name: `Confirm: remove ${bill}` }));
    }

    expect(amountOf(rows()[1])).toBe('$0');
    expect(screen.getByRole('button', { name: 'Bills in Yearly Stuff' })).not.toBeNull();
  });

  it('skips the calculated amount when Tab moves through the fields', () => {
    const { rows, accountInput } = renderList({ initialItems: [WITH_BILLS[1], WITH_BILLS[0]] });
    startAccountEdit(rows()[0]);
    fireEvent.keyDown(accountInput()!, { key: 'Tab' });
    expect(rows()[1].querySelector('.budget-item-tag-input')).not.toBeNull();
  });

  it('shows the bills read-only when the list is locked', () => {
    renderList({ initialItems: WITH_BILLS, disabled: true });
    fireEvent.click(screen.getByRole('button', { name: 'Bills in Yearly Stuff' }));
    expect(cell('Amount of Trash').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '+ Add bill' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Trash' })).toBeNull();
  });
});
