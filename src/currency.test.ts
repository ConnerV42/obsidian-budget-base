import { describe, expect, it } from 'vitest';
import { formatDollars, formatDollarsAndCents } from './currency';

describe('currency', () => {
  it('rounds to whole dollars', () => {
    expect(formatDollars(1234.5)).toBe('$1,235');
    expect(formatDollars(0)).toBe('$0');
    expect(formatDollars(-500)).toBe('-$500');
  });

  it('keeps the cents', () => {
    expect(formatDollarsAndCents(1234.5)).toBe('$1,234.50');
    expect(formatDollarsAndCents(0)).toBe('$0.00');
  });
});
