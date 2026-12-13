import { describe, expect, it } from 'vitest';
import {
  applyComputedIncome,
  cloneCompensation,
  cloneCompensationForNextMonth,
  computeCompensation,
  convertGrossBasisTaxPercentBps,
  createStarterCompensationZero,
  normalizeCompensation
} from './compensation';
import type { BudgetData, CompensationData } from './parser';

describe('compensation math (flat mode)', () => {
  it('computes starter scaffold as all zeros', () => {
    const starter = createStarterCompensationZero();
    const computed = computeCompensation(starter);

    expect(starter.version).toBe(3);
    expect(computed.gross).toBe(0);
    expect(computed.taxableIncome).toBe(0);
    expect(computed.taxAmount).toBe(0);
    expect(computed.retirementAmount).toBe(0);
    expect(computed.reimbursement).toBe(0);
    expect(computed.totalDeductions).toBe(0);
    expect(computed.takeHome).toBe(0);
    expect(computed.isTaxDerived).toBe(false);
    expect(computed.taxBreakdown).toBeUndefined();
  });

  it('applies retirement pre-tax and tax to taxable pay', () => {
    const compensation: CompensationData = {
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000
    };

    const computed = computeCompensation(compensation);
    expect(computed.retirementAmount).toBe(100);
    expect(computed.taxableIncome).toBe(900);
    expect(computed.taxAmount).toBe(225);
    expect(computed.taxPercentBps).toBe(2500);
    expect(computed.totalDeductions).toBe(325);
    expect(computed.takeHome).toBe(675);
    expect(computed.reimbursement).toBe(0);
    expect(computed.isTaxDerived).toBe(false);
  });

  it('adds a non-taxable reimbursement to take-home', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000,
      reimbursement: 20
    });

    expect(computed.taxAmount).toBe(225);
    expect(computed.reimbursement).toBe(20);
    expect(computed.takeHome).toBe(695);
  });

  it('keeps integer-cent rounding for fractional percents', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 2275,
      retirementPercentBps: 1600
    });

    expect(computed.retirementAmount).toBe(160);
    expect(computed.taxableIncome).toBe(840);
    expect(computed.taxAmount).toBe(191.1);
    expect(computed.takeHome).toBe(648.9);
  });

  it('flags negative take-home when tax on taxable pay exceeds it', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 10000,
      retirementPercentBps: 4000,
      taxModel: {
        federalRateBps: 10000,
        federalOffset: 0,
        flatRateBps: 5000,
        fixedDeductions: 0
      }
    });

    expect(computed.takeHome).toBe(-500);
    expect(computed.negativeTakeHome).toBe(true);
  });
});

describe('compensation math (payroll tax model)', () => {
  it('derives tax from federal, flat and fixed components', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 0,
      retirementPercentBps: 1000,
      reimbursement: 20,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 50,
        flatRateBps: 1000,
        fixedDeductions: 5
      }
    });

    expect(computed.taxableIncome).toBe(900);
    expect(computed.taxBreakdown).toEqual({
      federalAmount: 130,
      ficaAmount: 0,
      flatAmount: 100,
      fixedAmount: 5
    });
    expect(computed.taxAmount).toBe(235);
    expect(computed.taxPercentBps).toBe(2611);
    expect(computed.isTaxDerived).toBe(true);
    expect(computed.totalDeductions).toBe(335);
    expect(computed.takeHome).toBe(685);
  });

  it('takes pre-tax benefits out of the federal and FICA bases only', () => {
    const computed = computeCompensation({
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
    });

    // Retirement stays on full gross: 100. Taxable = 1000 − 100 − 50 = 850.
    // Federal = 20% × 850 − 50 = 120. FICA = 8% × (1000 − 50) = 76.
    // Flat = 2% × 1000 = 20. Fixed = 5. Tax = 221 (26% of 850).
    expect(computed.retirementAmount).toBe(100);
    expect(computed.benefits).toBe(50);
    expect(computed.taxableIncome).toBe(850);
    expect(computed.taxBreakdown).toEqual({
      federalAmount: 120,
      ficaAmount: 76,
      flatAmount: 20,
      fixedAmount: 5
    });
    expect(computed.taxAmount).toBe(221);
    expect(computed.taxPercentBps).toBe(2600);
    expect(computed.totalDeductions).toBe(371);
    expect(computed.takeHome).toBe(649);
  });

  it('applies the FICA rate to full gross when there are no benefits', () => {
    const split = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 0,
      retirementPercentBps: 1000,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 50,
        ficaRateBps: 800,
        flatRateBps: 200,
        fixedDeductions: 5
      }
    });
    const lumped = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 0,
      retirementPercentBps: 1000,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 50,
        flatRateBps: 1000,
        fixedDeductions: 5
      }
    });

    expect(split.taxAmount).toBe(235);
    expect(split.takeHome).toBe(lumped.takeHome);
  });

  it('floors federal tax at zero when the offset exceeds the linear amount', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 500,
        flatRateBps: 0,
        fixedDeductions: 0
      }
    });

    expect(computed.taxBreakdown?.federalAmount).toBe(0);
    expect(computed.taxAmount).toBe(0);
    expect(computed.taxPercentBps).toBe(0);
    expect(computed.takeHome).toBe(100);
  });

  it('allows a negative offset to increase federal withholding', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 1000,
        federalOffset: -25,
        flatRateBps: 0,
        fixedDeductions: 0
      }
    });

    expect(computed.taxBreakdown?.federalAmount).toBe(125);
    expect(computed.takeHome).toBe(875);
  });

  it('reports a zero effective rate when taxable pay is zero', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 0,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 0,
        flatRateBps: 0,
        fixedDeductions: 10
      }
    });

    expect(computed.taxAmount).toBe(10);
    expect(computed.taxPercentBps).toBe(0);
    expect(computed.takeHome).toBe(-10);
    expect(computed.negativeTakeHome).toBe(true);
  });
});

