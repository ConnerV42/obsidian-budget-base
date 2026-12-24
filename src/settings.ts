import { PluginSettingTab } from 'obsidian';
import type { App, SettingDefinitionItem } from 'obsidian';
import type BudgetFlowPlugin from './main';
import { DEFAULT_SETTINGS, normalizeSettings, parseCategoryList } from './settingsModel';
import { DEFAULT_MOBILE_UI_SCALE, MAX_MOBILE_UI_SCALE, MIN_MOBILE_UI_SCALE } from './mobileUiScale';

export class BudgetFlowSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly budgetPlugin: BudgetFlowPlugin) {
    super(app, budgetPlugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: 'Dashboard size',
        desc: 'Size of text and rows on a phone or tablet. A pinch in the dashboard changes it too. Each device keeps its own size.',
        aliases: ['zoom', 'scale', 'mobile'],
        control: {
          type: 'slider',
          key: 'mobileUiScale',
          min: MIN_MOBILE_UI_SCALE,
          max: MAX_MOBILE_UI_SCALE,
          step: 0.05,
          defaultValue: DEFAULT_MOBILE_UI_SCALE,
          displayFormat: (value) => `${Math.round(value * 100)}%`
        }
      },
      {
        type: 'group',
        heading: 'New budgets',
        items: [
          {
            name: 'Gross pay',
            desc: 'A new budget starts with this amount.',
            control: { type: 'number', key: 'defaultIncome', min: 0, defaultValue: DEFAULT_SETTINGS.defaultIncome }
          },
          {
            name: 'Categories',
            desc: 'A new budget gets one item for each category. Put a comma between them.',
            control: {
              type: 'textarea',
              key: 'defaultCategories',
              defaultValue: DEFAULT_SETTINGS.defaultCategories.join(', ')
            }
          }
        ]
      }
    ];
  }

  getControlValue(key: string): unknown {
    const { settings, mobileUiScale } = this.budgetPlugin;
    if (key === 'mobileUiScale') return mobileUiScale;
    if (key === 'defaultCategories') return settings.defaultCategories.join(', ');
    return settings.defaultIncome;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'mobileUiScale') {
      this.budgetPlugin.setMobileUiScale(Number(value));
      return;
    }
    const { settings } = this.budgetPlugin;
    this.budgetPlugin.settings = normalizeSettings({
      ...settings,
      [key]: key === 'defaultCategories' ? parseCategoryList(String(value)) : value
    });
    await this.budgetPlugin.saveSettings();
  }
}
