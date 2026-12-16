// @vitest-environment jsdom
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/preact';
import { applyComputedIncome, computeCompensation } from '../compensation';
import type { BudgetData, CompensationData } from '../parser';
import { BudgetHeader } from './BudgetHeader';

// Flat mode: gross 10000 − retirement 10% (1000) → taxable 9000 − tax 25% (2250) = 6750.
const FLAT_COMPENSATION: CompensationData = {
  version: 3,
  gross: 10000,
  taxPercentBps: 2500,
  retirementPercentBps: 1000
};

// Model mode: taxable 9000 → federal 1800 − 500 = 1300, flat 1000, fixed 50 → tax 2350
// (effective 26.11%); take-home = 9000 − 2350 + 200 = 6850.
const MODEL_COMPENSATION: CompensationData = {
  version: 3,
  gross: 10000,
  taxPercentBps: 0,
  retirementPercentBps: 1000,
  reimbursement: 200,
  taxModel: {
    federalRateBps: 2000,
    federalOffset: 500,
    flatRateBps: 1000,
    fixedDeductions: 50
  }
};

const ALLOCATED = 6210.5;

function BudgetHeaderHarness({
  initialCompensation = FLAT_COMPENSATION,
  onCompensationSnapshot
}: {
  initialCompensation?: CompensationData;
  onCompensationSnapshot?: (compensation: CompensationData) => void;
}) {
  const [month, setMonth] = useState('2026-03');
  const [paycheckDate, setPaycheckDate] = useState<string | undefined>('2026-03-15');
  const [compensation, setCompensation] = useState<CompensationData>(initialCompensation);
  const computation = computeCompensation(compensation);

  return (
    <BudgetHeader
      month={month}
      paycheckDate={paycheckDate}
      takeHome={computation.takeHome}
      allocated={ALLOCATED}
      unallocated={computation.takeHome - ALLOCATED}
      compensation={compensation}
      compensationComputation={computation}
      isCompensationVirtual={false}
      onCompensationChange={(update) => {
        setCompensation((prev) => {
          // Mirror BudgetView: normalize through applyComputedIncome so zero
          // reimbursement is stored as absent.
          const data: BudgetData = { type: 'budget', month, income: 0, categories: [] };
          const next = applyComputedIncome(data, update(prev)).compensation!;
          onCompensationSnapshot?.(next);
          return next;
        });
      }}
      onPaycheckDateUpdate={(nextPaycheckDate) => {
        setPaycheckDate(nextPaycheckDate);
        if (nextPaycheckDate) {
          setMonth(nextPaycheckDate.slice(0, 7));
        }
      }}
    />
  );
}