describe('compensation normalization', () => {
  it('clamps gross and percent values to valid ranges', () => {
    const normalized = normalizeCompensation({
      version: 3,
      gross: -100,
      taxPercentBps: 20000,
      retirementPercentBps: -40
    });

    expect(normalized.version).toBe(3);
    expect(normalized.gross).toBe(0);
    expect(normalized.taxPercentBps).toBe(10000);
    expect(normalized.retirementPercentBps).toBe(0);
    expect(normalized).not.toHaveProperty('reimbursement');
    expect(normalized).not.toHaveProperty('taxModel');
  });

  it('drops a zero or negative reimbursement and keeps a positive one', () => {
    expect(normalizeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      reimbursement: 0
    })).not.toHaveProperty('reimbursement');

    expect(normalizeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      reimbursement: -5
    })).not.toHaveProperty('reimbursement');

    expect(normalizeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      reimbursement: 12.345
    }).reimbursement).toBe(12.35);
  });

  it('keeps two decimal places of basis points on model rates', () => {
    const computation = computeCompensation({
      version: 3,
      gross: 10000,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 2000.555,
        federalOffset: 0,
        flatRateBps: 912.34,
        fixedDeductions: 0
      }
    });

    // 2000.555 rounds to 2000.56 bps → 20.0056% of 10000 = 2000.56
    // 912.34 bps → 9.1234% of 10000 = 912.34
    expect(computation.taxBreakdown).toEqual({
      federalAmount: 2000.56,
      ficaAmount: 0,
      flatAmount: 912.34,
      fixedAmount: 0
    });
    expect(computation.taxAmount).toBe(2912.9);
    expect(computation.takeHome).toBe(7087.1);

    const normalized = normalizeCompensation({
      version: 3,
      gross: 10000,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 2000.555,
        federalOffset: 0,
        flatRateBps: 912.34,
        fixedDeductions: 0
      }
    });
    expect(normalized.taxModel?.federalRateBps).toBe(2000.56);
    expect(normalized.taxModel?.flatRateBps).toBe(912.34);
  });

  it('normalizes tax model fields', () => {
    const normalized = normalizeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 0,
      retirementPercentBps: 0,
      taxModel: {
        federalRateBps: 20000,
        federalOffset: -12.344,
        flatRateBps: -10,
        fixedDeductions: -3
      }
    });

    expect(normalized.taxModel).toEqual({
      federalRateBps: 10000,
      federalOffset: -12.34,
      flatRateBps: 0,
      fixedDeductions: 0
    });
  });

  it('keeps a positive FICA rate and stores a zero one as absent', () => {
    const base = { version: 3 as const, gross: 100, taxPercentBps: 0, retirementPercentBps: 0 };
    const model = { federalRateBps: 2000, federalOffset: 0, flatRateBps: 200, fixedDeductions: 0 };

    expect(normalizeCompensation({ ...base, taxModel: { ...model, ficaRateBps: 800.004 } }).taxModel?.ficaRateBps).toBe(800);
    expect(normalizeCompensation({ ...base, taxModel: { ...model, ficaRateBps: 0 } }).taxModel).not.toHaveProperty('ficaRateBps');
    expect(normalizeCompensation({ ...base, taxModel: { ...model, ficaRateBps: -5 } }).taxModel).not.toHaveProperty('ficaRateBps');
    expect(normalizeCompensation({ ...base, taxModel: model }).taxModel).not.toHaveProperty('ficaRateBps');
  });
});

