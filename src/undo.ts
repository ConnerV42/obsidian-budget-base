/**
 * Undo for one budget note. Each step keeps the whole budget from before a
 * change, so undo works the same for every kind of edit.
 */
import type { BudgetData, BudgetItem } from './parser';
import type { BudgetBill } from './bills';
import { ItemSortOption, detectItemSort } from './sorting';

export interface BudgetChange {
  label: string;
  /** Deletes, new orders and renames: worth offering Undo for on every device. */
  major: boolean;
}

export interface UndoStep extends BudgetChange {
  /** Ids only go up, so the highest one is the latest thing that happened. */
  id: number;
}

export interface UndoState {
  undo: UndoStep | null;
  redo: UndoStep | null;
  /** Goes up on every undo and redo, when rows can land on other indexes. */
  restoreCount: number;
}

export const EMPTY_UNDO_STATE: UndoState = { undo: null, redo: null, restoreCount: 0 };

interface HistoryEntry extends UndoStep {
  /** The budget to go back to. */
  data: BudgetData;
}

const MAX_STEPS = 100;

let nextStepId = 1;

export class BudgetUndoHistory {
  private undoEntries: HistoryEntry[] = [];
  private redoEntries: HistoryEntry[] = [];
  private restoreCount = 0;

  get state(): UndoState {
    return {
      undo: toStep(this.undoEntries),
      redo: toStep(this.redoEntries),
      restoreCount: this.restoreCount
    };
  }

  clear() {
    this.undoEntries = [];
    this.redoEntries = [];
  }

  record(change: BudgetChange, before: BudgetData) {
    this.undoEntries.push({ ...change, id: nextStepId++, data: before });
    if (this.undoEntries.length > MAX_STEPS) this.undoEntries.shift();
    this.redoEntries = [];
  }

  /** The budget to restore, or null when there is nothing to undo. */
  undo(current: BudgetData, stepId?: number): BudgetData | null {
    return this.travel(this.undoEntries, this.redoEntries, current, stepId);
  }

  redo(current: BudgetData, stepId?: number): BudgetData | null {
    return this.travel(this.redoEntries, this.undoEntries, current, stepId);
  }

  /**
   * Take one step, or with `stepId` every step up to and including that one.
   * An edit can still be saved between the moment a step is shown and the
   * moment it is tapped, and the tap must undo the step that was shown.
   */
  private travel(
    from: HistoryEntry[],
    to: HistoryEntry[],
    current: BudgetData,
    stepId?: number
  ): BudgetData | null {
    if (from.length === 0) return null;
    if (stepId !== undefined && !from.some((entry) => entry.id === stepId)) return null;

    let data = current;
    let reached = false;
    while (!reached) {
      const entry = from.pop() as HistoryEntry;
      to.push({ ...entry, id: nextStepId++, data });
      data = entry.data;
      reached = stepId === undefined || entry.id === stepId;
    }

    this.restoreCount += 1;
    // The pane widths are not part of the budget, so undo leaves them alone.
    return { ...data, layout: current.layout };
  }
}

function toStep(entries: HistoryEntry[]): UndoStep | null {
  const entry = entries[entries.length - 1];
  return entry ? { id: entry.id, label: entry.label, major: entry.major } : null;
}

/** What the last thing that happened was, and which button takes it back. */
export function getLatestStep(state: UndoState): { step: UndoStep; action: 'undo' | 'redo' } | null {
  const { undo, redo } = state;
  if (redo && (!undo || redo.id > undo.id)) return { step: redo, action: 'redo' };
  return undo ? { step: undo, action: 'undo' } : null;
}

const formatAmount = (amount: number) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  maximumFractionDigits: 2
}).format(amount);

const SORT_NAMES: Partial<Record<ItemSortOption, string>> = {
  'amount-desc': 'amount',
  'amount-asc': 'amount',
  account: 'account',
  'account-desc': 'account',
  name: 'name',
  'name-desc': 'name'
};

/** A short label for a change that did happen, such as `Deleted Rent, $500`. */
export function describeBudgetChange(before: BudgetData, after: BudgetData): BudgetChange {
  return describeItems(flattenItems(before), flattenItems(after))
    ?? describeCompensation(before, after)
    ?? describeDate(before, after)
    ?? describeTagColor(before, after)
    ?? { label: 'Changed the budget', major: false };
}

const flattenItems = (data: BudgetData): BudgetItem[] =>
  data.categories.flatMap((category) => category.items);

