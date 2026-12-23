// @vitest-environment jsdom
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { describe, expect, it, vi } from 'vitest';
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
      onItemBillsChange={(index, update) => {
        setItems((prev) => prev.map((item, i) => (i === index ? setItemBills(item, update(item.bills ?? [])) : item)));
      }}
      onAddItem={(tag, name, amount, account, bills) => {
        spies.onAddItem(tag, name, amount, account);
        setItems((prev) => [...prev, createBudgetItem(tag, name, amount, account, bills)]);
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
    act(() => field('New account').blur());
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
    act(() => cell(label).focus());
    fireEvent.input(cell(label), { target: { value } });
    act(() => cell(label).blur());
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
    act(() => input.focus());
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
    act(() => amount.focus());
    // The new row becomes a saved row without losing the focus.
    expect(document.activeElement).toBe(cell('Amount of Membership'));
    expect(cell('Amount of Membership')).toBe(amount);

    fireEvent.input(amount, { target: { value: '120' } });
    act(() => amount.blur());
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
