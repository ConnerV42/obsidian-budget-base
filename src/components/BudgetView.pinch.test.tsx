// @vitest-environment jsdom
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/preact';
import type { BudgetData } from '../parser';
import { BudgetView } from './BudgetView';

const DATA: BudgetData = {
  type: 'budget',
  month: '2026-03',
  income: 0,
  compensation: { version: 3, gross: 1000, taxPercentBps: 0, retirementPercentBps: 0 },
  categories: [{ name: 'Items', items: [{ tag: 'Bill', name: 'Rent', amount: 500 }] }]
};

const START_DISTANCE = 100;
const touches = (distance: number) => ({
  touches: [{ clientX: 0, clientY: 0 }, { clientX: distance, clientY: 0 }]
});

describe('BudgetView pinch', () => {
  const saveScale = vi.fn();

  const renderPinch = (startScale: number) => {
    function Harness() {
      const [scale, setScale] = useState(startScale);
      return (
        <BudgetView
          data={DATA}
          onUpdate={() => {}}
          mobileUiScale={scale}
          onMobileUiScaleChange={(next) => { saveScale(next); setScale(next); }}
        />
      );
    }
    const view = render(<Harness />).container.querySelector('.budget-flow') as HTMLElement;
    return {
      start: () => fireEvent.touchStart(view, touches(START_DISTANCE)),
      moveTo: (distance: number) => fireEvent.touchMove(view, touches(distance)),
      end: () => fireEvent.touchEnd(view, { touches: [] }),
      shownScale: () => Number(view.style.getPropertyValue('--budget-mobile-scale'))
    };
  };

  beforeEach(() => {
    saveScale.mockClear();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('lays the page out again only after a step that can be seen', () => {
    const pinch = renderPinch(1);
    pinch.start();
    pinch.moveTo(101);
    expect(pinch.shownScale()).toBe(1);
    pinch.moveTo(103);
    expect(pinch.shownScale()).toBe(1.03);
    pinch.moveTo(104);
    expect(pinch.shownScale()).toBe(1.03);
  });

  it('ends on the exact scale and saves it once', () => {
    const pinch = renderPinch(1);
    pinch.start();
    pinch.moveTo(103);
    pinch.moveTo(104);
    pinch.end();
    expect(pinch.shownScale()).toBe(1.04);
    expect(saveScale.mock.calls).toEqual([[1.04]]);
  });

  it('reaches the smallest scale from just above it', () => {
    const pinch = renderPinch(0.51);
    pinch.start();
    pinch.moveTo(50);
    pinch.end();
    expect(pinch.shownScale()).toBe(0.5);
    expect(saveScale.mock.calls).toEqual([[0.5]]);
  });

  it('starts the next pinch from where the last one ended', () => {
    const pinch = renderPinch(1);
    pinch.start();
    pinch.moveTo(120);
    pinch.end();
    pinch.start();
    pinch.moveTo(50);
    pinch.end();
    expect(pinch.shownScale()).toBe(0.6);
  });
});
