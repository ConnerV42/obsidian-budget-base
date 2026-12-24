/**
 * Budget data structures and markdown parser
 */
import { normalizeTag, normalizeTagColorMap } from './tagUtils';
import { parseYamlObject, stringifyYamlObject } from './yamlAdapter';
import {
  COMPENSATION_VERSION,
  computeCompensation,
  convertGrossBasisTaxPercentBps,
  normalizeCompensation
} from './compensation';
import {
  BudgetBill,
  billMonthlyShare,
  buildBillSectionLabels,
  formatDueMonth,
  formatEveryMonths,
  normalizeBill,
  parseDueMonth,
  parseEveryMonths,
  setItemBills
} from './bills';

export interface BudgetItem {
  tag: string;      // vault, roth, bill, sub, flex, etc.
  name: string;     // Display name
  amount: number;   // Dollar amount
  account?: string; // Account the money is drawn from; absent when not set
  bills?: BudgetBill[]; // Present on a smoothed item, even when empty. The amount is derived from them
}

export type BudgetItemField = 'tag' | 'name' | 'account' | 'amount';

/**
 * Normalize an account label: strip invisible characters, collapse whitespace, trim.
 * Case is kept as typed. Returns undefined when nothing is left.
 */
export function normalizeAccount(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length > 0 ? normalized : undefined;
}

export interface BudgetCategory {
  name: string;           // Category name (Savings, Investments, etc.)
  items: BudgetItem[];
}

export interface CompensationComputedData {
  taxableIncome: number;
  taxAmount: number;
  retirementAmount: number;
  takeHome: number;
}

/**
 * Optional payroll tax model. When present the header tax percent is derived
 * from this model instead of being edited directly.
 */
export interface PayrollTaxModel {
  federalRateBps: number;   // applied to taxable pay (gross − retirement − benefits); 0..10000
  federalOffset: number;    // dollars subtracted after the rate; federal = max(0, rate×taxable − offset)
  ficaRateBps?: number;     // applied to gross − benefits (Social Security, Medicare); undefined means 0
  flatRateBps: number;      // applied to FULL gross (programs that do not exempt benefits); 0..10000
  fixedDeductions: number;  // dollars, flat per paycheck, folded into the tax term; ≥ 0
}

export interface CompensationData {
  version: 3;
  gross: number;
  taxPercentBps: number;         // flat-mode input; derived effective rate in model mode
  retirementPercentBps: number;  // pre-tax; retirement reduces taxable pay
  benefits?: number;             // pre-tax benefit deductions in dollars; undefined means 0
  reimbursement?: number;        // non-taxable add-back in dollars; undefined means 0
  taxModel?: PayrollTaxModel;    // present ⇒ model mode
  computed?: CompensationComputedData;
}

export interface BudgetData {
  type: 'budget';
  month: string;          // YYYY-MM format
  paycheckDate?: string;  // YYYY-MM-DD format
  income: number;
  compensation?: CompensationData;
  categories: BudgetCategory[];
  tagColors?: Record<string, string>;  // Custom tag colors
  chart?: {
    size?: number;        // Donut size in px
  };
  layout?: {
    splitRatio?: number;  // Sidebar width ratio in desktop layout
  };
  _frontmatterPassthrough?: BudgetFrontmatterPassthrough;
}

interface BudgetFrontmatterPassthrough {
  topLevel?: Record<string, unknown>;
  tagColors?: Record<string, unknown>;
  chart?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  compensation?: {
    topLevel?: Record<string, unknown>;
    taxModel?: Record<string, unknown>;
  };
}

const MIN_LAYOUT_SPLIT_RATIO = 0.22;
const MAX_LAYOUT_SPLIT_RATIO = 0.55;
const KNOWN_FRONTMATTER_KEYS = new Set([
  'type',
  'month',
  'paycheckDate',
  'income',
  'compensation',
  'tagColors',
  'chart',
  'layout'
]);
const KNOWN_COMPENSATION_KEYS = new Set([
  'version',
  'gross',
  'taxPercentBps',
  'retirementPercentBps',
  'benefits',
  'reimbursement',
  'taxModel',
  'computed',
  'deductions'
]);
const KNOWN_TAX_MODEL_KEYS = new Set([
  'federalRateBps',
  'federalOffset',
  'ficaRateBps',
  'flatRateBps',
  'fixedDeductions'
]);
const YEAR_MONTH_DAY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? (value as unknown[]) : null;
}

function parseOptionalPositiveNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number'
    ? value
    : Number(String(value ?? '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function parseOptionalIsoDate(value: unknown): string | undefined {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return undefined;
    return value.toISOString().slice(0, 10);
  }

  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const match = trimmed.match(YEAR_MONTH_DAY_PATTERN);
  if (!match) return undefined;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    return undefined;
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

function hasRecordEntries(value: Record<string, unknown> | undefined): boolean {
  return value !== undefined && Object.keys(value).length > 0;
}

function hasCompensationPassthroughEntries(
  value: BudgetFrontmatterPassthrough['compensation'] | undefined
): boolean {
  return hasRecordEntries(value?.topLevel) || hasRecordEntries(value?.taxModel);
}

/**
 * Parse a number from string, handling commas, dollar signs, and negatives
 */
function parseAmount(str: string): number {
  // Remove $, commas, and whitespace, then parse
  const cleaned = str.replace(/[$,\s]/g, '');
  return parseFloat(cleaned) || 0;
}

const ITEM_TABLE_HEADER = '| Item | Tag | Account | Amount |';
const ITEM_TABLE_SEPARATOR = '| --- | --- | --- | --- |';
const LEGACY_ACCOUNT_SEPARATOR = ' - ';
const DEFAULT_ITEM_TAG = 'Item';
const BILL_SECTION_PREFIX = 'Bills: ';
const BILL_SECTION_NOTE =
  'The Amount of this item is the monthly total of these bills, rounded up to a whole dollar.';
const BILL_TABLE_HEADER = '| Bill | Amount | Every | Due | Amount Set | Monthly |';
const BILL_TABLE_SEPARATOR = '| --- | --- | --- | --- | --- | --- |';
const ORPHAN_BILLS_TAG = 'Bill';

interface ItemTableColumns {
  name: number;
  amount: number;
  tag: number;      // -1 when the table has no such column
  account: number;  // -1 when the table has no such column
}

/**
 * Split a Markdown table row into trimmed cells. `\|` is a literal pipe.
 * Returns null when the line is not a table row.
 */
function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;

  const cells: string[] = [];
  let current = '';
  for (let i = 1; i < trimmed.length; i++) {
    const char = trimmed[i];
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }

  // Tolerate a row without the closing pipe.
  if (current.trim().length > 0) {
    cells.push(current.trim());
  }

  return cells;
}

/**
 * Map header cells to item fields by name, so column order does not matter.
 * Returns null when the row is not an item table header.
 */
function resolveItemTableColumns(headerCells: string[]): ItemTableColumns | null {
  const labels = headerCells.map((cell) => cell.toLowerCase());
  const name = labels.indexOf('item');
  const amount = labels.indexOf('amount');
  if (name === -1 || amount === -1) return null;

  return {
    name,
    amount,
    tag: labels.indexOf('tag'),
    account: labels.indexOf('account')
  };
}

interface BillTableColumns {
  name: number;
  amount: number;
  every: number;      // -1 when the table has no such column
  due: number;        // -1 when the table has no such column
  amountSet: number;  // -1 when the table has no such column
}

/** Returns null when the row is not a bill table header. `Monthly` is calculated, so it is not read. */
function resolveBillTableColumns(headerCells: string[]): BillTableColumns | null {
  const labels = headerCells.map((cell) => cell.toLowerCase());
  const name = labels.indexOf('bill');
  const amount = labels.indexOf('amount');
  if (name === -1 || amount === -1) return null;

  return {
    name,
    amount,
    every: labels.indexOf('every'),
    due: labels.indexOf('due'),
    amountSet: labels.indexOf('amount set')
  };
}

