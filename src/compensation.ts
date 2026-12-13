import type { BudgetData, CompensationData, PayrollTaxModel } from './parser';

export const COMPENSATION_VERSION = 3;

const MIN_PERCENT_BPS = 0;
const MAX_PERCENT_BPS = 10000;

function toFiniteNumber(value: unknown): number {
  const parsed = typeof value === 'number'
    ? value
    : Number(String(value ?? '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNonNegativeNumber(value: unknown): number {
  return Math.max(0, toFiniteNumber(value));
}

function roundToCents(value: number): number {
  return Math.round(value * 100) / 100;
}

function toCents(value: number): number {
  return Math.round(roundToCents(value) * 100);
}

function fromCents(value: number): number {
  return roundToCents(value / 100);
}

export function clampPercentBps(value: unknown): number {
  const parsed = Math.round(toFiniteNumber(value));
  return Math.max(MIN_PERCENT_BPS, Math.min(MAX_PERCENT_BPS, parsed));
}

/**
 * Payroll model rates keep two decimal places of basis points (e.g. 912.34 bps
 * = 9.1234%) because flat payroll programs rarely land on whole basis points and
 * the rounding error compounds against a full month's gross.
 */
export function clampModelRateBps(value: unknown): number {
  const parsed = Math.round(toFiniteNumber(value) * 100) / 100;
  return Math.max(MIN_PERCENT_BPS, Math.min(MAX_PERCENT_BPS, parsed)) || 0;
}

export function normalizeTaxModel(taxModel: PayrollTaxModel): PayrollTaxModel {
  const normalized: PayrollTaxModel = {
    federalRateBps: clampModelRateBps(taxModel.federalRateBps),
    federalOffset: roundToCents(toFiniteNumber(taxModel.federalOffset)) || 0,
    flatRateBps: clampModelRateBps(taxModel.flatRateBps),
    fixedDeductions: roundToCents(toNonNegativeNumber(taxModel.fixedDeductions))
  };

  const ficaRateBps = clampModelRateBps(taxModel.ficaRateBps ?? 0);
  if (ficaRateBps > 0) {
    normalized.ficaRateBps = ficaRateBps;
  }

  return normalized;
}

export function normalizeCompensation(compensation: CompensationData): CompensationData {
  const normalized: CompensationData = {
    version: COMPENSATION_VERSION,
    gross: roundToCents(toNonNegativeNumber(compensation.gross)),
    taxPercentBps: clampPercentBps(compensation.taxPercentBps),
    retirementPercentBps: clampPercentBps(compensation.retirementPercentBps)
  };

  const benefits = roundToCents(toNonNegativeNumber(compensation.benefits ?? 0));
  if (benefits > 0) {
    normalized.benefits = benefits;
  }

  const reimbursement = roundToCents(toNonNegativeNumber(compensation.reimbursement ?? 0));
  if (reimbursement > 0) {
    normalized.reimbursement = reimbursement;
  }

  if (compensation.taxModel) {
    normalized.taxModel = normalizeTaxModel(compensation.taxModel);
  }

  return normalized;
}

export interface CompensationTaxBreakdown {
  federalAmount: number;
  ficaAmount: number;
  flatAmount: number;
  fixedAmount: number;
}

export interface CompensationComputation {
  gross: number;
  retirementPercentBps: number;
  retirementAmount: number;
  benefits: number;
  taxableIncome: number;
  taxPercentBps: number;
  taxAmount: number;
  reimbursement: number;
  totalDeductions: number;
  takeHome: number;
  negativeTakeHome: boolean;
  isTaxDerived: boolean;
  taxBreakdown?: CompensationTaxBreakdown;
}

export function computeCompensation(compensation: CompensationData): CompensationComputation {
  const normalized = normalizeCompensation(compensation);
  const grossCents = toCents(normalized.gross);
  const retirementCents = Math.round((grossCents * normalized.retirementPercentBps) / 10000);
  // Benefits are pre-tax: they leave the income-tax base and the FICA base, but
  // not the retirement base or the flat-rate base (both use full gross).
  const benefitsCents = toCents(normalized.benefits ?? 0);
  const preTaxNetCents = grossCents - retirementCents - benefitsCents;
  const taxableCents = Math.max(0, preTaxNetCents);
  const ficaWageCents = Math.max(0, grossCents - benefitsCents);

  let taxCents: number;
  let effectiveTaxBps: number;
  let taxBreakdown: CompensationTaxBreakdown | undefined;

  if (normalized.taxModel) {
    const model = normalized.taxModel;
    const federalCents = Math.max(
      0,
      Math.round((taxableCents * model.federalRateBps) / 10000) - toCents(model.federalOffset)
    );
    const ficaCents = Math.round((ficaWageCents * (model.ficaRateBps ?? 0)) / 10000);
    const flatCents = Math.round((grossCents * model.flatRateBps) / 10000);
    const fixedCents = toCents(model.fixedDeductions);
    taxCents = federalCents + ficaCents + flatCents + fixedCents;
    effectiveTaxBps = taxableCents > 0
      ? clampPercentBps(Math.round((taxCents * 10000) / taxableCents))
      : 0;
    taxBreakdown = {
      federalAmount: fromCents(federalCents),
      ficaAmount: fromCents(ficaCents),
      flatAmount: fromCents(flatCents),
      fixedAmount: fromCents(fixedCents)
    };
  } else {
    taxCents = Math.round((taxableCents * normalized.taxPercentBps) / 10000);
    effectiveTaxBps = normalized.taxPercentBps;
  }

  const reimbursementCents = toCents(normalized.reimbursement ?? 0);
  const takeHomeCents = preTaxNetCents - taxCents + reimbursementCents;
  const totalDeductionCents = retirementCents + benefitsCents + taxCents;

  const computation: CompensationComputation = {
    gross: fromCents(grossCents),
    retirementPercentBps: normalized.retirementPercentBps,
    retirementAmount: fromCents(retirementCents),
    benefits: fromCents(benefitsCents),
    taxableIncome: fromCents(taxableCents),
    taxPercentBps: effectiveTaxBps,
    taxAmount: fromCents(taxCents),
    reimbursement: fromCents(reimbursementCents),
    totalDeductions: fromCents(totalDeductionCents),
    takeHome: fromCents(takeHomeCents),
    negativeTakeHome: takeHomeCents < 0,
    isTaxDerived: Boolean(normalized.taxModel)
  };

  if (taxBreakdown) {
    computation.taxBreakdown = taxBreakdown;
  }

  return computation;
}

/**
 * Convert a gross-basis tax percent (versions 1 and 2 applied the tax percent to
 * full gross) into a taxable-basis percent (version 3 applies it to gross minus
 * retirement) so the resulting take-home is preserved.
 *
 * Because basis points are integers the migrated percent can shift take-home by
 * a fraction of a dollar; the rounding is well under $1 for realistic inputs.
 */
export function convertGrossBasisTaxPercentBps(
  gross: number,
  taxPercentBps: number,
  retirementPercentBps: number
): number {
  const grossCents = toCents(toNonNegativeNumber(gross));
  const grossTaxBps = clampPercentBps(taxPercentBps);
  const retirementBps = clampPercentBps(retirementPercentBps);
  const retirementCents = Math.round((grossCents * retirementBps) / 10000);
  const taxableCents = grossCents - retirementCents;

  if (taxableCents <= 0) {
    return grossTaxBps;
  }

  return clampPercentBps(Math.round((grossCents * grossTaxBps) / taxableCents));
}

export function createStarterCompensationZero(): CompensationData {
  return {
    version: COMPENSATION_VERSION,
    gross: 0,
    taxPercentBps: 0,
    retirementPercentBps: 0
  };
}

export function cloneTaxModel(taxModel: PayrollTaxModel): PayrollTaxModel {
  const cloned: PayrollTaxModel = {
    federalRateBps: taxModel.federalRateBps,
    federalOffset: taxModel.federalOffset,
    flatRateBps: taxModel.flatRateBps,
    fixedDeductions: taxModel.fixedDeductions
  };

  if (taxModel.ficaRateBps !== undefined) {
    cloned.ficaRateBps = taxModel.ficaRateBps;
  }

  return cloned;
}

export function cloneCompensation(compensation: CompensationData): CompensationData {
  const cloned: CompensationData = {
    version: compensation.version,
    gross: compensation.gross,
    taxPercentBps: compensation.taxPercentBps,
    retirementPercentBps: compensation.retirementPercentBps
  };

  if (compensation.benefits !== undefined) {
    cloned.benefits = compensation.benefits;
  }

  if (compensation.reimbursement !== undefined) {
    cloned.reimbursement = compensation.reimbursement;
  }

  if (compensation.taxModel) {
    cloned.taxModel = cloneTaxModel(compensation.taxModel);
  }

  return cloned;
}

/**
 * Clone compensation for a new month: gross, percents, the recurring benefit
 * deduction and the payroll tax model are sticky; the one-off reimbursement is
 * reset.
 */
export function cloneCompensationForNextMonth(compensation: CompensationData): CompensationData {
  const cloned = cloneCompensation(compensation);
  delete cloned.reimbursement;
  return cloned;
}

export function applyComputedIncome(data: BudgetData, compensation: CompensationData): BudgetData {
  const normalized = normalizeCompensation(compensation);
  const computed = computeCompensation(normalized);
  return {
    ...data,
    compensation: normalized,
    income: computed.takeHome
  };
}
