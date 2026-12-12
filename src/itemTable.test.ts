import { describe, expect, it } from 'vitest';
import {
  BudgetData,
  normalizeAccount,
  parseBudgetMarkdown,
  serializeBudgetCategories,
  serializeBudgetMarkdown
} from './parser';

const FRONTMATTER = `---
type: budget
month: 2026-03
income: 1000
---
`;

function parseBody(body: string): BudgetData {
  const parsed = parseBudgetMarkdown(`${FRONTMATTER}\n${body}`);
  expect(parsed).not.toBeNull();
  return parsed!;
}

describe('item table serialization', () => {
  it('writes one table per category with all four columns in fixed order', () => {
    const body = serializeBudgetCategories([
      {
        name: 'Items',
        items: [
          { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
          { tag: 'Vault', name: 'Savings', amount: 200 },
          { tag: 'Sub', name: 'Music', amount: 10.5, account: 'Credit' }
        ]
      }
    ]);

    expect(body).toBe(
      '## Items\n' +
      '\n' +
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Rent | Bill | Checking | 500 |\n' +
      '| Savings | Vault |  | 200 |\n' +
      '| Music | Sub | Credit | 10.5 |\n' +
      '\n'
    );
  });

  it('writes the table header for an empty category and nothing for no categories', () => {
    expect(serializeBudgetCategories([{ name: 'Empty', items: [] }])).toBe(
      '## Empty\n\n| Item | Tag | Account | Amount |\n| --- | --- | --- | --- |\n\n'
    );
    expect(serializeBudgetCategories([])).toBe('');
  });

  it('escapes pipes, trims cells, and drops a blank account', () => {
    const body = serializeBudgetCategories([
      {
        name: 'Items',
        items: [
          { tag: 'Bill', name: '  Power | Gas ', amount: 100, account: '   ' },
          { tag: '', name: 'Water', amount: 40, account: ' Joint  Checking ' }
        ]
      }
    ]);

    expect(body).toContain('| Power \\| Gas | Bill |  | 100 |\n');
    expect(body).toContain('| Water | Item | Joint Checking | 40 |\n');
  });

  it('places the body after the frontmatter with one blank line', () => {
    const serialized = serializeBudgetMarkdown({
      type: 'budget',
      month: '2026-03',
      income: 1000,
      categories: [{ name: 'Items', items: [{ tag: 'Bill', name: 'Rent', amount: 500 }] }]
    });

    expect(serialized.endsWith(
      '---\n\n## Items\n\n| Item | Tag | Account | Amount |\n| --- | --- | --- | --- |\n| Rent | Bill |  | 500 |\n\n'
    )).toBe(true);
  });
});

describe('item table parsing', () => {
  it('parses rows and leaves account absent for an empty cell', () => {
    const data = parseBody(
      '## Items\n\n' +
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Rent | Bill | Checking | 500 |\n' +
      '| Savings | Vault |  | 200 |\n'
    );

    expect(data.categories).toHaveLength(1);
    expect(data.categories[0].items).toEqual([
      { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
      { tag: 'Vault', name: 'Savings', amount: 200 }
    ]);
    expect('account' in data.categories[0].items[1]).toBe(false);
  });

  it('maps columns by header name, in any order and letter case', () => {
    const data = parseBody(
      '## Items\n\n' +
      '| amount | ACCOUNT | Item | tag |\n' +
      '|---:|:---|---|---|\n' +
      '| $1,500 | Checking | Rent | Bill |\n'
    );

    expect(data.categories[0].items).toEqual([
      { tag: 'Bill', name: 'Rent', amount: 1500, account: 'Checking' }
    ]);
  });

  it('accepts a table without Tag or Account columns', () => {
    const data = parseBody(
      '## Items\n\n| Item | Amount |\n| --- | --- |\n| Rent | 500 |\n'
    );

    expect(data.categories[0].items).toEqual([{ tag: 'Item', name: 'Rent', amount: 500 }]);
  });

  it('reads escaped pipes and skips rows without a name', () => {
    const data = parseBody(
      '## Items\n\n' +
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Power \\| Gas | Bill | A \\| B | 100 |\n' +
      '|  | Bill | Checking | 5 |\n'
    );

    expect(data.categories[0].items).toEqual([
      { tag: 'Bill', name: 'Power | Gas', amount: 100, account: 'A | B' }
    ]);
  });

  it('ignores table rows that have no item header or come before the first category', () => {
    const data = parseBody(
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Early | Bill |  | 1 |\n' +
      '\n' +
      '## Items\n\n' +
      '| Note | Value |\n' +
      '| --- | --- |\n' +
      '| Rent | 500 |\n'
    );

    expect(data.categories).toHaveLength(1);
    expect(data.categories[0].items).toEqual([]);
  });

  it('keeps one table per category', () => {
    const data = parseBody(
      '## Fixed\n\n' +
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Rent | Bill | Checking | 500 |\n' +
      '\n' +
      '## Savings\n\n' +
      '| Item | Tag | Account | Amount |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Fund | Vault |  | 200 |\n'
    );

    expect(data.categories.map((category) => category.name)).toEqual(['Fixed', 'Savings']);
    expect(data.categories[1].items).toEqual([{ tag: 'Vault', name: 'Fund', amount: 200 }]);
  });
});

describe('legacy list items', () => {
  it('still parses list lines and splits a trailing " - Account" off the name', () => {
    const data = parseBody(
      '## Items\n' +
      '- [Bill] Rent - Checking: 500\n' +
      '- [Vault] Savings: 200\n' +
      '- [Sub] Plan: Family - Tier 2 - Credit: 20\n' +
      '- [Flex] Co-pay: 30\n'
    );

    expect(data.categories[0].items).toEqual([
      { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
      { tag: 'Vault', name: 'Savings', amount: 200 },
      { tag: 'Sub', name: 'Plan: Family - Tier 2', amount: 20, account: 'Credit' },
      { tag: 'Flex', name: 'Co-pay', amount: 30 }
    ]);
  });

  it('converts a legacy note to the table format on serialize', () => {
    const data = parseBody('## Items\n- [Bill] Rent - Checking: 500\n- [Vault] Savings: 200\n');
    const serialized = serializeBudgetMarkdown(data);

    expect(serialized).toContain(
      '## Items\n\n| Item | Tag | Account | Amount |\n| --- | --- | --- | --- |\n' +
      '| Rent | Bill | Checking | 500 |\n| Savings | Vault |  | 200 |\n'
    );
    expect(serialized).not.toContain('- [Bill]');
  });
});

describe('item table round trip', () => {
  it('is byte-identical through parse and serialize', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-03',
      income: 1000,
      categories: [
        {
          name: 'Items',
          items: [
            { tag: 'Bill', name: 'Rent', amount: 500, account: 'Checking' },
            { tag: 'Bill', name: 'Power | Gas', amount: 100.25, account: 'Credit' },
            { tag: 'Vault', name: 'Savings', amount: 200 }
          ]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const reparsed = parseBudgetMarkdown(serialized);

    expect(reparsed?.categories).toEqual(data.categories);
    expect(serializeBudgetMarkdown(reparsed!)).toBe(serialized);
  });
});

describe('normalizeAccount', () => {
  it('trims, collapses whitespace, keeps letter case, and returns undefined when empty', () => {
    expect(normalizeAccount('  Joint   Checking ')).toBe('Joint Checking');
    expect(normalizeAccount('eSavings')).toBe('eSavings');
    expect(normalizeAccount('​  ')).toBeUndefined();
    expect(normalizeAccount('')).toBeUndefined();
    expect(normalizeAccount(undefined)).toBeUndefined();
    expect(normalizeAccount(12)).toBeUndefined();
  });
});