function parseBillTableRow(cells: string[], columns: BillTableColumns): BudgetBill | null {
  const cell = (column: number) => (column >= 0 ? cells[column] ?? '' : '');
  return normalizeBill({
    name: cell(columns.name),
    amount: parseAmount(cell(columns.amount)),
    everyMonths: parseEveryMonths(cell(columns.every)),
    dueMonth: parseDueMonth(cell(columns.due)),
    amountSet: cell(columns.amountSet)
  });
}

interface BillSection {
  label: string;
  bills: BudgetBill[];
}

/**
 * Give each bill section to the item it names. A section whose item is gone
 * (renamed by hand, for example) becomes an item again, so no bill is lost.
 */
function attachBillSections(categories: BudgetCategory[], sections: BillSection[]): void {
  if (sections.length === 0) return;

  const labels = buildBillSectionLabels(categories.flatMap((category) => category.items));
  const billsByLabel = new Map<string, BudgetBill[]>();
  for (const section of sections) {
    billsByLabel.set(section.label, [...(billsByLabel.get(section.label) ?? []), ...section.bills]);
  }

  let index = 0;
  for (const category of categories) {
    category.items = category.items.map((item) => {
      const label = labels[index++];
      const bills = billsByLabel.get(label);
      if (!bills) return item;
      billsByLabel.delete(label);
      return setItemBills(item, bills);
    });
  }

  const orphans = [...billsByLabel].filter(([, bills]) => bills.length > 0);
  if (orphans.length === 0) return;
  if (categories.length === 0) {
    categories.push({ name: 'Items', items: [] });
  }
  const lastCategory = categories[categories.length - 1];
  for (const [name, bills] of orphans) {
    lastCategory.items.push(setItemBills({ tag: ORPHAN_BILLS_TAG, name, amount: 0 }, bills));
  }
}

function isTableSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

function parseItemTableRow(cells: string[], columns: ItemTableColumns): BudgetItem | null {
  const name = (cells[columns.name] ?? '').trim();
  // Skip if name is empty (malformed)
  if (!name) return null;

  const item: BudgetItem = {
    tag: (columns.tag >= 0 ? cells[columns.tag] ?? '' : '').trim() || DEFAULT_ITEM_TAG,
    name,
    amount: parseAmount(cells[columns.amount] ?? '')
  };

  const account = columns.account >= 0 ? normalizeAccount(cells[columns.account]) : undefined;
  if (account) {
    item.account = account;
  }

  return item;
}

/**
 * Parse a legacy list item: `- [tag] Name: amount`.
 * The last colon splits name and amount, so names can contain colons
 * (e.g. "Netflix: 4K Plan: 20"). A trailing ` - Account` on the name was the
 * hand-written convention for the paying account before the Account column.
 */
function parseLegacyItemLine(line: string): BudgetItem | null {
  const itemTagMatch = line.match(/^[-\t]\s*\[([^\]]+)\]\s+(.+)/);
  if (!itemTagMatch) return null;

  const tag = itemTagMatch[1].trim();
  if (!tag) return null;
  const rest = itemTagMatch[2].trim();

  // Find the last colon to split name and amount
  const lastColonIndex = rest.lastIndexOf(':');
  if (lastColonIndex === -1) return null;

  const fullName = rest.slice(0, lastColonIndex).trim();
  // Skip if name is empty (malformed)
  if (!fullName) return null;

  // Parse amount (handles $, commas, negatives)
  const amount = parseAmount(rest.slice(lastColonIndex + 1).trim());

  const separatorIndex = fullName.lastIndexOf(LEGACY_ACCOUNT_SEPARATOR);
  if (separatorIndex > 0) {
    const name = fullName.slice(0, separatorIndex).trim();
    const account = normalizeAccount(fullName.slice(separatorIndex + LEGACY_ACCOUNT_SEPARATOR.length));
    if (name && account) {
      return { tag, name, amount, account };
    }
  }

  return { tag, name: fullName, amount };
}

