import type { App, TFile } from 'obsidian';
import { getCurrentMonthBudgetName, orderBudgetFileCandidates } from '../budgetFileSelection';
import { serializeBudgetCategories, type BudgetCategory } from '../parser';

export interface NewBudgetTemplateSettings {
  defaultIncome: number;
  defaultCategories: string[];
}

type IsBudgetMarkdownFile = (file: TFile) => Promise<boolean>;

interface YearMonthToken {
  year: number;
  month: number;
}

interface IndexedBudget {
  file: TFile;
  month: string;
  /** The day this budget ends: its payday, or the last of the month when it has none. */
  closingDay: string;
  /** Named after its month, like `2026-03-budget`. A budget for one event is not. */
  isMonthly: boolean;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR_MONTH_FROM_FILENAME_PATTERN = /(\d{4})-(0[1-9]|1[0-2])/;

export class BudgetFileService {
  constructor(
    private app: App,
    private isBudgetMarkdownFile: IsBudgetMarkdownFile,
    private now: () => Date = () => new Date()
  ) {}

  async findMostRelevantBudgetFile(): Promise<TFile | null> {
    const files = this.app.vault.getMarkdownFiles();
    const currentMonthName = getCurrentMonthBudgetName(this.now());
    const candidates = orderBudgetFileCandidates(files, currentMonthName);

    for (const file of candidates) {
      if (await this.isBudgetMarkdownFile(file)) {
        return file;
      }
    }

    return null;
  }

  /** The budget of one month, `YYYY-MM`. When a month has more: the monthly one, then the newest. */
  findBudgetFileForMonth(month: string): TFile | null {
    const budgets = this.getIndexedBudgets().filter((budget) => budget.month === month);
    return (budgets.find(({ isMonthly }) => isMonthly) ?? budgets[0])?.file ?? null;
  }

  /**
   * The budget that is in use today: the one whose payday comes next. A budget stays current
   * through its payday, because that is the day it is closed. When all paydays are over, the
   * last budget is current until there is a next one.
   */
  async findCurrentBudgetFile(): Promise<TFile | null> {
    const today = this.getToday();
    const budgets = this.getIndexedBudgets()
      .filter(({ isMonthly }) => isMonthly)
      .sort((a, b) => a.closingDay.localeCompare(b.closingDay));
    const current = budgets.find(({ closingDay }) => closingDay >= today) ?? budgets[budgets.length - 1];
    return current?.file ?? this.findMostRelevantBudgetFile();
  }

  /** All budgets that Obsidian has indexed, the last changed one first. */
  private getIndexedBudgets(): IndexedBudget[] {
    return this.app.vault.getMarkdownFiles()
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .flatMap((file) => {
        const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const month = String(frontmatter?.month);
        if (frontmatter?.type !== 'budget' || !YEAR_MONTH_PATTERN.test(month)) return [];
        const paycheckDate = String(frontmatter.paycheckDate);
        return [{
          file,
          month,
          closingDay: ISO_DATE_PATTERN.test(paycheckDate) ? paycheckDate : `${month}-31`,
          isMonthly: file.basename.startsWith(month)
        }];
      });
  }

  async createNewBudgetFile(settings: NewBudgetTemplateSettings): Promise<TFile> {
    const month = this.getCurrentMonth();
    const fileName = `${month}-budget.md`;
    const template = this.buildTemplate(month, settings);
    return this.app.vault.create(fileName, template);
  }

  resolveNextMonthTarget(
    sourceFile: TFile,
    sourceMonth: string | null | undefined
  ): { targetMonth: string; targetPath: string } {
    const sourceToken = this.resolveSourceMonthToken(sourceMonth, sourceFile.path);
    const targetToken = incrementYearMonthToken(sourceToken);
    const targetMonth = formatYearMonthToken(targetToken);
    const targetFileName = `${targetMonth}-budget.md`;
    return {
      targetMonth,
      targetPath: joinParentPath(sourceFile.path, targetFileName)
    };
  }

  findFileByPath(filePath: string): TFile | null {
    const abstractFile = this.app.vault.getAbstractFileByPath(filePath);
    return isFileLike(abstractFile) ? abstractFile : null;
  }

  async createBudgetFileAtPath(filePath: string, content: string): Promise<TFile> {
    return this.app.vault.create(filePath, content);
  }

  private getCurrentMonth(): string {
    return this.getToday().slice(0, 7);
  }

  /** `YYYY-MM-DD` in the time zone of the device. */
  private getToday(): string {
    const date = this.now();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  private buildTemplate(month: string, settings: NewBudgetTemplateSettings): string {
    const defaultTags: Record<string, string> = {
      Savings: 'vault',
      Investments: 'roth',
      'Fixed Expenses': 'bill',
      Subscriptions: 'sub',
      Discretionary: 'flex'
    };

    const categories: BudgetCategory[] = settings.defaultCategories.map((category) => ({
      name: category,
      items: [{ tag: defaultTags[category] || 'item', name: 'Item', amount: 0 }]
    }));
    const categoryContent = serializeBudgetCategories(categories);

    return `---
type: budget
month: ${month}
income: ${settings.defaultIncome}
compensation:
  version: 3
  gross: ${settings.defaultIncome}
  taxPercentBps: 0
  retirementPercentBps: 0
---

${categoryContent}`;
  }

  private resolveSourceMonthToken(
    sourceMonth: string | null | undefined,
    sourcePath: string
  ): YearMonthToken {
    const fromSourceMonth = parseYearMonthToken(sourceMonth || '');
    if (fromSourceMonth) {
      return fromSourceMonth;
    }

    const fileName = sourcePath.split('/').pop() || sourcePath;
    const fileNameMatch = fileName.match(YEAR_MONTH_FROM_FILENAME_PATTERN);
    if (fileNameMatch) {
      const fromFileName = parseYearMonthToken(`${fileNameMatch[1]}-${fileNameMatch[2]}`);
      if (fromFileName) {
        return fromFileName;
      }
    }

    const now = this.now();
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1
    };
  }
}

function parseYearMonthToken(value: string): YearMonthToken | null {
  const trimmed = value.trim();
  const match = trimmed.match(YEAR_MONTH_PATTERN);
  if (!match) {
    return null;
  }

  return {
    year: Number(match[1]),
    month: Number(match[2])
  };
}

function incrementYearMonthToken(token: YearMonthToken): YearMonthToken {
  if (token.month < 12) {
    return {
      year: token.year,
      month: token.month + 1
    };
  }

  return {
    year: token.year + 1,
    month: 1
  };
}

function formatYearMonthToken(token: YearMonthToken): string {
  return `${token.year}-${String(token.month).padStart(2, '0')}`;
}

function joinParentPath(sourcePath: string, targetFileName: string): string {
  const slashIndex = sourcePath.lastIndexOf('/');
  if (slashIndex === -1) {
    return targetFileName;
  }

  const parent = sourcePath.slice(0, slashIndex);
  return parent.length > 0
    ? `${parent}/${targetFileName}`
    : targetFileName;
}

function isFileLike(value: unknown): value is TFile {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const maybeFile = value as { path?: unknown; extension?: unknown };
  if (typeof maybeFile.path !== 'string') {
    return false;
  }

  if (typeof maybeFile.extension === 'string') {
    return true;
  }

  return maybeFile.path.toLowerCase().endsWith('.md');
}
