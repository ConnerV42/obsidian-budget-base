import { describe, expect, it } from 'vitest';
import { getFaintColorClass } from './tagUtils';

describe('getFaintColorClass', () => {
  it('marks only colors close to a black or a white background', () => {
    expect(getFaintColorClass('#000000')).toBe('budget-color-near-black');
    expect(getFaintColorClass('#1E1E1E')).toBe('budget-color-near-black');
    expect(getFaintColorClass('#ffffff')).toBe('budget-color-near-white');
    expect(getFaintColorClass('#dc2626')).toBe('');
    expect(getFaintColorClass('#0000ff')).toBe('');
    expect(getFaintColorClass('not a color')).toBe('');
  });
});
