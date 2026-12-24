import {
  formatDueMonth, formatEveryMonths, hasBills, parseDueMonth, parseEveryMonths, setItemBills, toIsoDate, updateBill
} from './bills';
import type { BudgetBillPatch } from './bills';
import { computeCompensation } from './compensation';
import { calculateTotals, normalizeAccount } from './parser';
import type { BudgetData, BudgetItem } from './parser';
import { normalizeTag } from './tagUtils';

/** What `obsidian budgetbase:<action> key=value` passes in. A key without a value is 'true'. */
export type CliParams = Record<string, string>;

/** Its message goes back to the terminal. The CLI has no exit codes. */
export class CliError extends Error {}

const DEFAULT_TAG = 'Item';

export function describeBudget(data: BudgetData, path: string) {
  const takeHome = data.compensation ? computeCompensation(data.compensation).takeHome : 0;
  const totals = calculateTotals({ ...data, income: takeHome });
  return {
    month: data.month,
    path,
    gross: data.compensation?.gross ?? 0,
    takeHome,
    allocated: roundToCents(totals.totalAllocated),
    left: roundToCents(totals.unallocated),
    items: getItems(data).map(describeItem)
  };
}

export function describeItem(item: BudgetItem) {
  return {
    name: item.name,
    tag: normalizeTag(item.tag),
    ...(item.account ? { account: item.account } : {}),
    amount: item.amount,
    ...(item.bills
      ? {
        bills: item.bills.map((bill) => ({
          name: bill.name,
          amount: bill.amount,
          every: formatEveryMonths(bill.everyMonths),
          ...(bill.dueMonth ? { due: formatDueMonth(bill.dueMonth) } : {})
        }))
      }
      : {})
  };
}

export function buildItem(data: BudgetData, params: CliParams): BudgetItem {
  const account = readAccount(getItems(data), params);
  return {
    tag: normalizeTag(readText(params, 'tag') || DEFAULT_TAG),
    name: requireText(params, 'name'),
    amount: requireAmount(params),
    ...(account ? { account } : {})
  };
}

export function appendItem(data: BudgetData, item: BudgetItem): BudgetData {
  return withItems(data, [...getItems(data), item]);
}

/** Changes one item, or with `bill=` one bill of a smoothed item. */
export function changeItem(
  data: BudgetData,
  params: CliParams,
  today = toIsoDate(new Date())
): { data: BudgetData; item: BudgetItem } {
  const items = getItems(data);
  const index = findByName(items, requireText(params, 'item'), 'item');
  const item = params.bill === undefined
    ? changeFields(items[index], items, params)
    : changeBill(items[index], params, today);
  return { data: withItems(data, items.map((current, i) => (i === index ? item : current))), item };
}

function getItems(data: BudgetData): BudgetItem[] {
  return data.categories.flatMap((category) => category.items);
}

function withItems(data: BudgetData, items: BudgetItem[]): BudgetData {
  if (!data.compensation) throw new CliError('This budget has no gross pay yet. Set it in the dashboard first.');
  return { ...data, categories: [{ name: 'Items', items }] };
}

function changeFields(item: BudgetItem, items: BudgetItem[], params: CliParams): BudgetItem {
  const next = { ...item };
  if (params.name !== undefined) next.name = requireText(params, 'name');
  if (params.tag !== undefined) next.tag = normalizeTag(requireText(params, 'tag'));
  if (params.account !== undefined) {
    // An empty `account=` clears it.
    const account = readAccount(items, params);
    if (account) next.account = account;
    else delete next.account;
  }
  if (params.amount !== undefined) {
    if (hasBills(item)) {
      throw new CliError(`The amount of "${item.name}" comes from its bills. Change a bill with bill=<name> amount=<number>.`);
    }
    next.amount = requireAmount(params);
  }
  return requireChange(params, ['name', 'tag', 'account', 'amount'], next);
}

function changeBill(item: BudgetItem, params: CliParams, today: string): BudgetItem {
  if (!item.bills) throw new CliError(`"${item.name}" has no bills.`);

  const patch: BudgetBillPatch = {};
  if (params.name !== undefined) patch.name = requireText(params, 'name');
  if (params.amount !== undefined) patch.amount = requireAmount(params);
  if (params.every !== undefined) patch.everyMonths = requireEveryMonths(params);
  if (params.due !== undefined) patch.dueMonth = readDueMonth(params);
  requireChange(params, ['name', 'amount', 'every', 'due'], patch);

  const index = findByName(item.bills, requireText(params, 'bill'), 'bill');
  return setItemBills(item, updateBill(item.bills, index, patch, today));
}

function findByName(entries: { name: string }[], name: string, kind: 'item' | 'bill'): number {
  const matches = entries.flatMap((entry, i) => (entry.name.toLowerCase() === name.toLowerCase() ? [i] : []));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new CliError(`${matches.length} ${kind}s are named "${name}". Rename one in the dashboard first.`);
  }
  throw new CliError(`No ${kind} named "${name}". There is: ${entries.map((entry) => entry.name).join(', ') || 'none'}.`);
}

function readText(params: CliParams, key: string): string | undefined {
  // A key without a value comes in as 'true'.
  return params[key] === 'true' ? '' : params[key]?.replace(/\s+/g, ' ').trim();
}

/** An account that is in use keeps its letter case. */
function readAccount(items: BudgetItem[], params: CliParams): string | undefined {
  const account = normalizeAccount(readText(params, 'account') ?? '');
  return items.find((item) => item.account?.toLowerCase() === account?.toLowerCase())?.account ?? account;
}

function requireEveryMonths(params: CliParams): number {
  const text = requireText(params, 'every');
  if (!/^[1-9]\d* (months?|years?)$/i.test(text)) {
    throw new CliError(`"${text}" is not an interval. Example: every="6 months"`);
  }
  return parseEveryMonths(text);
}

function readDueMonth(params: CliParams): number | undefined {
  const text = readText(params, 'due');
  if (!text) return undefined;
  const month = parseDueMonth(text);
  if (!month) throw new CliError(`"${text}" is not a month. Example: due=Mar`);
  return month;
}

function roundToCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function requireText(params: CliParams, key: string): string {
  const text = readText(params, key);
  if (!text) throw new CliError(`${key}=<text> is missing.`);
  return text;
}

function requireAmount(params: CliParams): number {
  const text = requireText(params, 'amount').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new CliError(`"${params.amount}" is not an amount. Example: amount=50`);
  return Number(text);
}

function requireChange<T>(params: CliParams, keys: string[], result: T): T {
  if (!keys.some((key) => params[key] !== undefined)) {
    throw new CliError(`Nothing to change. Give one of: ${keys.map((key) => `${key}=`).join(', ')}`);
  }
  return result;
}