function formatTableCell(value: string): string {
  return value
    .replace(/\s*\n\s*/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

function serializeBillSection(label: string, bills: BudgetBill[]): string {
  let content = `## ${BILL_SECTION_PREFIX}${label}\n\n${BILL_SECTION_NOTE}\n\n`;
  content += `${BILL_TABLE_HEADER}\n${BILL_TABLE_SEPARATOR}\n`;
  for (const bill of bills) {
    const cells = [
      formatTableCell(bill.name),
      String(bill.amount),
      formatEveryMonths(bill.everyMonths),
      formatDueMonth(bill.dueMonth),
      bill.amountSet ?? '',
      String(billMonthlyShare(bill))
    ];
    content += `| ${cells.join(' | ')} |\n`;
  }
  return `${content}\n`;
}

/**
 * Serialize categories as the note body: one item table per `## Category`, then
 * one bill table per item that has bills. All columns are always written, in
 * this order.
 */
export function serializeBudgetCategories(sourceCategories: BudgetCategory[]): string {
  // The bills decide the amount, so derive it again before it is written.
  const categories = sourceCategories.map((category) => ({
    ...category,
    items: category.items.map((item) => (item.bills ? setItemBills(item, item.bills) : item))
  }));

  let content = '';
  for (const category of categories) {
    content += `## ${category.name}\n\n`;
    content += `${ITEM_TABLE_HEADER}\n${ITEM_TABLE_SEPARATOR}\n`;
    for (const item of category.items) {
      const cells = [
        formatTableCell(item.name),
        formatTableCell(item.tag) || DEFAULT_ITEM_TAG,
        formatTableCell(normalizeAccount(item.account) ?? ''),
        String(item.amount)
      ];
      content += `| ${cells.join(' | ')} |\n`;
    }
    content += '\n';
  }

  const items = categories.flatMap((category) => category.items);
  const labels = buildBillSectionLabels(items);
  items.forEach((item, index) => {
    if (item.bills) {
      content += serializeBillSection(labels[index], item.bills);
    }
  });
  return content;
}

interface ParsedCompensationResult {
  compensation?: CompensationData;
  passthrough?: BudgetFrontmatterPassthrough['compensation'];
}

function parseLegacyCompensationPercents(compensationRaw: Record<string, unknown>): {
  taxPercentBps: number;
  retirementPercentBps: number;
} {
  const gross = parseAmount(String(compensationRaw.gross ?? 0));
  const deductionsRaw = asArray(compensationRaw.deductions) || [];
  const lines: Array<{ index: number; label: string; percentBps: number }> = [];

  for (const [index, entry] of deductionsRaw.entries()) {
    const line = asRecord(entry);
    if (!line) continue;

    const label = String(line.label ?? '').trim();
    const mode = String(line.mode ?? '').trim().toLowerCase();

    let percentBps: number | null = null;
    if (mode === 'percent') {
      const parsed = Number(line.percentBps ?? 0);
      percentBps = Number.isFinite(parsed) ? parsed : 0;
    } else if (mode === 'amount') {
      const parsedAmount = parseAmount(String(line.amount ?? 0));
      percentBps = gross > 0 ? (parsedAmount / gross) * 10000 : 0;
    } else if (line.percentBps !== undefined) {
      const parsed = Number(line.percentBps);
      percentBps = Number.isFinite(parsed) ? parsed : 0;
    }

    if (percentBps === null) continue;
    lines.push({ index, label, percentBps });
  }

  const taxLine = lines.find((line) => /tax/i.test(line.label));
  const retirementLine = lines.find((line) => /retire/i.test(line.label));

  let taxPercentBps = taxLine?.percentBps ?? lines[0]?.percentBps ?? 0;
  let retirementPercentBps = retirementLine?.percentBps ?? 0;

  if (!retirementLine || retirementLine.index === taxLine?.index) {
    const taxIndex = taxLine?.index ?? lines[0]?.index ?? -1;
    const fallbackRetirement = lines.find((line) => line.index !== taxIndex);
    retirementPercentBps = fallbackRetirement?.percentBps ?? lines[1]?.percentBps ?? 0;
  }

  return { taxPercentBps, retirementPercentBps };
}

function parseCompensationVersion(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface ParsedTaxModelResult {
  taxModel?: PayrollTaxModel;
  passthrough?: Record<string, unknown>;
}

function parseTaxModelData(raw: unknown): ParsedTaxModelResult {
  const taxModelRaw = asRecord(raw);
  if (!taxModelRaw) {
    return {};
  }

  const passthrough: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(taxModelRaw)) {
    if (!KNOWN_TAX_MODEL_KEYS.has(key)) {
      passthrough[key] = value;
    }
  }

  return {
    taxModel: {
      federalRateBps: Number(taxModelRaw.federalRateBps ?? 0),
      federalOffset: parseAmount(String(taxModelRaw.federalOffset ?? 0)),
      ficaRateBps: Number(taxModelRaw.ficaRateBps ?? 0),
      flatRateBps: Number(taxModelRaw.flatRateBps ?? 0),
      fixedDeductions: parseAmount(String(taxModelRaw.fixedDeductions ?? 0))
    },
    passthrough: hasRecordEntries(passthrough) ? passthrough : undefined
  };
}

function parseCompensationData(raw: unknown): ParsedCompensationResult {
  const compensationRaw = asRecord(raw);
  if (!compensationRaw) {
    return {};
  }

  const passthroughTopLevel: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(compensationRaw)) {
    if (!KNOWN_COMPENSATION_KEYS.has(key)) {
      passthroughTopLevel[key] = value;
    }
  }

  const parsedTaxModel = parseTaxModelData(compensationRaw.taxModel);
  if (
    !parsedTaxModel.taxModel
    && compensationRaw.taxModel !== undefined
    && compensationRaw.taxModel !== null
  ) {
    // Not a mapping: keep the raw value verbatim rather than dropping it.
    passthroughTopLevel.taxModel = compensationRaw.taxModel;
  }

  const hasLegacyDeductions = Array.isArray(compensationRaw.deductions)
    && !Object.prototype.hasOwnProperty.call(compensationRaw, 'taxPercentBps')
    && !Object.prototype.hasOwnProperty.call(compensationRaw, 'retirementPercentBps');

  const percents = hasLegacyDeductions
    ? parseLegacyCompensationPercents(compensationRaw)
    : { taxPercentBps: Number(compensationRaw.taxPercentBps ?? 0), retirementPercentBps: Number(compensationRaw.retirementPercentBps ?? 0) };

  const gross = parseAmount(String(compensationRaw.gross ?? 0));

  // Versions 1 and 2 (and files with no version) applied the tax percent to full
  // gross. Version 3 applies it to taxable pay (gross − retirement), so convert
  // the percent to preserve take-home. Unknown future versions are treated as 3.
  const version = parseCompensationVersion(compensationRaw.version);
  const needsGrossBasisMigration = version === undefined || version < COMPENSATION_VERSION;
  const taxPercentBps = needsGrossBasisMigration
    ? convertGrossBasisTaxPercentBps(gross, percents.taxPercentBps, percents.retirementPercentBps)
    : percents.taxPercentBps;

  const normalizedCompensation = normalizeCompensation({
    version: COMPENSATION_VERSION,
    gross,
    taxPercentBps,
    retirementPercentBps: percents.retirementPercentBps,
    benefits: parseAmount(String(compensationRaw.benefits ?? 0)),
    reimbursement: parseAmount(String(compensationRaw.reimbursement ?? 0)),
    taxModel: parsedTaxModel.taxModel
  });

  const hasPassthrough = hasRecordEntries(passthroughTopLevel) || Boolean(parsedTaxModel.passthrough);
  const passthrough: BudgetFrontmatterPassthrough['compensation'] | undefined = hasPassthrough
    ? {
      topLevel: hasRecordEntries(passthroughTopLevel) ? passthroughTopLevel : undefined,
      taxModel: parsedTaxModel.passthrough
    }
    : undefined;

  return {
    compensation: normalizedCompensation,
    passthrough
  };
}

/**
 * Parse budget markdown into structured data
 */
export function parseBudgetMarkdown(content: string): BudgetData | null {
  // Normalize line endings (Windows → Unix)
  content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Extract frontmatter
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!frontmatterMatch) return null;

  const rawFrontmatter = asRecord(parseYamlObject(frontmatterMatch[1]));
  if (!rawFrontmatter || rawFrontmatter.type !== 'budget') return null;

  const passthroughTopLevel: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawFrontmatter)) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key)) {
      passthroughTopLevel[key] = value;
    }
  }

  const monthRaw = rawFrontmatter.month;
  const month = typeof monthRaw === 'string'
    ? monthRaw.trim()
    : String(monthRaw ?? '').trim();
  const paycheckDate = parseOptionalIsoDate(rawFrontmatter.paycheckDate);
  if (!paycheckDate && Object.prototype.hasOwnProperty.call(rawFrontmatter, 'paycheckDate')) {
    passthroughTopLevel.paycheckDate = rawFrontmatter.paycheckDate;
  }
  const fallbackIncome = parseAmount(String(rawFrontmatter.income ?? 0));

  const tagColors: Record<string, string> = {};
  const passthroughTagColors: Record<string, unknown> = {};
  const tagColorsData = asRecord(rawFrontmatter.tagColors);
  if (tagColorsData) {
    for (const [rawTag, rawColor] of Object.entries(tagColorsData)) {
      if (typeof rawColor === 'string') {
        tagColors[normalizeTag(rawTag)] = rawColor;
        continue;
      }
      passthroughTagColors[rawTag] = rawColor;
    }
  }

  let chartSize: number | undefined;
  const passthroughChart: Record<string, unknown> = {};
  const chartData = asRecord(rawFrontmatter.chart);
  if (chartData) {
    chartSize = parseOptionalPositiveNumber(chartData.size);
    for (const [key, value] of Object.entries(chartData)) {
      if (key !== 'size') {
        passthroughChart[key] = value;
      }
    }
  }

  let layoutSplitRatio: number | undefined;
  const passthroughLayout: Record<string, unknown> = {};
  const layoutData = asRecord(rawFrontmatter.layout);
  if (layoutData) {
    const splitRatio = parseOptionalPositiveNumber(layoutData.splitRatio);
    if (splitRatio !== undefined) {
      layoutSplitRatio = Math.max(
        MIN_LAYOUT_SPLIT_RATIO,
        Math.min(MAX_LAYOUT_SPLIT_RATIO, splitRatio)
      );
    }
    for (const [key, value] of Object.entries(layoutData)) {
      if (key !== 'splitRatio') {
        passthroughLayout[key] = value;
      }
    }
  }

  const parsedCompensation = parseCompensationData(rawFrontmatter.compensation);
  const compensationComputation = parsedCompensation.compensation
    ? computeCompensation(parsedCompensation.compensation)
    : null;
  const income = compensationComputation
    ? compensationComputation.takeHome
    : fallbackIncome;

  const passthrough: BudgetFrontmatterPassthrough | undefined =
    hasRecordEntries(passthroughTopLevel)
    || hasRecordEntries(passthroughTagColors)
    || hasRecordEntries(passthroughChart)
    || hasRecordEntries(passthroughLayout)
    || hasCompensationPassthroughEntries(parsedCompensation.passthrough)
      ? {
        topLevel: hasRecordEntries(passthroughTopLevel) ? passthroughTopLevel : undefined,
        tagColors: hasRecordEntries(passthroughTagColors) ? passthroughTagColors : undefined,
        chart: hasRecordEntries(passthroughChart) ? passthroughChart : undefined,
        layout: hasRecordEntries(passthroughLayout) ? passthroughLayout : undefined,
        compensation: hasCompensationPassthroughEntries(parsedCompensation.passthrough)
          ? parsedCompensation.passthrough
          : undefined
      }
      : undefined;

  // Parse categories and items
  const body = content.slice(frontmatterMatch[0].length);
  const categories: BudgetCategory[] = [];
  
  let currentCategory: BudgetCategory | null = null;
  // Column layout of the item table being read; null when not inside a table.
  let tableColumns: ItemTableColumns | null = null;
  let billColumns: BillTableColumns | null = null;
  let expectTableSeparator = false;

  // A section that holds a bill table is not a category.
  const billSections: BillSection[] = [];
  let currentBillSection: BillSection | null = null;
  const closeSection = () => {
    if (currentCategory && !(currentBillSection && currentCategory.items.length === 0)) {
      categories.push(currentCategory);
    }
    currentBillSection = null;
  };

  const lines = body.split('\n');

  for (const line of lines) {
    // Check for category header (## Category Name)
    const categoryMatch = line.match(/^##\s+(.+)/);
    if (categoryMatch) {
      closeSection();
      currentCategory = {
        name: categoryMatch[1].trim(),
        items: []
      };
      tableColumns = null;
      billColumns = null;
      expectTableSeparator = false;
      continue;
    }

    // Check for an item table row (| Item | Tag | Account | Amount |)
    const tableCells = splitTableRow(line);
    if (tableCells) {
      if (!currentCategory) continue;

      if (!tableColumns && !billColumns) {
        tableColumns = resolveItemTableColumns(tableCells);
        billColumns = tableColumns ? null : resolveBillTableColumns(tableCells);
        expectTableSeparator = tableColumns !== null || billColumns !== null;
        if (billColumns && !currentBillSection) {
          const heading = currentCategory.name;
          currentBillSection = {
            label: heading.startsWith(BILL_SECTION_PREFIX)
              ? heading.slice(BILL_SECTION_PREFIX.length).trim()
              : heading,
            bills: []
          };
          billSections.push(currentBillSection);
        }
        continue;
      }

      if (expectTableSeparator) {
        expectTableSeparator = false;
        if (isTableSeparatorRow(tableCells)) continue;
      }

      if (billColumns) {
        const bill = parseBillTableRow(tableCells, billColumns);
        if (bill) {
          currentBillSection?.bills.push(bill);
        }
        continue;
      }

      const item = tableColumns ? parseItemTableRow(tableCells, tableColumns) : null;
      if (item) {
        currentCategory.items.push(item);
      }
      continue;
    }

    // Any other line ends the current table.
    tableColumns = null;
    billColumns = null;
    expectTableSeparator = false;

    // Check for a legacy list item (- [tag] Name: amount)
    const item = parseLegacyItemLine(line);
    if (item && currentCategory) {
      currentCategory.items.push(item);
    }
  }

  // Don't forget the last category
  closeSection();
  attachBillSections(categories, billSections);

  return {
    type: 'budget',
    month,
    paycheckDate,
    income,
    compensation: parsedCompensation.compensation,
    categories,
    tagColors: Object.keys(tagColors).length > 0 ? tagColors : undefined,
    chart: chartSize !== undefined ? { size: chartSize } : undefined,
    layout: layoutSplitRatio !== undefined ? { splitRatio: layoutSplitRatio } : undefined,
    _frontmatterPassthrough: passthrough
  };
}

