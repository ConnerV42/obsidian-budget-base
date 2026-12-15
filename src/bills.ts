/**
 * Smoothed bills: an item can hold a list of bills that are not due every month
 * (annual, quarterly, ...). The item amount is then the monthly share of all of
 * them, so the owner sets the same money aside each month.
 */
import type { BudgetItem } from './parser';

export interface BudgetBill {
  name: string;
  amount: number;       // Full amount of one bill, in dollars
  everyMonths: number;  // Months between two bills: 1 monthly, 3 quarterly, 12 annual
  dueMonth?: number;    // 1..12, a month in which the bill is due; absent when not set
  amountSet?: string;   // YYYY-MM-DD, the day the amount was last changed; saved, never shown
}

export type BudgetBillPatch = Partial<Omit<BudgetBill, 'amountSet'>>;

export interface BillTotals {
  yearly: number;     // All bills over 12 months
  monthly: number;    // yearly / 12, rounded to cents
  rowAmount: number;  // monthly rounded up to a whole dollar; this is the item amount
}

export const BILL_EVERY_OPTIONS = [1, 3, 6, 12];
export const DEFAULT_BILL_EVERY_MONTHS = 12;
export const MONTH_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const MAX_EVERY_MONTHS = 120;
const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function normalizeBillAmount(value: unknown): number {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? toCents(amount) / 100 : 0;
}

function normalizeEveryMonths(value: unknown): number {
  const months = Math.round(Number(value));
  return Number.isFinite(months) && months >= 1 && months <= MAX_EVERY_MONTHS ? months : 1;
}

function normalizeDueMonth(value: unknown): number | undefined {
  const month = Number(value);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined;
}

/**
 * Returns a clean copy of the bill, or null when it has no name.
 * Optional fields are absent, never undefined or empty.
 */
export function normalizeBill(bill: BudgetBill): BudgetBill | null {
  const name = bill.name.replace(/\s+/g, ' ').trim();
  if (!name) return null;

  const normalized: BudgetBill = {
    name,
    amount: normalizeBillAmount(bill.amount),
    everyMonths: normalizeEveryMonths(bill.everyMonths)
  };
  const dueMonth = normalizeDueMonth(bill.dueMonth);
  if (dueMonth !== undefined) {
    normalized.dueMonth = dueMonth;
  }
  if (bill.amountSet && ISO_DATE_PATTERN.test(bill.amountSet)) {
    normalized.amountSet = bill.amountSet;
  }
  return normalized;
}

function normalizeBills(bills: BudgetBill[]): BudgetBill[] {
  return bills
    .map(normalizeBill)
    .filter((bill): bill is BudgetBill => bill !== null);
}

export function billMonthlyShare(bill: BudgetBill): number {
  return Math.round(toCents(bill.amount) / bill.everyMonths) / 100;
}

export function computeBillTotals(bills: BudgetBill[]): BillTotals {
  // Sum first and divide once, so the monthly shares cannot add up rounding errors.
  const yearlyCents = bills.reduce(
    (sum, bill) => sum + (toCents(bill.amount) * 12) / bill.everyMonths,
    0
  );
  const monthlyCents = Math.round(yearlyCents / 12);

  return {
    yearly: Math.round(yearlyCents) / 100,
    monthly: monthlyCents / 100,
    rowAmount: Math.ceil(monthlyCents / 100)
  };
}

/** True for a smoothed item, also when its bill list is still empty. */
export function hasBills(item: BudgetItem): boolean {
  return item.bills !== undefined;
}

/** Set the bills of an item and derive the item amount from them. */
export function setItemBills(item: BudgetItem, bills: BudgetBill[]): BudgetItem {
  const normalized = normalizeBills(bills);
  return {
    ...item,
    amount: computeBillTotals(normalized).rowAmount,
    bills: normalized
  };
}

export function addBill(bills: BudgetBill[], bill: BudgetBill, today: string): BudgetBill[] {
  return [...bills, { ...bill, amountSet: today }];
}

/**
 * Change one bill. A blank name is ignored, because a bill without a name cannot
 * be saved. `amountSet` moves to `today` only when the amount really changes.
 */
export function updateBill(
  bills: BudgetBill[],
  index: number,
  patch: BudgetBillPatch,
  today: string
): BudgetBill[] {
  const current = bills[index];
  if (!current) return bills;

  const next = normalizeBill({ ...current, ...patch });
  if (!next) return bills;
  if (next.amount !== current.amount) {
    next.amountSet = today;
  }
  return bills.map((bill, i) => (i === index ? next : bill));
}

export function removeBill(bills: BudgetBill[], index: number): BudgetBill[] {
  return bills.filter((_, i) => i !== index);
}

/** Copy an item so that no object is shared with the source. */
export function cloneBudgetItem(item: BudgetItem): BudgetItem {
  if (!item.bills) return { ...item };
  return { ...item, bills: item.bills.map((bill) => ({ ...bill })) };
}

/** `1 month`, `3 months`, `1 year`, `2 years` */
export function formatEveryMonths(months: number): string {
  const [count, unit] = months % 12 === 0 ? [months / 12, 'year'] : [months, 'month'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export function parseEveryMonths(text: string): number {
  const match = text.trim().match(/^(\d+)?\s*([a-z]*)$/i);
  if (!match) return 1;

  const count = match[1] ? Number(match[1]) : 1;
  const unit = match[2].toLowerCase();
  if (/^(y|yr|yrs|year|years|annual|annually|yearly)$/.test(unit)) {
    return normalizeEveryMonths(count * 12);
  }
  if (/^(q|qtr|quarter|quarters|quarterly)$/.test(unit)) {
    return normalizeEveryMonths(count * 3);
  }
  return normalizeEveryMonths(count);
}

export function formatDueMonth(month: number | undefined): string {
  return month ? MONTH_LABELS[month - 1] ?? '' : '';
}

export function parseDueMonth(text: string): number | undefined {
  const prefix = text.trim().slice(0, 3).toLowerCase();
  const index = MONTH_LABELS.findIndex((label) => label.toLowerCase() === prefix);
  return index === -1 ? undefined : index + 1;
}

export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * One unique heading label per item, in item order. Items that share a name get
 * ` #2`, ` #3`, ... so each bill table can find its item again. The serializer
 * and the parser both call this, so they always agree.
 */
export function buildBillSectionLabels(items: BudgetItem[]): string[] {
  const names = items.map((item) => item.name.replace(/\s*\n\s*/g, ' ').trim());
  const used = new Set(names);
  const seen = new Set<string>();

  return names.map((name) => {
    if (!seen.has(name)) {
      seen.add(name);
      return name;
    }
    let count = 2;
    while (used.has(`${name} #${count}`)) count++;
    const label = `${name} #${count}`;
    used.add(label);
    return label;
  });
}
