import { App, PluginSettingTab, Setting } from 'obsidian';
import type BudgetFlowPlugin from './main';
import {
  DEFAULT_MOBILE_UI_SCALE,
  MAX_MOBILE_UI_SCALE,
  MIN_MOBILE_UI_SCALE,
  normalizeMobileUiScale
} from './mobileUiScale';

export interface BudgetFlowSettings {
  defaultIncome: number;
  defaultCategories: string[];
  mobileUiScale: number;
}

export const DEFAULT_SETTINGS: BudgetFlowSettings = {
  defaultIncome: 0,
  defaultCategories: ['Savings', 'Investments', 'Fixed Expenses', 'Subscriptions', 'Discretionary'],
  mobileUiScale: DEFAULT_MOBILE_UI_SCALE,
};

export class BudgetFlowSettingTab extends PluginSettingTab {
  plugin: BudgetFlowPlugin;

  constructor(app: App, plugin: BudgetFlowPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Budget Flow Settings' });

    // Display Section
    containerEl.createEl('h3', { text: 'Display' });

    new Setting(containerEl)
      .setName('Default gross')
      .setDesc('Pre-fill this gross amount when creating new budgets')
      .addText((text) =>
        text
          .setPlaceholder('0')
          .setValue(String(this.plugin.settings.defaultIncome))
          .onChange(async (value) => {
            const num = parseInt(value) || 0;
            this.plugin.settings.defaultIncome = num;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Mobile UI scale')
      .setDesc('Pinch zoom baseline on mobile devices (50% to 135%)')
      .addSlider((slider) =>
        slider
          .setLimits(MIN_MOBILE_UI_SCALE, MAX_MOBILE_UI_SCALE, 0.01)
          .setDynamicTooltip()
          .setValue(normalizeMobileUiScale(this.plugin.settings.mobileUiScale))
          .onChange(async (value) => {
            this.plugin.settings.mobileUiScale = normalizeMobileUiScale(value);
            await this.plugin.saveSettings();
          })
      );

    // Categories Section
    containerEl.createEl('h3', { text: 'Default Categories' });

    new Setting(containerEl)
      .setName('Default categories')
      .setDesc('Categories to include in new budgets (comma-separated)')
      .addTextArea((text) =>
        text
          .setPlaceholder('Savings, Investments, Fixed Expenses...')
          .setValue(this.plugin.settings.defaultCategories.join(', '))
          .onChange(async (value) => {
            this.plugin.settings.defaultCategories = value
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            await this.plugin.saveSettings();
          })
      );
  }
}