// Updates copy only the items they change, so an item that is still the same object is unchanged.
function describeItems(before: BudgetItem[], after: BudgetItem[]): BudgetChange | null {
  const removed = before.filter((item) => !after.includes(item));
  const added = after.filter((item) => !before.includes(item));

  if (removed.length === 0 && added.length === 0) {
    return before.some((item, index) => item !== after[index]) ? describeOrder(before, after) : null;
  }

  if (added.length === 0) return describeDelete(removed);
  if (removed.length === 0) {
    return { label: added.length === 1 ? `Added ${added[0].name}` : `Added ${added.length} rows`, major: false };
  }

  if (removed.length === 1 && added.length === 1) return describeItem(removed[0], added[0]);
  if (removed.length === added.length && removed.every((item, index) => item.tag !== added[index].tag)) {
    return { label: `Renamed the tag ${removed[0].tag} to ${added[0].tag}`, major: true };
  }
  return { label: 'Changed the list', major: true };
}

function describeOrder(before: BudgetItem[], after: BudgetItem[]): BudgetChange {
  const sort = detectItemSort(after);
  if (sort) return { label: `Sorted by ${SORT_NAMES[sort] ?? sort}`, major: true };

  const index = before.findIndex((item, i) => item !== after[i]);
  const isOneMove = [before[index], after[index]].some((moved) => {
    const rest = after.filter((item) => item !== moved);
    return before.filter((item) => item !== moved).every((item, i) => item === rest[i]);
  });
  return { label: isOneMove ? 'Moved a row' : 'Sorted the list', major: true };
}

function describeDelete(removed: BudgetItem[]): BudgetChange {
  const [first] = removed;
  if (removed.length === 1) {
    return { label: `Deleted ${first.name}, ${formatAmount(first.amount)}`, major: true };
  }
  const sameTag = removed.every((item) => item.tag === first.tag);
  return { label: `Deleted ${removed.length} rows${sameTag ? ` tagged ${first.tag}` : ''}`, major: true };
}

function describeItem(before: BudgetItem, after: BudgetItem): BudgetChange | null {
  if (before.name !== after.name) {
    // A row without a name is not saved, so clearing the name removes the row.
    if (!after.name.trim()) return describeDelete([before]);
    return { label: `Renamed ${before.name} to ${after.name}`, major: true };
  }

  const billChange = describeBills(before, after);
  if (billChange) return billChange;

  let label = `Changed ${after.name}`;
  if (before.amount !== after.amount) {
    label = `Changed ${after.name} from ${formatAmount(before.amount)} to ${formatAmount(after.amount)}`;
  } else if (before.tag !== after.tag) {
    label = `Changed the tag of ${after.name} to ${after.tag}`;
  } else if (before.account !== after.account) {
    label = after.account
      ? `Changed the account of ${after.name} to ${after.account}`
      : `Removed the account of ${after.name}`;
  }
  return { label, major: false };
}

function describeBills(before: BudgetItem, after: BudgetItem): BudgetChange | null {
  const previous = before.bills ?? [];
  const next = after.bills ?? [];
  const longer = previous.length > next.length ? previous : next;
  const index = longer.findIndex((_, i) => !isSameBill(previous[i], next[i]));
  if (index === -1) return null;

  const { name } = longer[index];
  if (previous.length > next.length) return { label: `Deleted ${name} from ${after.name}`, major: true };
  if (previous.length < next.length) return { label: `Added ${name} to ${after.name}`, major: false };
  return { label: `Changed ${name} in ${after.name}`, major: false };
}

function isSameBill(a: BudgetBill | undefined, b: BudgetBill | undefined): boolean {
  return a !== undefined && b !== undefined
    && a.name === b.name
    && a.amount === b.amount
    && a.everyMonths === b.everyMonths
    && a.dueMonth === b.dueMonth;
}

function describeCompensation(before: BudgetData, after: BudgetData): BudgetChange | null {
  const from = before.compensation;
  const to = after.compensation;
  if (from === to) return null;

  const amountOf = (value: number | undefined) => value ?? 0;
  const field = (
    amountOf(from?.gross) !== amountOf(to?.gross) ? 'gross pay'
      : amountOf(from?.retirementPercentBps) !== amountOf(to?.retirementPercentBps) ? 'retirement'
        : amountOf(from?.benefits) !== amountOf(to?.benefits) ? 'benefits'
          : amountOf(from?.reimbursement) !== amountOf(to?.reimbursement) ? 'the reimbursement'
            : amountOf(from?.taxPercentBps) !== amountOf(to?.taxPercentBps) ? 'tax'
              : null
  );
  return field ? { label: `Changed ${field}`, major: false } : null;
}

function describeDate(before: BudgetData, after: BudgetData): BudgetChange | null {
  return before.month !== after.month || before.paycheckDate !== after.paycheckDate
    ? { label: 'Changed the date', major: false }
    : null;
}

function describeTagColor(before: BudgetData, after: BudgetData): BudgetChange | null {
  const tag = Object.keys(after.tagColors ?? {})
    .find((key) => after.tagColors?.[key] !== before.tagColors?.[key]);
  return tag ? { label: `Changed the color of ${tag}`, major: false } : null;
}