describe('compensation math (pre-tax benefits, flat mode)', () => {
  it('subtracts benefits before the tax percent applies', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000,
      benefits: 100
    });

    // Retirement 100 on full gross; taxable 800; tax 200; take-home 600.
    expect(computed.retirementAmount).toBe(100);
    expect(computed.taxableIncome).toBe(800);
    expect(computed.taxAmount).toBe(200);
    expect(computed.totalDeductions).toBe(400);
    expect(computed.takeHome).toBe(600);
  });

  it('never taxes a negative base when benefits exceed pay', () => {
    const computed = computeCompensation({
      version: 3,
      gross: 100,
      taxPercentBps: 2500,
      retirementPercentBps: 0,
      benefits: 150
    });

    expect(computed.taxableIncome).toBe(0);
    expect(computed.taxAmount).toBe(0);
    expect(computed.takeHome).toBe(-50);
    expect(computed.negativeTakeHome).toBe(true);
  });

  it('drops a zero or negative benefits amount and keeps a positive one', () => {
    const base = { version: 3 as const, gross: 1000, taxPercentBps: 2500, retirementPercentBps: 1000 };

    expect(normalizeCompensation({ ...base, benefits: 0 })).not.toHaveProperty('benefits');
    expect(normalizeCompensation({ ...base, benefits: -10 })).not.toHaveProperty('benefits');
    expect(normalizeCompensation({ ...base, benefits: 50.005 }).benefits).toBe(50.01);
  });
});

describe('gross-basis tax percent migration', () => {
  it('converts a gross-basis percent to a taxable-basis percent preserving take-home', () => {
    expect(convertGrossBasisTaxPercentBps(1000, 2500, 1000)).toBe(2778);

    const migrated = computeCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 2778,
      retirementPercentBps: 1000
    });
    expect(migrated.takeHome).toBe(649.98);
  });

  it('leaves the percent unchanged when there is no retirement', () => {
    expect(convertGrossBasisTaxPercentBps(1000, 2500, 0)).toBe(2500);
  });

  it('falls back to the input percent when taxable pay is zero', () => {
    expect(convertGrossBasisTaxPercentBps(0, 2500, 1000)).toBe(2500);
    expect(convertGrossBasisTaxPercentBps(1000, 2500, 10000)).toBe(2500);
  });

  it('clamps the converted percent to 100%', () => {
    expect(convertGrossBasisTaxPercentBps(1000, 9000, 5000)).toBe(10000);
  });
});

describe('cloning', () => {
  const source: CompensationData = {
    version: 3,
    gross: 1000,
    taxPercentBps: 2611,
    retirementPercentBps: 1000,
    reimbursement: 20,
    taxModel: {
      federalRateBps: 2000,
      federalOffset: 50,
      flatRateBps: 1000,
      fixedDeductions: 5
    }
  };

  it('deep-copies reimbursement and tax model', () => {
    const cloned = cloneCompensation(source);
    expect(cloned).toEqual(source);
    expect(cloned.taxModel).not.toBe(source.taxModel);
  });

  it('omits reimbursement key when the source has none', () => {
    const cloned = cloneCompensation({
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000
    });
    expect(cloned).not.toHaveProperty('reimbursement');
    expect(cloned).not.toHaveProperty('taxModel');
  });

  it('keeps benefits and the FICA rate for next month', () => {
    const next = cloneCompensationForNextMonth({
      ...source,
      benefits: 50,
      taxModel: { ...source.taxModel!, ficaRateBps: 800, flatRateBps: 200 }
    });

    expect(next.benefits).toBe(50);
    expect(next.taxModel).toEqual({
      federalRateBps: 2000,
      federalOffset: 50,
      ficaRateBps: 800,
      flatRateBps: 200,
      fixedDeductions: 5
    });
    expect(next).not.toHaveProperty('reimbursement');
  });

  it('keeps the tax model but drops the reimbursement for next month', () => {
    const next = cloneCompensationForNextMonth(source);
    expect(next).toEqual({
      version: 3,
      gross: 1000,
      taxPercentBps: 2611,
      retirementPercentBps: 1000,
      taxModel: {
        federalRateBps: 2000,
        federalOffset: 50,
        flatRateBps: 1000,
        fixedDeductions: 5
      }
    });
    expect(next).not.toHaveProperty('reimbursement');
    expect(source.reimbursement).toBe(20);
  });
});

describe('income application', () => {
  it('applies computed take-home to budget income', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 0,
      categories: []
    };

    const next = applyComputedIncome(data, {
      version: 3,
      gross: 5000,
      taxPercentBps: 2000,
      retirementPercentBps: 500
    });

    expect(next.income).toBe(3800);
    expect(next.compensation).toBeDefined();
    expect(next.compensation?.gross).toBe(5000);
    expect(next.compensation?.taxPercentBps).toBe(2000);
    expect(next.compensation?.retirementPercentBps).toBe(500);
  });

  it('stores a zero reimbursement as absent', () => {
    const data: BudgetData = {
      type: 'budget',
      month: '2026-02',
      income: 0,
      categories: []
    };

    const next = applyComputedIncome(data, {
      version: 3,
      gross: 1000,
      taxPercentBps: 2500,
      retirementPercentBps: 1000,
      reimbursement: 0
    });

    expect(next.income).toBe(675);
    expect(next.compensation).not.toHaveProperty('reimbursement');
  });
});