describe('BudgetHeader compensation equation', () => {
  it('renders read mode by default with compact precision', () => {
    const { container } = render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');
    const line = equation.querySelector('.budget-equation-line');

    expect(screen.queryByLabelText('Gross pay')).toBeNull();
    expect(screen.queryByLabelText('Tax percent')).toBeNull();
    expect(screen.queryByLabelText('Retirement percent')).toBeNull();
    expect(screen.queryByLabelText('Reimbursement')).toBeNull();
    expect(container.querySelector('.budget-stat-income')).toBeNull();
    expect(container.querySelector('.budget-header-stats')).toBeNull();
    expect(line).toBeTruthy();

    const grossButton = within(equation).getByRole('button', { name: 'Edit gross pay' });
    const taxButton = within(equation).getByRole('button', { name: 'Edit tax percent' });
    const retirementButton = within(equation).getByRole('button', { name: 'Edit retirement percent' });
    const reimbursementButton = within(equation).getByRole('button', { name: 'Edit reimbursement' });

    expect(grossButton.textContent).toBe('$10,000');
    expect(taxButton.textContent).toBe('25%');
    expect(retirementButton.textContent).toBe('10%');
    expect(reimbursementButton.textContent).toBe('$0');
    expect(grossButton.className).toContain('budget-comp-value');
    expect(taxButton.className).toContain('budget-comp-value');
    expect(retirementButton.className).toContain('budget-comp-value');
    expect(reimbursementButton.className).toContain('budget-comp-value');
    expect(equation.textContent).toContain('$2,250');
    expect(equation.textContent).toContain('$1,000');
    expect(equation.textContent).toContain('$6,750');
    expect(equation.textContent).toContain('Allocated');
    expect(equation.textContent).toContain('$6,210.50');
    expect(equation.textContent).toContain('(92%)');
    expect(equation.textContent).toContain('Remaining');
    expect(equation.textContent).toContain('$539.50');
    expect(equation.textContent).toMatch(/\(\s*10%\s*=\s*\$1,000\s*\)/);
    expect(equation.textContent).toMatch(/\(\s*25%\s*=\s*\$2,250\s*\)/);
    expect(equation.textContent).not.toContain('$2,250.00');
    expect(equation.textContent).not.toContain('$6,750.00');
  });

  it('enters edit mode for a single field and shows high precision while editing', () => {
    render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit gross pay' }));
    const grossInput = screen.getByLabelText('Gross pay') as HTMLInputElement;
    expect(grossInput.value).toBe('10000.00');

    fireEvent.input(grossInput, { target: { value: '10000.25' } });
    expect(grossInput.value).toBe('10000.25');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit tax percent' }));
    expect(screen.queryByLabelText('Gross pay')).toBeNull();
    expect(screen.getByLabelText('Tax percent')).toBeTruthy();
  });

  it('uses full keyboard editing attrs and only commits compensation on blur', () => {
    render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');
    const grossTerm = equation.querySelector('.budget-equation-term-gross') as HTMLElement;

    expect(grossTerm.querySelector('.budget-comp-edit-slot')).toBeTruthy();
    expect(grossTerm.querySelector('.budget-comp-read-proxy')).toBeTruthy();

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit gross pay' }));
    const grossInput = screen.getByLabelText('Gross pay') as HTMLInputElement;
    expect(grossTerm.querySelector('.budget-comp-edit-slot')).toBeTruthy();
    expect(grossTerm.querySelector('.budget-comp-read-proxy')).toBeNull();
    expect(grossInput.getAttribute('inputmode')).toBeNull();
    expect(grossInput.getAttribute('enterkeyhint')).toBe('done');

    fireEvent.input(grossInput, { target: { value: '15000.00' } });
    expect(grossInput.value).toBe('15000.00');
    expect(equation.textContent).toContain('$2,250');
    expect(equation.textContent).toContain('$6,750');

    fireEvent.blur(grossInput);
    expect(screen.queryByLabelText('Gross pay')).toBeNull();
    // 15000 − 1500 retirement → 13500 taxable − 3375 tax = 10125.
    expect(equation.textContent).toContain('$15,000');
    expect(equation.textContent).toContain('$1,500');
    expect(equation.textContent).toContain('$3,375');
    expect(equation.textContent).toContain('$10,125');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit tax percent' }));
    const taxInput = screen.getByLabelText('Tax percent') as HTMLInputElement;
    expect(taxInput.getAttribute('inputmode')).toBeNull();
    expect(taxInput.getAttribute('enterkeyhint')).toBe('done');
  });

  it('reverts field changes on Escape and keeps prior read-mode value', () => {
    render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit tax percent' }));
    const taxInput = screen.getByLabelText('Tax percent') as HTMLInputElement;
    expect(taxInput.value).toBe('25.00');

    fireEvent.input(taxInput, { target: { value: '24.75' } });
    fireEvent.keyDown(taxInput, { key: 'Escape' });

    expect(screen.queryByLabelText('Tax percent')).toBeNull();
    const taxButton = within(equation).getByRole('button', { name: 'Edit tax percent' });
    expect(taxButton.textContent).toBe('25%');
  });

  it('enters edit mode from keyboard activation on read values', () => {
    render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');

    const taxValue = within(equation).getByRole('button', { name: 'Edit tax percent' });
    fireEvent.keyDown(taxValue, { key: 'Enter' });
    expect(screen.getByLabelText('Tax percent')).toBeTruthy();

    const retirementValue = within(equation).getByRole('button', { name: 'Edit retirement percent' });
    fireEvent.keyDown(retirementValue, { key: ' ' });
    expect(screen.getByLabelText('Retirement percent')).toBeTruthy();
  });

  it('edits pre-tax benefits inline, before the tax term, and stores zero as absent', () => {
    const snapshots: CompensationData[] = [];
    render(<BudgetHeaderHarness onCompensationSnapshot={(next) => snapshots.push(next)} />);
    const equation = screen.getByLabelText('Compensation equation');
    const benefitsTerm = equation.querySelector('.budget-equation-term-benefits') as HTMLElement;

    expect(benefitsTerm).toBeTruthy();
    expect(benefitsTerm.querySelector('.budget-comp-edit-slot')).toBeTruthy();
    expect(benefitsTerm.querySelector('.budget-comp-read-proxy')).toBeTruthy();
    expect(benefitsTerm.querySelector('.budget-equation-inline-label')?.textContent).toBe('Benefits');
    expect(within(equation).getByRole('button', { name: 'Edit pre-tax benefits' }).textContent).toBe('$0');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit pre-tax benefits' }));
    const benefitsInput = screen.getByLabelText('Pre-tax benefits') as HTMLInputElement;
    expect(benefitsInput.value).toBe('0.00');
    expect(benefitsInput.getAttribute('inputmode')).toBeNull();
    expect(benefitsInput.getAttribute('enterkeyhint')).toBe('done');

    fireEvent.input(benefitsInput, { target: { value: '500' } });
    fireEvent.blur(benefitsInput);

    // Taxable 10000 − 1000 − 500 = 8500; tax 25% = 2125; take-home 6375.
    expect(screen.queryByLabelText('Pre-tax benefits')).toBeNull();
    expect(within(equation).getByRole('button', { name: 'Edit pre-tax benefits' }).textContent).toBe('$500');
    expect(equation.textContent).toContain('$2,125');
    expect(equation.textContent).toContain('$6,375');
    expect(snapshots[snapshots.length - 1]?.benefits).toBe(500);

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit pre-tax benefits' }));
    const benefitsInputAgain = screen.getByLabelText('Pre-tax benefits') as HTMLInputElement;
    expect(benefitsInputAgain.value).toBe('500.00');
    fireEvent.input(benefitsInputAgain, { target: { value: '0' } });
    fireEvent.blur(benefitsInputAgain);

    expect(equation.textContent).toContain('$6,750');
    expect(snapshots[snapshots.length - 1]).not.toHaveProperty('benefits');

    const order = Array.from(equation.querySelectorAll('.budget-equation-term')).map((term) => term.className);
    const indexOf = (name: string) => order.findIndex((className) => className.includes(`budget-equation-term-${name}`));
    expect(indexOf('retirement')).toBeLessThan(indexOf('benefits'));
    expect(indexOf('benefits')).toBeLessThan(indexOf('tax'));
  });

  it('edits reimbursement inline and stores zero as absent', () => {
    const snapshots: CompensationData[] = [];
    render(<BudgetHeaderHarness onCompensationSnapshot={(next) => snapshots.push(next)} />);
    const equation = screen.getByLabelText('Compensation equation');
    const reimbursementTerm = equation.querySelector('.budget-equation-term-reimbursement') as HTMLElement;

    expect(reimbursementTerm).toBeTruthy();
    expect(reimbursementTerm.querySelector('.budget-comp-edit-slot')).toBeTruthy();
    expect(reimbursementTerm.querySelector('.budget-comp-read-proxy')).toBeTruthy();
    expect(reimbursementTerm.querySelector('.budget-equation-inline-label')?.textContent).toBe('Reimb');

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit reimbursement' }));
    const reimbursementInput = screen.getByLabelText('Reimbursement') as HTMLInputElement;
    expect(reimbursementInput.value).toBe('0.00');
    expect(reimbursementInput.getAttribute('inputmode')).toBeNull();
    expect(reimbursementInput.getAttribute('enterkeyhint')).toBe('done');

    fireEvent.input(reimbursementInput, { target: { value: '200' } });
    expect(equation.textContent).toContain('$6,750');
    fireEvent.blur(reimbursementInput);

    expect(screen.queryByLabelText('Reimbursement')).toBeNull();
    expect(within(equation).getByRole('button', { name: 'Edit reimbursement' }).textContent).toBe('$200');
    expect(equation.textContent).toContain('$6,950');
    expect(snapshots[snapshots.length - 1]?.reimbursement).toBe(200);

    fireEvent.click(within(equation).getByRole('button', { name: 'Edit reimbursement' }));
    const reimbursementInputAgain = screen.getByLabelText('Reimbursement') as HTMLInputElement;
    expect(reimbursementInputAgain.value).toBe('200.00');
    fireEvent.input(reimbursementInputAgain, { target: { value: '0' } });
    fireEvent.blur(reimbursementInputAgain);

    expect(within(equation).getByRole('button', { name: 'Edit reimbursement' }).textContent).toBe('$0');
    expect(equation.textContent).toContain('$6,750');
    expect(snapshots[snapshots.length - 1]).not.toHaveProperty('reimbursement');

    // Blurring without a change does not emit an update.
    const snapshotCount = snapshots.length;
    fireEvent.click(within(equation).getByRole('button', { name: 'Edit reimbursement' }));
    fireEvent.blur(screen.getByLabelText('Reimbursement'));
    expect(snapshots.length).toBe(snapshotCount);
  });

  it('renders derived tax percent as non-clickable when a tax model is present', () => {
    render(<BudgetHeaderHarness initialCompensation={MODEL_COMPENSATION} />);
    const equation = screen.getByLabelText('Compensation equation');
    const taxTerm = equation.querySelector('.budget-equation-term-tax') as HTMLElement;

    expect(within(equation).queryByRole('button', { name: 'Edit tax percent' })).toBeNull();
    const derived = within(taxTerm).getByLabelText('Tax percent (derived)');
    expect(derived.tagName).toBe('SPAN');
    expect(derived.getAttribute('role')).toBeNull();
    expect(derived.getAttribute('tabindex')).toBeNull();
    expect(derived.className).toContain('budget-comp-value');
    expect(derived.className).toContain('budget-equation-inline-value');
    expect(derived.className).toContain('budget-comp-value-derived');
    expect(derived.className).not.toContain('budget-comp-value-clickable');
    expect(derived.getAttribute('title')).toBe("Derived from the payroll tax model in this note's frontmatter");
    expect(derived.textContent).toBe('26%');
    expect(taxTerm.querySelector('.budget-comp-edit-slot')).toBeTruthy();

    fireEvent.click(derived);
    fireEvent.keyDown(derived, { key: 'Enter' });
    expect(screen.queryByLabelText('Tax percent')).toBeNull();

    expect(equation.textContent).toMatch(/\(\s*26%\s*=\s*\$2,350\s*\)/);
    expect(within(equation).getByRole('button', { name: 'Edit reimbursement' }).textContent).toBe('$200');
    expect(equation.textContent).toContain('$6,850');

    // Gross and retirement stay editable in model mode.
    expect(within(equation).getByRole('button', { name: 'Edit gross pay' })).toBeTruthy();
    expect(within(equation).getByRole('button', { name: 'Edit retirement percent' })).toBeTruthy();
  });

  it('groups compensation equation into one inline expression with separators', () => {
    render(<BudgetHeaderHarness />);
    const equation = screen.getByLabelText('Compensation equation');
    const line = equation.querySelector('.budget-equation-line');
    const grossTerm = equation.querySelector('.budget-equation-term-gross');
    const taxTerm = equation.querySelector('.budget-equation-term-tax');
    const retirementTerm = equation.querySelector('.budget-equation-term-retirement');
    const reimbursementTerm = equation.querySelector('.budget-equation-term-reimbursement');
    const takeHomeTerm = equation.querySelector('.budget-equation-term-takehome');
    const allocatedTerm = equation.querySelector('.budget-equation-term-allocated');
    const remainingTerm = equation.querySelector('.budget-equation-term-remaining');
    const operators = equation.querySelectorAll('.budget-equation-op');
    const separators = equation.querySelectorAll('.budget-equation-separator');

    expect(line).toBeTruthy();
    expect(grossTerm).toBeTruthy();
    expect(taxTerm).toBeTruthy();
    expect(retirementTerm).toBeTruthy();
    expect(reimbursementTerm).toBeTruthy();
    expect(takeHomeTerm).toBeTruthy();
    expect(allocatedTerm).toBeTruthy();
    expect(remainingTerm).toBeTruthy();
    expect(operators.length).toBe(5);
    expect(separators.length).toBe(2);
    expect(Array.from(operators).map((op) => op.textContent?.trim())).toEqual(['-', '-', '-', '+', '=']);

    const termOrder = Array.from((line as HTMLElement).querySelectorAll('.budget-equation-term'))
      .map((term) => term.className.split(/\s+/).find((name) => name.startsWith('budget-equation-term-')));
    expect(termOrder).toEqual([
      'budget-equation-term-gross',
      'budget-equation-term-retirement',
      'budget-equation-term-benefits',
      'budget-equation-term-tax',
      'budget-equation-term-reimbursement',
      'budget-equation-term-takehome',
      'budget-equation-term-allocated',
      'budget-equation-term-remaining'
    ]);

    expect((grossTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Gross');
    expect((taxTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Tax');
    expect((retirementTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Retirement');
    expect((reimbursementTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Reimb');
    expect((takeHomeTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Take-home');
    expect((allocatedTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Allocated');
    expect((remainingTerm as HTMLElement).querySelector('.budget-equation-inline-label')?.textContent).toBe('Remaining');

    expect((grossTerm as HTMLElement).querySelector('.budget-equation-inline-value')).toBeTruthy();
    expect((taxTerm as HTMLElement).querySelector('.budget-equation-inline-group')).toBeTruthy();
    expect((retirementTerm as HTMLElement).querySelector('.budget-equation-inline-group')).toBeTruthy();
    expect((reimbursementTerm as HTMLElement).querySelector('.budget-equation-inline-group')).toBeTruthy();
    expect((takeHomeTerm as HTMLElement).querySelector('.budget-equation-inline-value')).toBeTruthy();
    expect((allocatedTerm as HTMLElement).querySelector('.budget-equation-inline-value')).toBeTruthy();
    expect((remainingTerm as HTMLElement).querySelector('.budget-equation-inline-value')).toBeTruthy();
    expect((line as HTMLElement).querySelectorAll('.budget-comp-edit-slot').length).toBeGreaterThanOrEqual(4);

    expect(within(grossTerm as HTMLElement).getByRole('button', { name: 'Edit gross pay' })).toBeTruthy();
    expect(within(taxTerm as HTMLElement).getByRole('button', { name: 'Edit tax percent' })).toBeTruthy();
    expect(within(retirementTerm as HTMLElement).getByRole('button', { name: 'Edit retirement percent' })).toBeTruthy();
    expect(within(reimbursementTerm as HTMLElement).getByRole('button', { name: 'Edit reimbursement' })).toBeTruthy();
    expect(within(takeHomeTerm as HTMLElement).getByText(/\$6,750/)).toBeTruthy();
  });

  it('shows the negative take-home warning', () => {
    render(
      <BudgetHeaderHarness
        initialCompensation={{
          version: 3,
          gross: 1000,
          taxPercentBps: 0,
          retirementPercentBps: 0,
          taxModel: {
            federalRateBps: 0,
            federalOffset: 0,
            flatRateBps: 0,
            fixedDeductions: 1500
          }
        }}
      />
    );

    expect(screen.getByRole('alert').textContent).toBe(
      'Take-home is negative. Reduce tax/retirement percentages or increase gross.'
    );
  });

  it('renders date-first budget title and updates it from date input', () => {
    render(<BudgetHeaderHarness />);
    const editBudgetDate = screen.getByRole('button', { name: 'Edit budget date' });
    expect(editBudgetDate.textContent).toContain('March 15th, 2026 Budget');

    fireEvent.click(editBudgetDate);
    const dateInput = screen.getByLabelText('Budget date') as HTMLInputElement;
    expect(dateInput.value).toBe('2026-03-15');

    fireEvent.input(dateInput, { target: { value: '2026-03-22' } });
    fireEvent.blur(dateInput);

    expect(screen.getByRole('button', { name: 'Edit budget date' }).textContent).toContain('March 22nd, 2026 Budget');
  });

  it('clears paycheck date when input is emptied', () => {
    render(<BudgetHeaderHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit budget date' }));

    const dateInput = screen.getByLabelText('Budget date') as HTMLInputElement;
    fireEvent.input(dateInput, { target: { value: '' } });
    fireEvent.blur(dateInput);

    expect(screen.getByRole('button', { name: 'Edit budget date' }).textContent).toBe('March 2026 Budget');
  });
});

describe('BudgetHeader compact date row', () => {
  const renderCompact = (allocated: number) => {
    const computation = computeCompensation(FLAT_COMPENSATION);
    return render(
      <BudgetHeader
        month="2026-03"
        takeHome={computation.takeHome}
        allocated={allocated}
        unallocated={computation.takeHome - allocated}
        compensation={FLAT_COMPENSATION}
        compensationComputation={computation}
        isCompensationVirtual={false}
        onCompensationChange={() => {}}
        onPaycheckDateUpdate={() => {}}
        compact
        action={<button type="button">Show chart</button>}
      />
    ).container;
  };
  const leftText = (container: Element) => container.querySelector('.budget-header-left')?.textContent;

  it('shows what is left and the action beside the date, and keeps the full equation', () => {
    const container = renderCompact(6000);
    const row = container.querySelector('.budget-header-top')!;

    expect(leftText(row)).toBe('$750 left');
    expect(within(row as HTMLElement).getByRole('button', { name: 'Show chart' })).toBeTruthy();
    expect(container.querySelector('.budget-equation-term-allocated')?.textContent).toContain('$6,000.00');
    expect(container.querySelector('.budget-equation-term-remaining')?.textContent).toContain('$750.00');
  });

  it('says over when more is allocated than earned, in whole dollars', () => {
    const over = renderCompact(7000);
    expect(leftText(over)).toBe('$250 over');
    expect(over.querySelector('.budget-header-left.negative')).not.toBeNull();

    const cents = renderCompact(6750.4);
    expect(leftText(cents)).toBe('$0 left');
    expect(cents.querySelector('.budget-header-left.negative')).toBeNull();
  });

  it('leaves the date row alone when it is not compact', () => {
    const { container } = render(<BudgetHeaderHarness />);
    expect(container.querySelector('.budget-header-left')).toBeNull();
    expect(container.querySelector('.budget-equation-term-remaining')).not.toBeNull();
  });
});
