import { describe, expect, it } from 'vitest';
import { parseBudgetMarkdown, serializeBudgetMarkdown, BudgetData } from './parser';

describe('serializeBudgetMarkdown', () => {
  it('roundtrips core budget fields', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 5000,
      layout: { splitRatio: 0.39 },
      chart: { size: 320 },
      categories: [
        {
          name: 'Savings',
          items: [{ tag: 'vault', name: 'Emergency', amount: 500 }]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(parsed).not.toBeNull();
    expect(parsed?.income).toBe(data.income);
    expect(parsed?.month).toBe(data.month);
    expect(parsed?.layout?.splitRatio).toBe(data.layout?.splitRatio);
    expect(parsed?.chart?.size).toBe(data.chart?.size);
  });

  it('roundtrips normalized tag colors', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 5000,
      tagColors: {
        'fixed expenses': '#dc2626',
        'Needs/Wants': '#8b5cf6'
      },
      categories: [
        {
          name: 'Items',
          items: [{ tag: 'Fixed Expenses', name: 'Mortgage', amount: 1800 }]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(parsed?.tagColors).toEqual({
      'Fixed expenses': '#dc2626',
      'Needs/wants': '#8b5cf6'
    });
  });

  it('keeps special characters and decimals in item lines', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 5000,
      categories: [
        {
          name: 'Test & More (stuff)',
          items: [
            { tag: 'sub', name: "O'Reilly & Sons", amount: 100 },
            { tag: 'sub', name: 'AT&T (Mobile)', amount: 80 },
            { tag: 'sub', name: 'Netflix', amount: 15.99 }
          ]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(parsed?.categories[0].name).toBe('Test & More (stuff)');
    expect(parsed?.categories[0].items[0].name).toBe("O'Reilly & Sons");
    expect(parsed?.categories[0].items[1].name).toBe('AT&T (Mobile)');
    expect(parsed?.categories[0].items[2].amount).toBe(15.99);
  });

  it('supports empty categories and zero amounts', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 5000,
      categories: [
        { name: 'Empty', items: [] },
        { name: 'Has Items', items: [{ tag: 'flex', name: 'Free Thing', amount: 0 }] }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(parsed?.categories).toHaveLength(2);
    expect(parsed?.categories[0].items).toHaveLength(0);
    expect(parsed?.categories[1].items[0].amount).toBe(0);
  });

  it('roundtrips many items without dropping entries', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({
      tag: 'flex',
      name: `Item ${i + 1}`,
      amount: (i + 1) * 10
    }));

    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 50000,
      categories: [{ name: 'Many Items', items }]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(parsed?.categories[0].items).toHaveLength(50);
    expect(parsed?.categories[0].items[0].amount).toBe(10);
    expect(parsed?.categories[0].items[49].amount).toBe(500);
  });

  it('includes expected top-level frontmatter fields', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 5000,
      layout: { splitRatio: 0.31 },
      chart: { size: 280 },
      categories: [
        {
          name: 'Savings',
          items: [
            { tag: 'vault', name: 'Emergency Fund', amount: 500 },
            { tag: 'vault', name: 'Vacation Fund', amount: 200 }
          ]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);

    expect(serialized).toContain('type:');
    expect(serialized).toContain('month:');
    expect(serialized).toContain('income: 5000');
    expect(serialized).toContain('layout:');
    expect(serialized).toContain('splitRatio: 0.31');
    expect(serialized).toContain('chart:');
    expect(serialized).toContain('size: 280');
  });

  it('serializes compensation and derives income from computed take-home', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      paycheckDate: '2026-02-15',
      income: 0,
      compensation: {
        version: 3,
        gross: 1000,
        taxPercentBps: 2500,
        retirementPercentBps: 1000,
        reimbursement: 20
      },
      categories: [
        {
          name: 'Items',
          items: [{ tag: 'bill', name: 'Rent', amount: 200 }]
        }
      ]
    };

    const serialized = serializeBudgetMarkdown(data);
    const parsed = parseBudgetMarkdown(serialized);

    expect(serialized).toContain('compensation:');
    expect(serialized).toContain('version: 3');
    expect(serialized).toContain('gross: 1000');
    expect(serialized).toContain('taxPercentBps: 2500');
    expect(serialized).toContain('retirementPercentBps: 1000');
    expect(serialized).toContain('reimbursement: 20');
    expect(serialized).not.toContain('taxModel');
    expect(serialized).toContain('computed:');
    expect(serialized).toContain('taxableIncome: 900');
    expect(serialized).toContain('taxAmount: 225');
    expect(serialized).toContain('retirementAmount: 100');
    expect(serialized).toContain('takeHome: 695');
    expect(serialized).toContain('income: 695');
    expect(serialized).toMatch(/paycheckDate:\s*"?2026-02-15"?/);
    expect(parsed?.income).toBe(695);
    expect(parsed?.paycheckDate).toBe('2026-02-15');
    expect(parsed?.compensation).toEqual({
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000,
      reimbursement: 20
    });
  });

  it('writes compensation keys in a fixed order and omits reimbursement when zero', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 0,
      compensation: {
        version: 3,
        gross: 1000,
        taxPercentBps: 2500,
        retirementPercentBps: 1000,
        reimbursement: 0
      },
      categories: []
    };

    const serialized = serializeBudgetMarkdown(data);
    expect(serialized).not.toContain('reimbursement');
    expect(serialized).toContain(`compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2500
  retirementPercentBps: 1000
  computed:
    taxableIncome: 900
    taxAmount: 225
    retirementAmount: 100
    takeHome: 675
`);
    expect(serializeBudgetMarkdown(data)).toBe(serialized);
  });

  it('serializes model-mode compensation with the derived tax percent', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 0,
      compensation: {
        version: 3,
        gross: 1000,
        taxPercentBps: 9999,
        retirementPercentBps: 1000,
        reimbursement: 20,
        taxModel: {
          federalRateBps: 2000,
          federalOffset: 50,
          flatRateBps: 1000,
          fixedDeductions: 5
        }
      },
      categories: []
    };

    const serialized = serializeBudgetMarkdown(data);
    expect(serialized).toContain('income: 685');
    expect(serialized).toContain(`compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2611
  retirementPercentBps: 1000
  reimbursement: 20
  taxModel:
    federalRateBps: 2000
    federalOffset: 50
    flatRateBps: 1000
    fixedDeductions: 5
  computed:
    taxableIncome: 900
    taxAmount: 235
    retirementAmount: 100
    takeHome: 685
`);

    const parsed = parseBudgetMarkdown(serialized);
    expect(parsed?.income).toBe(685);
    expect(parsed?.compensation?.taxPercentBps).toBe(2611);
    expect(parsed?.compensation?.taxModel).toEqual(data.compensation?.taxModel);
    expect(serializeBudgetMarkdown(parsed!)).toBe(serialized);
  });

  it('writes benefits and the FICA rate in a fixed position and round-trips to the same bytes', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 0,
      compensation: {
        version: 3,
        gross: 1000,
        taxPercentBps: 0,
        retirementPercentBps: 1000,
        benefits: 50,
        reimbursement: 20,
        taxModel: {
          federalRateBps: 2000,
          federalOffset: 50,
          ficaRateBps: 800,
          flatRateBps: 200,
          fixedDeductions: 5
        }
      },
      categories: []
    };

    const serialized = serializeBudgetMarkdown(data);
    expect(serialized).toContain('income: 649');
    expect(serialized).toContain(`compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2600
  retirementPercentBps: 1000
  benefits: 50
  reimbursement: 20
  taxModel:
    federalRateBps: 2000
    federalOffset: 50
    ficaRateBps: 800
    flatRateBps: 200
    fixedDeductions: 5
  computed:
    taxableIncome: 850
    taxAmount: 221
    retirementAmount: 100
    takeHome: 649
`);

    const parsed = parseBudgetMarkdown(serialized);
    expect(parsed?.compensation?.benefits).toBe(50);
    expect(parsed?.compensation?.taxModel?.ficaRateBps).toBe(800);
    expect(serializeBudgetMarkdown(parsed!)).toBe(serialized);
  });

  it('omits benefits and the FICA rate when they are zero', () => {
    const serialized = serializeBudgetMarkdown({
      type: 'budget',
      month: '2026-02',
      income: 0,
      compensation: {
        version: 3,
        gross: 1000,
        taxPercentBps: 0,
        retirementPercentBps: 1000,
        benefits: 0,
        taxModel: {
          federalRateBps: 2000,
          federalOffset: 50,
          ficaRateBps: 0,
          flatRateBps: 1000,
          fixedDeductions: 5
        }
      },
      categories: []
    });

    expect(serialized).not.toContain('benefits');
    expect(serialized).not.toContain('ficaRateBps');
    expect(serialized).toContain('takeHome: 665');
  });

  it('preserves unknown taxModel keys ahead of the known keys', () => {
    const source = `---
type: budget
month: 2026-02
income: 0
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 0
  retirementPercentBps: 0
  taxModel:
    federalRateBps: 1000
    federalOffset: 0
    flatRateBps: 0
    fixedDeductions: 0
    source: example
---

## Items
- [bill] Rent: 200
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed).not.toBeNull();

    const serialized = serializeBudgetMarkdown(parsed!);
    expect(serialized).toContain(`  taxModel:
    source: "example"
    federalRateBps: 1000
    federalOffset: 0
    flatRateBps: 0
    fixedDeductions: 0
`);
    expect(serialized).toContain('taxPercentBps: 1000');
    expect(serializeBudgetMarkdown(parseBudgetMarkdown(serialized)!)).toBe(serialized);
  });

  it('migrates a v2 note to v3 on serialize while preserving take-home', () => {
    const source = `---
type: budget
month: 2026-02
income: 650
compensation:
  version: 2
  gross: 1000
  taxPercentBps: 2500
  retirementPercentBps: 1000
  computed:
    taxAmount: 250
    retirementAmount: 100
    takeHome: 650
---

## Items
- [bill] Rent: 200
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed?.compensation?.version).toBe(3);
    expect(parsed?.income).toBe(649.98);

    const serialized = serializeBudgetMarkdown(parsed!);
    expect(serialized).toContain('income: 649.98');
    expect(serialized).toContain('version: 3');
    expect(serialized).toContain('taxPercentBps: 2778');
    expect(serialized).toContain('taxableIncome: 900');
    expect(serialized).toContain('taxAmount: 250.02');
    expect(serialized).toContain('takeHome: 649.98');
    expect(serialized).not.toContain('version: 2');

    const reparsed = parseBudgetMarkdown(serialized);
    expect(reparsed?.compensation).toEqual({
      version: 3,
      gross: 1000,
      taxPercentBps: 2778,
      retirementPercentBps: 1000
    });
    expect(reparsed?.income).toBe(649.98);
    expect(serializeBudgetMarkdown(reparsed!)).toBe(serialized);
  });

  it('preserves unknown top-level and nested frontmatter keys across updates', () => {
    const source = `---
type: budget
month: 2026-02
income: 5000
currency: USD
rollover: true
layout:
  splitRatio: 0.31
  minSidebar: 260
chart:
  size: 280
  theme: mono
---

## Items
- [bill] Rent: 1800
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed).not.toBeNull();

    const updated: BudgetData = {
      ...parsed!,
      income: 6100,
      layout: { splitRatio: 0.42 },
      chart: { size: 320 }
    };

    const serialized = serializeBudgetMarkdown(updated);

    expect(serialized).toContain('currency: "USD"');
    expect(serialized).toContain('rollover: true');
    expect(serialized).toContain('layout:');
    expect(serialized).toContain('minSidebar: 260');
    expect(serialized).toContain('splitRatio: 0.42');
    expect(serialized).toContain('chart:');
    expect(serialized).toContain('theme: "mono"');
    expect(serialized).toContain('size: 320');
  });

  it('preserves unknown nested tagColors keys when writing normalized colors', () => {
    const source = `---
type: budget
month: 2026-02
income: 5000
tagColors:
  flex: "#8b5cf6"
  metadata: true
---

## Items
- [flex] Groceries: 400
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed).not.toBeNull();

    const updated: BudgetData = {
      ...parsed!,
      tagColors: {
        ...(parsed!.tagColors || {}),
        Flex: '#123456'
      }
    };

    const serialized = serializeBudgetMarkdown(updated);
    expect(serialized).toContain('metadata: true');
    expect(serialized).toContain('Flex: "#123456"');
  });

  it('preserves unknown top-level compensation keys while writing v3 shape', () => {
    const source = `---
type: budget
month: 2026-02
income: 5000
compensation:
  version: 1
  gross: 1000
  provider: "manual"
  deductions:
    -
      id: d001
      label: Tax
      mode: percent
      percentBps: 2000
      amount: 0
---

## Items
- [bill] Rent: 200
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed).not.toBeNull();
    expect(parsed?.compensation?.version).toBe(3);
    // No retirement in the legacy note, so the migrated percent is unchanged.
    expect(parsed?.compensation?.taxPercentBps).toBe(2000);

    const updated: BudgetData = {
      ...parsed!,
      compensation: {
        ...parsed!.compensation!,
        taxPercentBps: 2500,
        retirementPercentBps: 1000
      }
    };

    const serialized = serializeBudgetMarkdown(updated);
    expect(serialized).toContain('provider: "manual"');
    expect(serialized).toContain('version: 3');
    expect(serialized).not.toContain('deductions');
    expect(serialized).toContain('taxPercentBps: 2500');
    expect(serialized).toContain('retirementPercentBps: 1000');
    expect(serialized).toContain('computed:');
    expect(serialized).toContain('taxableIncome: 900');
    expect(serialized).toContain('taxAmount: 225');
    expect(serialized).toContain('retirementAmount: 100');
    expect(serialized).toContain('takeHome: 675');
  });

  it('overwrites stale persisted compensation computed values on serialize', () => {
    const source = `---
type: budget
month: 2026-02
income: 5000
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2500
  retirementPercentBps: 1000
  computed:
    taxableIncome: 1
    taxAmount: 1
    retirementAmount: 2
    takeHome: 3
---

## Items
- [bill] Rent: 200
`;

    const parsed = parseBudgetMarkdown(source);
    expect(parsed).not.toBeNull();

    const serialized = serializeBudgetMarkdown(parsed!);
    expect(serialized).toContain('computed:');
    expect(serialized).toContain('taxableIncome: 900');
    expect(serialized).toContain('taxAmount: 225');
    expect(serialized).toContain('retirementAmount: 100');
    expect(serialized).toContain('takeHome: 675');
  });
});
