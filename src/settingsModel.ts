/** Saved in `data.json`, so Obsidian Sync shares it. What belongs to one device is in `DeviceStorage`. */
export interface BudgetFlowSettings {
  defaultIncome: number;
  defaultCategories: string[];
}

export const DEFAULT_SETTINGS: BudgetFlowSettings = {
  defaultIncome: 0,
  defaultCategories: ['Savings', 'Investments', 'Fixed Expenses', 'Subscriptions', 'Discretionary']
};

export function normalizeSettings(stored: Record<string, unknown>): BudgetFlowSettings {
  const { defaultIncome, defaultCategories } = stored;
  return {
    defaultIncome: typeof defaultIncome === 'number' && defaultIncome >= 0
      ? defaultIncome
      : DEFAULT_SETTINGS.defaultIncome,
    defaultCategories: Array.isArray(defaultCategories)
      ? defaultCategories.filter((category): category is string => typeof category === 'string')
      : DEFAULT_SETTINGS.defaultCategories
  };
}

export function parseCategoryList(text: string): string[] {
  return text.split(',').map((category) => category.trim()).filter((category) => category.length > 0);
}
