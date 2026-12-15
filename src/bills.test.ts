import { describe, expect, it } from 'vitest';
import {
  BudgetBill,
  addBill,
  billMonthlyShare,
  buildBillSectionLabels,
  cloneBudgetItem,
  computeBillTotals,
  formatEveryMonths,
  parseDueMonth,
  parseEveryMonths,
  setItemBills,
  toIsoDate,
  updateBill
} from './bills';
import { BudgetItem, parseBudgetMarkdown, serializeBudgetMarkdown } from './parser';
import { applyItemFieldUpdate } from './components/BudgetView';

const INSURANCE: BudgetBill = { name: 'Insurance', amount: 600, everyMonths: 6, dueMonth: 3, amountSet: '2026-01-10' };
const TRASH: BudgetBill = { name: 'Trash', amount: 60, everyMonths: 3 };
const MEMBERSHIP: BudgetBill = { name: 'Membership', amount: 100, everyMonths: 12 };

const FRONTMATTER = '---\ntype: budget\nmonth: 2026-03\nincome: 1000\n---\n\n';
const ITEM_HEADER = '| Item | Tag | Account | Amount |\n| --- | --- | --- | --- |\n';
const BILLS_BODY =
  '## Items\n\n' + ITEM_HEADER +
  '| Rent | Bill | Checking | 500 |\n' +
  '| Yearly Stuff | Bill | Savings | 129 |\n' +
  '\n' +
  '## Bills: Yearly Stuff\n\n' +
  'The Amount of this item is the monthly total of these bills, rounded up to a whole dollar.\n\n' +
  '| Bill | Amount | Every | Due | Amount Set | Monthly |\n' +
  '| --- | --- | --- | --- | --- | --- |\n' +
  '| Insurance | 600 | 6 months | Mar | 2026-01-10 | 100 |\n' +
  '| Trash | 60 | 3 months |  |  | 20 |\n' +
  '| Membership | 100 | 1 year |  |  | 8.33 |\n' +
  '\n';

const parse = (body: string) => parseBudgetMarkdown(FRONTMATTER + body)!;
const itemsOf = (body: string) => parse(body).categories.flatMap((category) => category.items);

describe('bill math', () => {
  it('divides by the interval and rounds the row up to a whole dollar', () => {
    expect([INSURANCE, TRASH, MEMBERSHIP].map(billMonthlyShare)).toEqual([100, 20, 8.33]);
    expect(computeBillTotals([INSURANCE, TRASH, MEMBERSHIP])).toEqual({
      yearly: 1540,
      monthly: 128.33,
      rowAmount: 129
    });
  });

  it('does not add up rounding errors or round a whole dollar up', () => {
    expect(computeBillTotals([MEMBERSHIP, MEMBERSHIP, MEMBERSHIP])).toEqual({ yearly: 300, monthly: 25, rowAmount: 25 });
    expect(computeBillTotals([])).toEqual({ yearly: 0, monthly: 0, rowAmount: 0 });
  });

  it('moves the date only when the amount changes', () => {
    const bills = [INSURANCE, TRASH];
    expect(updateBill(bills, 0, { amount: 660 }, '2026-03-05')[0].amountSet).toBe('2026-03-05');
    expect(updateBill(bills, 0, { amount: 600, dueMonth: 4 }, '2026-03-05')[0]).toEqual({ ...INSURANCE, dueMonth: 4 });
    expect(updateBill(bills, 0, { name: '  ' }, '2026-03-05')).toBe(bills);
    expect(addBill([], TRASH, '2026-03-05')[0].amountSet).toBe('2026-03-05');
    expect(toIsoDate(new Date(2026, 2, 5))).toBe('2026-03-05');
  });

  it('derives the item amount, which is 0 for an empty list', () => {
    const item: BudgetItem = { tag: 'Bill', name: 'Yearly Stuff', amount: 7 };
    const withBills = setItemBills(item, [INSURANCE]);
    expect(withBills.amount).toBe(100);
    expect(applyItemFieldUpdate(withBills, 'amount', 5)).toBe(withBills);
    expect(setItemBills(withBills, [])).toEqual({ ...item, amount: 0, bills: [] });
  });

  it('clones bills without sharing objects', () => {
    const item = setItemBills({ tag: 'Bill', name: 'A', amount: 0 }, [INSURANCE]);
    const copy = cloneBudgetItem(item);
    expect(copy).toEqual(item);
    expect(copy.bills![0]).not.toBe(item.bills![0]);
  });

  it('reads intervals and months in the forms a person or an LLM may write', () => {
    expect(['1 year', 'annual', 'quarterly', '6 months', '2 years', '3', ''].map(parseEveryMonths))
      .toEqual([12, 12, 3, 6, 24, 3, 1]);
    expect([1, 3, 12, 24].map(formatEveryMonths)).toEqual(['1 month', '3 months', '1 year', '2 years']);
    expect(['Mar', 'september', '', 'x'].map(parseDueMonth)).toEqual([3, 9, undefined, undefined]);
  });
});

