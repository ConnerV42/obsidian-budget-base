import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, parseCategoryList } from './settingsModel';

describe('settings', () => {
  it('keeps known settings only and repairs bad values', () => {
    expect(normalizeSettings({ defaultIncome: 1000, defaultCategories: ['Savings', 3], mobileUiScale: 0.5, old: true }))
      .toEqual({ defaultIncome: 1000, defaultCategories: ['Savings'] });
    expect(normalizeSettings({ defaultIncome: 'x' })).toEqual(DEFAULT_SETTINGS);
  });

  it('reads the category list', () => {
    expect(parseCategoryList(' Savings, , Bills ,')).toEqual(['Savings', 'Bills']);
  });
});
