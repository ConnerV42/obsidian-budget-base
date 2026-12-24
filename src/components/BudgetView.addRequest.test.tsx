// @vitest-environment jsdom
import { h } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { BudgetData } from '../parser';
import { BudgetView } from './BudgetView';

const DATA: BudgetData = {
  type: 'budget',
  month: '2026-03',
  income: 0,
  compensation: { version: 3, gross: 1000, taxPercentBps: 0, retirementPercentBps: 0 },
  categories: [{ name: 'Items', items: [{ tag: 'Bill', name: 'Rent', amount: 500 }] }]
};

const view = (addItemRequest: number, data = DATA) => (
  <BudgetView
    data={data}
    onUpdate={() => {}}
    mobileUiScale={1}
    onMobileUiScaleChange={() => {}}
    addItemRequest={addItemRequest}
  />
);
const isCardOpen = () => screen.queryByRole('group', { name: 'New item' }) !== null;

describe('BudgetView, add card asked for by a command or a link', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('opens the card once for each request', () => {
    const { rerender } = render(view(0));
    expect(isCardOpen()).toBe(false);
    rerender(view(1));
    expect(isCardOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    rerender(view(1));
    expect(isCardOpen()).toBe(false);
    rerender(view(2));
    expect(isCardOpen()).toBe(true);
  });

  it('opens it on the first render, for a link', () => {
    render(view(1));
    expect(isCardOpen()).toBe(true);
  });

  it('leaves the chart for it, and does not open it again when the list comes back', () => {
    const { rerender } = render(view(0));
    fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));
    rerender(view(1));
    expect(isCardOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    expect(isCardOpen()).toBe(false);
  });

  it('stays closed while the budget is locked', () => {
    render(view(1, { ...DATA, compensation: undefined }));
    expect(isCardOpen()).toBe(false);
  });
});
