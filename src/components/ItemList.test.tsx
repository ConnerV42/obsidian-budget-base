// @vitest-environment jsdom
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/preact';
import type { BudgetItem, BudgetItemField } from '../parser';
import type { ItemSortOption } from '../sorting';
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
}

function makeSpies() {
  return {
    onItemUpdate: vi.fn<Spies['onItemUpdate']>(),
    onAddItem: vi.fn<Spies['onAddItem']>(),
    onSortItems: vi.fn<Spies['onSortItems']>()
  };
}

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
      onAddItem={(tag, name, amount, account) => {
        spies.onAddItem(tag, name, amount, account);
        setItems((prev) => [...prev, createBudgetItem(tag, name, amount, account)]);
      }}
      onDeleteItem={() => {}}
      onReorderItem={() => {}}
      onSortItems={spies.onSortItems}
    />
  );
}

function renderList(props: { initialItems?: BudgetItem[]; disabled?: boolean } = {}) {
  const spies = makeSpies();
  const view = render(<ItemListHarness spies={spies} {...props} />);
  const rows = () => Array.from(view.container.querySelectorAll<HTMLElement>('.budget-item:not(.budget-item-adding)'));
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
    expect((screen.getByRole('button', { name: 'Account' }) as HTMLButtonElement).disabled).toBe(true);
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

describe('ItemList add row', () => {
  const openAddRow = (container: Element) => {
    fireEvent.click(screen.getByRole('button', { name: '+ Add item' }));
    return within(container.querySelector<HTMLElement>('.budget-item-adding')!);
  };

  it('passes the account of the new item', () => {
    const { container, spies, rows } = renderList();
    const addRow = openAddRow(container);

    typeInto(addRow.getByPlaceholderText('Item name') as HTMLInputElement, 'Phone');
    typeInto(addRow.getByPlaceholderText('Account') as HTMLInputElement, ' Credit  Card ');
    typeInto(addRow.getByPlaceholderText('0') as HTMLInputElement, '50');
    fireEvent.keyDown(addRow.getByPlaceholderText('0'), { key: 'Enter' });

    expect(spies.onAddItem.mock.calls).toEqual([['Item', 'Phone', 50, 'Credit Card']]);
    expect(rows()).toHaveLength(ITEMS.length + 1);
    expect(rows()[ITEMS.length].querySelector('.budget-item-account')?.textContent).toBe('Credit Card');
  });

  it('fills the account from a suggestion and omits it when left empty', () => {
    const { container, spies } = renderList();
    let addRow = openAddRow(container);

    const accountField = addRow.getByPlaceholderText('Account') as HTMLInputElement;
    fireEvent.focus(accountField);
    typeInto(accountField, 'che');
    fireEvent.pointerDown(addRow.getByRole('option', { name: 'Checking' }));
    expect(accountField.value).toBe('Checking');
    expect(addRow.queryByRole('listbox')).toBeNull();

    typeInto(addRow.getByPlaceholderText('Item name') as HTMLInputElement, 'Water');
    fireEvent.keyDown(accountField, { key: 'Enter' });
    expect(spies.onAddItem).toHaveBeenLastCalledWith('Item', 'Water', 0, 'Checking');

    addRow = openAddRow(container);
    typeInto(addRow.getByPlaceholderText('Item name') as HTMLInputElement, 'Gift');
    fireEvent.keyDown(addRow.getByPlaceholderText('Item name'), { key: 'Enter' });
    expect(spies.onAddItem).toHaveBeenLastCalledWith('Item', 'Gift', 0, undefined);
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
