import { describe, expect, it, vi } from 'vitest';
import {
  addBudgetDashboardPaneMenuItems,
  type BudgetDashboardPaneMenu,
  type BudgetDashboardPaneMenuFile,
  type BudgetDashboardPaneMenuItem
} from './budgetDashboardPaneMenu';
import { EMPTY_UNDO_STATE } from '../undo';

const NO_UNDO = {
  getUndoState: () => EMPTY_UNDO_STATE,
  onUndo: vi.fn(),
  onRedo: vi.fn()
};

function makeFile(path: string): BudgetDashboardPaneMenuFile {
  return {
    path
  };
}

class MockMenuItem {
  title: string | null = null;
  icon: string | null = null;
  clickHandler: ((evt: MouseEvent | KeyboardEvent) => any) | null = null;

  setTitle(title: string | DocumentFragment): this {
    this.title = typeof title === 'string' ? title : title.textContent || '';
    return this;
  }

  setIcon(icon: string | null): this {
    this.icon = icon;
    return this;
  }

  onClick(callback: (evt: MouseEvent | KeyboardEvent) => any): this {
    this.clickHandler = callback;
    return this;
  }
}

class MockMenu {
  readonly items: MockMenuItem[] = [];

  addItem(cb: (item: BudgetDashboardPaneMenuItem) => any): this {
    const item = new MockMenuItem();
    cb(item as unknown as BudgetDashboardPaneMenuItem);
    this.items.push(item);
    return this;
  }
}

describe('addBudgetDashboardPaneMenuItems', () => {
  it('does not add menu item when no file is loaded', () => {
    const menu = new MockMenu();

    addBudgetDashboardPaneMenuItems(
      menu as unknown as BudgetDashboardPaneMenu,
      null,
      {
        ...NO_UNDO,
        onOpenSourceNote: vi.fn(),
        canCreateNextMonth: vi.fn(() => true),
        onCreateNextMonth: vi.fn(),
        canSortItems: vi.fn(() => true),
        onSortItems: vi.fn()
      }
    );

    expect(menu.items).toHaveLength(0);
  });

  it('adds only source-note action when next-month and sorting are not eligible', () => {
    const menu = new MockMenu();
    const file = makeFile('finance/2026-02-budget.md');
    const onOpenSourceNote = vi.fn(async () => {});
    const canCreateNextMonth = vi.fn(() => false);
    const canSortItems = vi.fn(() => false);

    addBudgetDashboardPaneMenuItems(
      menu as unknown as BudgetDashboardPaneMenu,
      file,
      {
        ...NO_UNDO,
        onOpenSourceNote,
        canCreateNextMonth,
        onCreateNextMonth: vi.fn(),
        canSortItems,
        onSortItems: vi.fn()
      }
    );

    expect(canCreateNextMonth).toHaveBeenCalledWith(file);
    expect(canSortItems).toHaveBeenCalledWith(file);
    expect(menu.items).toHaveLength(1);
    expect(menu.items[0].title).toBe('Open budget source note');
    expect(menu.items[0].icon).toBe('file-text');

    menu.items[0].clickHandler?.({} as unknown as MouseEvent);
    expect(onOpenSourceNote).toHaveBeenCalledWith(file);
  });

  it('adds source-note and sort actions when sorting is eligible', () => {
    const menu = new MockMenu();
    const file = makeFile('finance/2026-02-budget.md');
    const onOpenSourceNote = vi.fn(async () => {});
    const onSortItems = vi.fn(async () => {});

    addBudgetDashboardPaneMenuItems(
      menu as unknown as BudgetDashboardPaneMenu,
      file,
      {
        ...NO_UNDO,
        onOpenSourceNote,
        canCreateNextMonth: () => false,
        onCreateNextMonth: vi.fn(),
        canSortItems: () => true,
        onSortItems
      }
    );

    expect(menu.items).toHaveLength(6);
    expect(menu.items[0].title).toBe('Sort items: $ High to Low');
    expect(menu.items[1].title).toBe('Sort items: $ Low to High');
    expect(menu.items[2].title).toBe('Sort items: Tag (A to Z)');
    expect(menu.items[3].title).toBe('Sort items: Name (A to Z)');
    expect(menu.items[4].title).toBe('Sort items: Account (A to Z)');
    expect(menu.items[5].title).toBe('Open budget source note');

    menu.items[3].clickHandler?.({} as unknown as MouseEvent);
    expect(onSortItems).toHaveBeenCalledWith(file, 'name');
  });

  it('adds source-note, next-month, and sort actions and invokes handlers', () => {
    const menu = new MockMenu();
    const file = makeFile('finance/2026-02-budget.md');
    const onOpenSourceNote = vi.fn(async () => {});
    const onCreateNextMonth = vi.fn(async () => {});
    const onSortItems = vi.fn(async () => {});

    addBudgetDashboardPaneMenuItems(
      menu as unknown as BudgetDashboardPaneMenu,
      file,
      {
        ...NO_UNDO,
        onOpenSourceNote,
        canCreateNextMonth: () => true,
        onCreateNextMonth,
        canSortItems: () => true,
        onSortItems
      }
    );

    expect(menu.items).toHaveLength(7);
    expect(menu.items[0].title).toBe('Sort items: $ High to Low');
    expect(menu.items[1].title).toBe('Sort items: $ Low to High');
    expect(menu.items[2].title).toBe('Sort items: Tag (A to Z)');
    expect(menu.items[3].title).toBe('Sort items: Name (A to Z)');
    expect(menu.items[4].title).toBe('Sort items: Account (A to Z)');
    expect(menu.items[5].title).toBe('Open budget source note');
    expect(menu.items[5].icon).toBe('file-text');
    expect(menu.items[6].title).toBe('Create next month budget');
    expect(menu.items[6].icon).toBe('copy');

    menu.items[5].clickHandler?.({} as unknown as MouseEvent);
    expect(onOpenSourceNote).toHaveBeenCalledWith(file);

    menu.items[6].clickHandler?.({} as unknown as MouseEvent);
    expect(onCreateNextMonth).toHaveBeenCalledWith(file);

    menu.items[4].clickHandler?.({} as unknown as MouseEvent);
    expect(onSortItems).toHaveBeenCalledWith(file, 'account');

    menu.items[0].clickHandler?.({} as unknown as MouseEvent);
    expect(onSortItems).toHaveBeenCalledWith(file, 'amount-desc');
  });

  it('puts undo and redo first and names the change', () => {
    const menu = new MockMenu();
    const file = makeFile('finance/2026-02-budget.md');
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    addBudgetDashboardPaneMenuItems(
      menu as unknown as BudgetDashboardPaneMenu,
      file,
      {
        onOpenSourceNote: vi.fn(),
        canCreateNextMonth: () => false,
        onCreateNextMonth: vi.fn(),
        canSortItems: () => false,
        onSortItems: vi.fn(),
        getUndoState: () => ({
          undo: { id: 1, label: 'Deleted Rent, $500', major: true },
          redo: { id: 2, label: 'Added Music', major: false },
          restoreCount: 1
        }),
        onUndo,
        onRedo
      }
    );

    expect(menu.items.map((item) => item.title)).toEqual([
      'Undo: Deleted Rent, $500',
      'Redo: Added Music',
      'Open budget source note'
    ]);
    menu.items[0].clickHandler?.({} as unknown as MouseEvent);
    expect(onUndo).toHaveBeenCalledWith(file);
    menu.items[1].clickHandler?.({} as unknown as MouseEvent);
    expect(onRedo).toHaveBeenCalledWith(file);
  });
});