describe('bill tables in the note', () => {
  it('round-trips byte for byte', () => {
    const data = parse(BILLS_BODY);
    expect(data.categories).toHaveLength(1);
    expect(data.categories[0].items[1].bills).toEqual([INSURANCE, TRASH, MEMBERSHIP]);

    const written = serializeBudgetMarkdown(data);
    expect(written.endsWith(BILLS_BODY)).toBe(true);
    expect(serializeBudgetMarkdown(parseBudgetMarkdown(written)!)).toBe(written);
  });

  it('takes the item amount from the bills, not from the cached cells', () => {
    const items = itemsOf(BILLS_BODY.replace('| 129 |', '| 1 |').replace('| 60 | 3 months', '| 90 | 3 months'));
    expect(items[1].amount).toBe(139);
  });

  it('writes nothing extra for a budget without bills', () => {
    const body = `## Items\n\n${ITEM_HEADER}| Rent | Bill | Checking | 500 |\n\n`;
    expect(serializeBudgetMarkdown(parse(body)).endsWith(`---\n\n${body}`)).toBe(true);
  });

  it('keeps bills apart when two items share a name', () => {
    expect(buildBillSectionLabels(['A', 'A', 'A #2'].map((name) => ({ tag: 'x', name, amount: 0 }))))
      .toEqual(['A', 'A #3', 'A #2']);

    const data = parse(`## Items\n\n${ITEM_HEADER}| A \\| B | Bill |  | 1 |\n| A \\| B | Bill |  | 2 |\n`);
    const [first, second] = data.categories[0].items;
    data.categories[0].items = [setItemBills(first, [INSURANCE]), setItemBills(second, [TRASH])];
    const reread = parseBudgetMarkdown(serializeBudgetMarkdown(data))!;
    expect(reread.categories[0].items.map((item) => item.bills![0].name)).toEqual(['Insurance', 'Trash']);
  });

  it('keeps the bills as an item when the item they name is gone', () => {
    const items = itemsOf(BILLS_BODY.replace('| Yearly Stuff |', '| Renamed |'));
    expect(items.map((item) => [item.name, item.amount])).toEqual([
      ['Rent', 500], ['Renamed', 129], ['Yearly Stuff', 129]
    ]);
  });

  it('keeps an item smoothed with an empty bill table, and still reads a category named like one', () => {
    const empty = BILLS_BODY.split('\n').filter((line) => !/^\| (Insurance|Trash|Membership)/.test(line)).join('\n');
    expect(parse(empty).categories).toHaveLength(1);
    expect(itemsOf(empty)[1]).toEqual({ tag: 'Bill', name: 'Yearly Stuff', account: 'Savings', amount: 0, bills: [] });
    const written = serializeBudgetMarkdown(parse(empty));
    expect(serializeBudgetMarkdown(parseBudgetMarkdown(written)!)).toBe(written);
    expect(itemsOf(empty.replace('| Yearly Stuff |', '| Renamed |'))).toHaveLength(2);

    const category = parse(`## Bills: Home\n\n${ITEM_HEADER}| Rent | Bill |  | 500 |\n`).categories;
    expect(category).toEqual([{ name: 'Bills: Home', items: [{ tag: 'Bill', name: 'Rent', amount: 500 }] }]);
  });
});