export function serializeBudgetMarkdown(data: BudgetData): string {
  const passthrough = data._frontmatterPassthrough;
  const normalizedCompensation = data.compensation
    ? normalizeCompensation(data.compensation)
    : undefined;
  const compensationComputation = normalizedCompensation
    ? computeCompensation(normalizedCompensation)
    : undefined;
  const computedIncome = compensationComputation
    ? compensationComputation.takeHome
    : data.income;

  const frontmatter: Record<string, unknown> = {
    ...(passthrough?.topLevel || {}),
    type: data.type,
    month: data.month,
    income: computedIncome
  };
  const normalizedPaycheckDate = parseOptionalIsoDate(data.paycheckDate);
  if (normalizedPaycheckDate) {
    frontmatter.paycheckDate = normalizedPaycheckDate;
  }

  if (normalizedCompensation && compensationComputation) {
    const compensationPassthrough = passthrough?.compensation;
    const compensationBlock: Record<string, unknown> = {
      ...(compensationPassthrough?.topLevel || {}),
      version: COMPENSATION_VERSION,
      gross: normalizedCompensation.gross,
      // Effective rate: equals the input in flat mode, derived in model mode.
      taxPercentBps: compensationComputation.taxPercentBps,
      retirementPercentBps: normalizedCompensation.retirementPercentBps
    };

    if (normalizedCompensation.benefits !== undefined && normalizedCompensation.benefits > 0) {
      compensationBlock.benefits = normalizedCompensation.benefits;
    }

    if (normalizedCompensation.reimbursement !== undefined && normalizedCompensation.reimbursement > 0) {
      compensationBlock.reimbursement = normalizedCompensation.reimbursement;
    }

    if (normalizedCompensation.taxModel) {
      const taxModel = normalizedCompensation.taxModel;
      const taxModelBlock: Record<string, unknown> = {
        ...(compensationPassthrough?.taxModel || {}),
        federalRateBps: taxModel.federalRateBps,
        federalOffset: taxModel.federalOffset
      };
      if (taxModel.ficaRateBps !== undefined && taxModel.ficaRateBps > 0) {
        taxModelBlock.ficaRateBps = taxModel.ficaRateBps;
      }
      taxModelBlock.flatRateBps = taxModel.flatRateBps;
      taxModelBlock.fixedDeductions = taxModel.fixedDeductions;
      compensationBlock.taxModel = taxModelBlock;
    }

    compensationBlock.computed = {
      taxableIncome: Number(compensationComputation.taxableIncome.toFixed(2)),
      taxAmount: Number(compensationComputation.taxAmount.toFixed(2)),
      retirementAmount: Number(compensationComputation.retirementAmount.toFixed(2)),
      takeHome: Number(compensationComputation.takeHome.toFixed(2))
    };

    frontmatter.compensation = compensationBlock;
  }

  const normalizedTagColors = normalizeTagColorMap(data.tagColors);
  if (Object.keys(normalizedTagColors).length > 0) {
    const sortedTagColors: Record<string, unknown> = {
      ...(passthrough?.tagColors || {})
    };
    const sortedTags = Object.keys(normalizedTagColors).sort((a, b) => a.localeCompare(b));
    for (const tag of sortedTags) {
      sortedTagColors[tag] = normalizedTagColors[tag];
    }
    frontmatter.tagColors = sortedTagColors;
  } else if (hasRecordEntries(passthrough?.tagColors)) {
    frontmatter.tagColors = {
      ...passthrough?.tagColors
    };
  }

  const nextLayout: Record<string, unknown> = {
    ...(passthrough?.layout || {})
  };
  if (data.layout?.splitRatio !== undefined) {
    nextLayout.splitRatio = Number(data.layout.splitRatio.toFixed(3));
  }
  if (hasRecordEntries(nextLayout)) {
    frontmatter.layout = nextLayout;
  }

  const nextChart: Record<string, unknown> = {
    ...(passthrough?.chart || {})
  };
  if (data.chart?.size !== undefined) {
    nextChart.size = data.chart.size;
  }
  if (hasRecordEntries(nextChart)) {
    frontmatter.chart = nextChart;
  }

  return `---\n${stringifyYamlObject(frontmatter).trimEnd()}\n---\n\n${serializeBudgetCategories(data.categories)}`;
}

/**
 * Calculate totals from budget data
 */
export function calculateTotals(data: BudgetData) {
  let totalAllocated = 0;
  const categoryTotals: Record<string, number> = {};

  for (const category of data.categories) {
    let categorySum = 0;
    for (const item of category.items) {
      categorySum += item.amount;
      totalAllocated += item.amount;
    }
    categoryTotals[category.name] = categorySum;
  }

  return {
    income: data.income,
    totalAllocated,
    unallocated: data.income - totalAllocated,
    categoryTotals
  };
}

/**
 * Get tag color mapping
 */
export function getTagColor(tag: string): string {
  const colors: Record<string, string> = {
    vault: '#059669',    // emerald - savings
    roth: '#0891b2',     // cyan - retirement
    taxable: '#6366f1',  // indigo - investments
    bill: '#dc2626',     // red - fixed bills
    sub: '#f59e0b',      // amber - subscriptions
    smoothed: '#427b58', // muted green - bills that are not due every month
    flex: '#8b5cf6',     // violet - discretionary
    default: '#6b7280'   // gray
  };
  
  return colors[tag.toLowerCase()] || colors.default;
}
