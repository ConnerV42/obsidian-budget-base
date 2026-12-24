import { MarkdownView, Notice, Platform, Plugin, TFile, WorkspaceLeaf } from 'obsidian';
import type { ObsidianProtocolData } from 'obsidian';
import { h, render } from 'preact';
import { BudgetView } from './components/BudgetView';
import { parseBudgetMarkdown, BudgetData, BudgetItem, serializeBudgetMarkdown } from './parser';
import { cloneCompensationForNextMonth } from './compensation';
import { BudgetFlowSettingTab } from './settings';
import { BudgetFlowSettings, normalizeSettings } from './settingsModel';
import { ItemSortOption, SORT_COMMANDS, sortBudgetData } from './sorting';
import { cloneBudgetItem } from './bills';
import { StateUpdate } from './writeQueue';
import { appendItem, buildItem, changeItem, CliError, CliParams, describeBudget, describeItem } from './cli';
import { DeviceStorage, isRecord } from './deviceStorage';
import {
  BudgetConflictState,
  BudgetPersistenceService,
  BudgetUpdateOptions,
  ConflictResolutionStrategy
} from './services/budgetPersistence';
import { BudgetFileService } from './services/budgetFileService';
import { BudgetLeafRouter } from './services/budgetLeafRouter';
import { normalizeMobileUiScale } from './mobileUiScale';
import {
  BUDGET_DASHBOARD_VIEW_TYPE,
  BudgetDashboardRenderContext,
  BudgetDashboardView,
  isBudgetDashboardView
} from './views/BudgetDashboardView';

type BudgetDataUpdate = StateUpdate<BudgetData>;
type CliFlagTexts = Record<string, { value: string; description: string }>;

const OPEN_DASHBOARD_TITLE = 'Open as budget dashboard';
const OPEN_ATTEMPTS = 20;
const OPEN_RETRY_MS = 25;

export default class BudgetFlowPlugin extends Plugin {
  settings: BudgetFlowSettings;
  /** Kept per device, not in `settings`. */
  mobileUiScale: number;
  private deviceStorage!: DeviceStorage;
  /** The zoom that versions before 0.1.25 saved in `data.json`. A device that updates later still needs it. */
  private syncedMobileUiScale: unknown;
  private budgetPersistence!: BudgetPersistenceService;
  private budgetFileService!: BudgetFileService;
  private leafRouter!: BudgetLeafRouter<WorkspaceLeaf>;
  /** The "back to the dashboard" button in each tab that shows the Markdown of a budget. */
  private readonly dashboardButtons = new Map<MarkdownView, HTMLElement>();
  private nextMonthEligibleFilePaths = new Set<string>();
  private sortEligibleFilePaths = new Set<string>();
  private nextMonthCreationInFlight = new Set<string>();

  async onload() {
    this.deviceStorage = new DeviceStorage(this.app);
    const storedData = await this.loadSettings();
    this.mobileUiScale = this.deviceStorage.loadMobileUiScale(this.syncedMobileUiScale);
    this.addSettingTab(new BudgetFlowSettingTab(this.app, this));

    this.budgetPersistence = new BudgetPersistenceService({
      readFile: (file) => this.app.vault.read(file),
      changeFile: (file, change) => this.app.vault.process(file, change),
      getFileByPath: (filePath) => this.app.vault.getFileByPath(filePath),
      parseBudget: (content) => parseBudgetMarkdown(content),
      serializeBudget: (data) => serializeBudgetMarkdown(data),
      onSnapshotChange: (filePath) => {
        void this.refreshDashboardViewsForFilePath(filePath);
      },
      initialPersistedConflictsByPath: this.deviceStorage.loadConflicts(storedData.conflictsByFilePath),
      onPersistedConflictsChange: (conflictsByPath) => this.deviceStorage.saveConflicts(conflictsByPath),
      onConflict: (file) => {
        new Notice(
          `Budget sync conflict detected for ${file.basename}. Local edits were preserved in memory and writes were paused to prevent overwrite.`,
          7000
        );
      },
      onWriteError: (file) => {
        new Notice(`Could not save ${file.basename}. Your last change is not in the note yet.`, 7000);
      }
    });

    this.budgetFileService = new BudgetFileService(
      this.app,
      async (file) => this.isBudgetFile(file)
    );

    this.registerView(
      BUDGET_DASHBOARD_VIEW_TYPE,
      (leaf) => new BudgetDashboardView(leaf, {
        onRender: async (context) => {
          await this.renderDashboardViewContext(context);
        },
        onClear: (container) => {
          this.clearDashboardContainer(container);
        },
        onOpenSourceNote: (file) => this.openSourceNote(leaf, file),
        canCreateNextMonth: (file) => this.canCreateNextMonthFromFile(file),
        onCreateNextMonth: (file) => {
          void this.createNextMonthBudgetFromFile(file);
        },
        canSortItems: (file) => this.canEditItems(file),
        onSortItems: (file, sortBy) => {
          void this.sortItemsForFilePath(file.path, sortBy);
        },
        getUndoState: (file) => this.budgetPersistence.getUndoState(file.path),
        onUndo: (file) => this.budgetPersistence.undo(file),
        onRedo: (file) => this.budgetPersistence.redo(file)
      })
    );

    this.registerOpening();
    this.registerFileEvents();
    this.registerCommands();
    this.registerCli();
    this.registerObsidianProtocolHandler('budgetbase', (params) => {
      this.app.workspace.onLayoutReady(() => void this.openLink(params));
    });
    this.addRibbonIcon('wallet', 'Open budget', () => {
      void this.openBudgetFile();
    });
  }

  onunload() {
    this.budgetPersistence?.dispose();
  }

  /** Called by Obsidian when Sync brought a new `data.json`. */
  async onExternalSettingsChange() {
    await this.loadSettings();
  }

  async saveSettings() {
    await this.saveData({
      settings: {
        ...this.settings,
        ...(this.syncedMobileUiScale === undefined ? {} : { mobileUiScale: this.syncedMobileUiScale })
      }
    });
  }

  setMobileUiScale(scale: number) {
    const normalized = normalizeMobileUiScale(scale);
    if (normalized === this.mobileUiScale) return;
    this.mobileUiScale = normalized;
    this.deviceStorage.saveMobileUiScale(normalized);
  }

  private async loadSettings(): Promise<Record<string, unknown>> {
    const storedData: unknown = await this.loadData();
    const data = isRecord(storedData) ? storedData : {};
    const settings = isRecord(data.settings) ? data.settings : {};
    this.settings = normalizeSettings(settings);
    this.syncedMobileUiScale = settings.mobileUiScale;
    return data;
  }

  private registerOpening() {
    const { workspace } = this.app;
    this.leafRouter = new BudgetLeafRouter<WorkspaceLeaf>({
      dashboardType: BUDGET_DASHBOARD_VIEW_TYPE,
      isBudgetPath: (path) => this.hasBudgetFrontmatter(path),
      isLayoutReady: () => workspace.layoutReady
    });
    this.register(this.leafRouter.install(WorkspaceLeaf.prototype));

    // For what the router cannot see: a note that Obsidian has not indexed yet, or a tab that was
    // open before the plugin started.
    this.registerEvent(workspace.on('file-open', (file) => {
      const view = workspace.getActiveViewOfType(MarkdownView);
      if (!file || view?.file !== file || this.leafRouter.isSourceTab(view.leaf, file.path)) return;
      void this.replaceMarkdownView(view.leaf, file);
    }));

    this.registerEvent(workspace.on('file-menu', (menu, file, _source, leaf) => {
      if (!leaf || !(file instanceof TFile) || !(leaf.view instanceof MarkdownView)) return;
      if (leaf.view.file !== file || !this.hasBudgetFrontmatter(file.path)) return;
      menu.addItem((item) => item
        .setTitle(OPEN_DASHBOARD_TITLE)
        .setIcon('wallet')
        .onClick(() => void this.showDashboard(leaf, file)));
    }));

    const syncButtons = () => this.syncDashboardButtons();
    workspace.onLayoutReady(syncButtons);
    this.registerEvent(workspace.on('layout-change', syncButtons));
    this.registerEvent(workspace.on('file-open', syncButtons));
    this.registerEvent(this.app.metadataCache.on('changed', syncButtons));
    this.register(() => {
      this.dashboardButtons.forEach((button) => button.remove());
      this.dashboardButtons.clear();
    });
  }

  private registerFileEvents() {
    this.registerEvent(this.app.vault.on('modify', (file) => {
      if (file instanceof TFile) void this.refreshDashboardViewsForFilePath(file.path);
    }));

    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.budgetPersistence.handleRename(oldPath, file.path);
      if (file instanceof TFile) void this.refreshDashboardViewsForFilePath(file.path);
    }));
  }

  private registerCommands() {
    this.addCommand({
      id: 'create-budget',
      name: 'Create new budget',
      callback: () => {
        void this.createNewBudget();
      }
    });
    this.addCommand({
      id: 'open-budget-view',
      name: 'Open budget dashboard',
      callback: () => {
        void this.openBudgetFile();
      }
    });
    this.addCommand({
      id: 'toggle-source',
      name: 'Switch between dashboard and source note',
      icon: 'file-text',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(BudgetDashboardView)
          ?? this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!view || !file) return false;
        const isDashboard = isBudgetDashboardView(view);
        if (!isDashboard && !this.hasBudgetFrontmatter(file.path)) return false;
        if (!checking) {
          void (isDashboard ? this.openSourceNote(view.leaf, file) : this.showDashboard(view.leaf, file));
        }
        return true;
      }
    });

    this.addDashboardCommand('add-item', 'Add item', 'plus', (view) => {
      void view.requestAddItem();
    }, (file) => this.canEditItems(file));
    this.addDashboardCommand('create-next-month', 'Create next month budget', 'calendar-plus', (_view, file) => {
      void this.createNextMonthBudgetFromFile(file);
    }, (file) => this.canCreateNextMonthFromFile(file));
    this.addDashboardCommand('undo', 'Undo last change', 'undo-2', (_view, file) => {
      this.budgetPersistence.undo(file);
    }, (file) => this.budgetPersistence.getUndoState(file.path).undo !== null);
    this.addDashboardCommand('redo', 'Redo last change', 'redo-2', (_view, file) => {
      this.budgetPersistence.redo(file);
    }, (file) => this.budgetPersistence.getUndoState(file.path).redo !== null);

    for (const { id, name, sortBy } of SORT_COMMANDS) {
      this.addDashboardCommand(id, name, 'arrow-down-up', (_view, file) => {
        void this.sortItemsForFilePath(file.path, sortBy);
      }, (file) => this.canEditItems(file));
    }
  }

  /** A command that shows up only while a budget dashboard is active. */
  private addDashboardCommand(
    id: string,
    name: string,
    icon: string,
    run: (view: BudgetDashboardView, file: TFile) => void,
    isAvailable: (file: TFile) => boolean
  ) {
    this.addCommand({
      id,
      name,
      icon,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(BudgetDashboardView);
        if (!view?.file || !isAvailable(view.file)) return false;
        if (!checking) run(view, view.file);
        return true;
      }
    });
  }

  /** Commands for `obsidian budgetbase:<action>`. A change goes through the same queue as an edit in the dashboard. */
  private registerCli() {
    if (!Platform.isDesktopApp) return;

    const month = { value: '<YYYY-MM>', description: 'The month of the budget. The budget with the next payday when left out' };
    const add = (
      command: string,
      description: string,
      flags: CliFlagTexts,
      run: (params: CliParams) => Promise<unknown>
    ) => {
      this.registerCliHandler(`budgetbase:${command}`, description, { ...flags, month }, async (params) => {
        try {
          return JSON.stringify(await run(params), null, 2);
        } catch (error) {
          if (!(error instanceof CliError)) console.error('BudgetBase CLI command failed:', error);
          return `Error: ${error instanceof Error ? error.message : String(error)}`;
        }
      });
    };

    add('show', 'Show a budget as JSON', {}, async (params) => {
      const { file, data } = await this.readBudgetForCli(params);
      return describeBudget(data, file.path);
    });
    add('add', 'Add an item to a budget', {
      name: { value: '<name>', description: 'Name of the new item' },
      amount: { value: '<amount>', description: 'Dollars each month' },
      tag: { value: '<tag>', description: 'Tag of the item' },
      account: { value: '<account>', description: 'Account the money comes from' }
    }, async (params) => {
      const { file, data } = await this.readBudgetForCli(params);
      const item = buildItem(data, params);
      return this.saveFromCli(file, appendItem(data, item), item);
    });
    add('set', 'Change an item, or one bill of a smoothed item', {
      item: { value: '<name>', description: 'Name of the item to change' },
      bill: { value: '<name>', description: 'Name of the bill to change, for a smoothed item' },
      name: { value: '<name>', description: 'New name' },
      amount: { value: '<amount>', description: 'New amount in dollars' },
      tag: { value: '<tag>', description: 'New tag' },
      account: { value: '<account>', description: 'New account. Leave the value empty to clear it' },
      every: { value: '<interval>', description: 'How often the bill is due, such as "6 months"' },
      due: { value: '<month>', description: 'A month in which the bill is due, such as Mar' }
    }, async (params) => {
      const { file, data } = await this.readBudgetForCli(params);
      const changed = changeItem(data, params);
      return this.saveFromCli(file, changed.data, changed.item);
    });
  }

  private async readBudgetForCli(params: CliParams): Promise<{ file: TFile; data: BudgetData }> {
    const file = params.month
      ? this.budgetFileService.findBudgetFileForMonth(params.month)
      : await this.budgetFileService.findCurrentBudgetFile();
    const data = file && await this.resolveLatestBudgetSnapshotForFile(file);
    if (!data) throw new CliError(params.month ? `No budget for ${params.month}.` : 'No budget found.');
    return { file, data };
  }

  private async saveFromCli(file: TFile, next: BudgetData, item: BudgetItem) {
    if (this.budgetPersistence.getConflictState(file.path)) {
      throw new CliError(`${file.basename} has an open conflict. Resolve it in the dashboard first.`);
    }
    await this.budgetPersistence.updateBudgetFile(file, next);
    if (!await this.budgetPersistence.waitForSave(file.path)) {
      throw new CliError(`${file.basename} could not be saved. Open it in the dashboard.`);
    }
    const { month, left } = describeBudget(next, file.path);
    return { month, item: describeItem(item), left };
  }

  /** `obsidian://budgetbase` opens the budget in use, `?month=` the one of a month, and `?add` the add card. */
  private async openLink(params: ObsidianProtocolData) {
    const file = params.month
      ? this.budgetFileService.findBudgetFileForMonth(params.month)
      : await this.budgetFileService.findCurrentBudgetFile();
    if (!file) {
      new Notice(params.month ? `No budget for ${params.month}.` : 'No budget found.', 5000);
      return;
    }

    const view = await this.openDashboardForFile(file);
    if ('add' in params) await view?.requestAddItem();
  }

  private async renderDashboardViewContext(
    context: BudgetDashboardRenderContext
  ) {
    const { container, file, isCurrent, addItemRequest } = context;

    const content = await this.app.vault.cachedRead(file);
    if (!isCurrent()) {
      return;
    }

    const budgetData = parseBudgetMarkdown(content);
    if (!budgetData || budgetData.type !== 'budget') {
      this.setNextMonthEligibility(file.path, false);
      this.setSortEligibility(file.path, false);
      const restoredConflictData = this.budgetPersistence.getLatestDataFromConflict(file.path, content);
      if (!isCurrent()) {
        return;
      }

      if (!restoredConflictData) {
        this.budgetPersistence.clearState(file.path);
        this.renderNonBudgetFallback(container, file);
        return;
      }

      this.setSortEligibility(file.path, Boolean(restoredConflictData.compensation));
      this.renderBudgetView(container, file, restoredConflictData, addItemRequest);
      return;
    }

    const latestData = this.budgetPersistence.getLatestData(file.path, budgetData, content);
    if (!isCurrent()) {
      return;
    }

    this.setNextMonthEligibility(file.path, true);
    this.setSortEligibility(file.path, Boolean(latestData.compensation));
    this.renderBudgetView(container, file, latestData, addItemRequest);
  }

  private renderBudgetView(
    container: HTMLElement,
    file: TFile,
    data: BudgetData,
    addItemRequest: number
  ) {
    const conflictState: BudgetConflictState | null = this.budgetPersistence.getConflictState(file.path);
    render(
      h(BudgetView, {
        data,
        conflictState,
        hostWindow: container.win,
        addItemRequest,
        mobileUiScale: this.mobileUiScale,
        onUpdate: (update: BudgetDataUpdate, options?: BudgetUpdateOptions) => {
          void this.budgetPersistence.updateBudgetFile(file, update, options);
        },
        undoState: this.budgetPersistence.getUndoState(file.path),
        onUndo: (stepId: number) => this.budgetPersistence.undo(file, stepId),
        onRedo: (stepId: number) => this.budgetPersistence.redo(file, stepId),
        onMobileUiScaleChange: (scale: number) => this.setMobileUiScale(scale),
        onResolveConflict: async (strategy: ConflictResolutionStrategy) => {
          await this.budgetPersistence.resolveConflict(file.path, strategy);
          await this.refreshDashboardViewsForFilePath(file.path);
        }
      }),
      container
    );
  }

  private clearDashboardContainer(container: HTMLElement) {
    render(null, container);
    container.replaceChildren();
  }

  private renderNonBudgetFallback(container: HTMLElement, file: TFile) {
    this.clearDashboardContainer(container);
    this.setNextMonthEligibility(file.path, false);
    this.setSortEligibility(file.path, false);

    const message = container.createDiv({ cls: 'budgetbase-dashboard-empty' });
    message.createDiv({
      cls: 'budgetbase-dashboard-empty-title',
      text: 'This note is no longer a budget file.'
    });
    message.createEl('p', {
      cls: 'budgetbase-dashboard-empty-detail',
      text: `Open ${file.basename} as Markdown to edit or restore frontmatter type: budget.`
    });
  }

  private async refreshDashboardViewsForFilePath(filePath: string) {
    const leaves = this.app.workspace.getLeavesOfType(BUDGET_DASHBOARD_VIEW_TYPE);

    for (const leaf of leaves) {
      const view = leaf.view;
      if (!isBudgetDashboardView(view)) {
        continue;
      }
      if (!view.file || view.file.path !== filePath) {
        continue;
      }
      await view.refreshCurrentFile();
    }
  }

  /** Goes to the tab that shows this budget already. Without one, it opens in the current tab. */
  private async openDashboardForFile(file: TFile): Promise<BudgetDashboardView | null> {
    const { workspace } = this.app;
    const openLeaf = workspace.getLeavesOfType(BUDGET_DASHBOARD_VIEW_TYPE)
      .find((leaf) => leaf.getViewState().state?.file === file.path);
    const leaf = openLeaf ?? workspace.getLeaf(false);
    if (!openLeaf) await this.showDashboard(leaf, file);
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    return isBudgetDashboardView(leaf.view) ? leaf.view : null;
  }

  private async showDashboard(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    await leaf.setViewState({
      type: BUDGET_DASHBOARD_VIEW_TYPE,
      state: { file: file.path },
      active: true
    });
  }

  private async openSourceNote(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    this.leafRouter.requestSource(leaf, file.path);
    await leaf.setViewState({
      type: 'markdown',
      state: { file: file.path },
      active: true
    });
  }

  /** A tab drops a new view while it still opens the last one, so this tries until the view is there. */
  private async replaceMarkdownView(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    if (!(await this.isBudgetFile(file))) return;
    for (let attempt = 0; attempt < OPEN_ATTEMPTS; attempt++) {
      const { view } = leaf;
      if (!(view instanceof MarkdownView) || view.file !== file || this.leafRouter.isSourceTab(leaf, file.path)) return;
      await this.showDashboard(leaf, file);
      await sleep(OPEN_RETRY_MS);
    }
  }

  private syncDashboardButtons() {
    const openViews = new Set<MarkdownView>();
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (!(view instanceof MarkdownView) || !view.file || !this.hasBudgetFrontmatter(view.file.path)) continue;
      openViews.add(view);
      if (this.dashboardButtons.has(view)) continue;
      this.dashboardButtons.set(view, view.addAction('wallet', OPEN_DASHBOARD_TITLE, () => {
        if (view.file) void this.showDashboard(view.leaf, view.file);
      }));
    }
    for (const [view, button] of this.dashboardButtons) {
      if (openViews.has(view)) continue;
      button.remove();
      this.dashboardButtons.delete(view);
    }
  }

  private async createNextMonthBudgetFromFile(sourceFile: TFile) {
    if (this.nextMonthCreationInFlight.has(sourceFile.path)) {
      return;
    }

    this.nextMonthCreationInFlight.add(sourceFile.path);
    try {
      const sourceBudget = await this.resolveLatestBudgetSnapshotForFile(sourceFile);
      if (!sourceBudget) {
        new Notice(`Cannot create next month from ${sourceFile.basename}.`, 5000);
        return;
      }

      const { targetMonth, targetPath } = this.budgetFileService.resolveNextMonthTarget(
        sourceFile,
        sourceBudget.month
      );
      const existingTarget = this.budgetFileService.findFileByPath(targetPath);
      if (existingTarget) {
        await this.openDashboardForFile(existingTarget);
        new Notice(`Opened existing next-month budget: ${existingTarget.path}`, 5000);
        return;
      }

      const nextBudget = cloneBudgetDataForMonth(sourceBudget, targetMonth);
      const serialized = serializeBudgetMarkdown(nextBudget);
      const createdFile = await this.budgetFileService.createBudgetFileAtPath(targetPath, serialized);
      await this.openDashboardForFile(createdFile);
      new Notice(`Created next-month budget: ${createdFile.path}`, 5000);
    } catch (error) {
      console.error('Failed to create next month budget:', error);
      new Notice(`Failed to create next month budget from ${sourceFile.basename}.`, 5000);
    } finally {
      this.nextMonthCreationInFlight.delete(sourceFile.path);
    }
  }

  private canCreateNextMonthFromFile(file: TFile): boolean {
    if (this.nextMonthCreationInFlight.has(file.path)) {
      return false;
    }

    return this.nextMonthEligibleFilePaths.has(file.path);
  }

  /** False while the budget has no gross pay, because the items are locked then. */
  private canEditItems(file: TFile): boolean {
    return this.sortEligibleFilePaths.has(file.path);
  }

  private setNextMonthEligibility(filePath: string, isEligible: boolean): void {
    if (isEligible) {
      this.nextMonthEligibleFilePaths.add(filePath);
      return;
    }

    this.nextMonthEligibleFilePaths.delete(filePath);
  }

  private setSortEligibility(filePath: string, isEligible: boolean): void {
    if (isEligible) {
      this.sortEligibleFilePaths.add(filePath);
      return;
    }

    this.sortEligibleFilePaths.delete(filePath);
  }

  private async sortItemsForFilePath(filePath: string, sortBy: ItemSortOption): Promise<void> {
    const file = this.app.vault.getFileByPath(filePath);
    if (!file) {
      return;
    }

    const latestBudget = await this.resolveLatestBudgetSnapshotForFile(file);
    if (!latestBudget || !latestBudget.compensation) {
      return;
    }

    await this.budgetPersistence.updateBudgetFile(file, (prev) => {
      if (!prev.compensation) {
        return prev;
      }

      return sortBudgetData(prev, sortBy);
    });
  }

  private async resolveLatestBudgetSnapshotForFile(file: TFile): Promise<BudgetData | null> {
    const sourceContent = await this.app.vault.read(file);
    const parsed = parseBudgetMarkdown(sourceContent);
    if (parsed && parsed.type === 'budget') {
      return this.budgetPersistence.getLatestData(file.path, parsed, sourceContent);
    }

    return this.budgetPersistence.getLatestDataFromConflict(file.path, sourceContent);
  }

  private hasBudgetFrontmatter(path: string): boolean {
    return this.app.metadataCache.getCache(path)?.frontmatter?.type === 'budget';
  }

  private async isBudgetFile(file: TFile): Promise<boolean> {
    if (this.app.metadataCache.getFileCache(file)) return this.hasBudgetFrontmatter(file.path);
    // Obsidian has not indexed this note yet.
    return parseBudgetMarkdown(await this.app.vault.cachedRead(file))?.type === 'budget';
  }

  private async openBudgetFile() {
    const budgetFile = await this.budgetFileService.findCurrentBudgetFile();
    if (budgetFile) {
      await this.openDashboardForFile(budgetFile);
      return;
    }

    await this.createNewBudget();
  }

  private async createNewBudget() {
    const file = await this.budgetFileService.createNewBudgetFile({
      defaultIncome: this.settings.defaultIncome,
      defaultCategories: this.settings.defaultCategories
    });

    await this.openDashboardForFile(file);
  }
}

const YEAR_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR_MONTH_DAY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

interface YearMonthToken {
  year: number;
  month: number;
}

interface IsoDateToken extends YearMonthToken {
  day: number;
}

function parseYearMonthToken(value: string): YearMonthToken | null {
  const match = value.trim().match(YEAR_MONTH_PATTERN);
  if (!match) {
    return null;
  }

  return {
    year: Number(match[1]),
    month: Number(match[2])
  };
}

function parseIsoDateToken(value: string): IsoDateToken | null {
  const match = value.trim().match(YEAR_MONTH_DAY_PATTERN);
  if (!match) {
    return null;
  }

  const token: IsoDateToken = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3])
  };
  const date = new Date(token.year, token.month - 1, token.day);
  if (
    date.getFullYear() !== token.year
    || date.getMonth() !== token.month - 1
    || date.getDate() !== token.day
  ) {
    return null;
  }

  return token;
}

function formatIsoDate(token: IsoDateToken): string {
  return `${token.year}-${String(token.month).padStart(2, '0')}-${String(token.day).padStart(2, '0')}`;
}

function shiftPaycheckDateToMonth(paycheckDate: string | undefined, month: string): string | undefined {
  if (!paycheckDate) {
    return undefined;
  }

  const dateToken = parseIsoDateToken(paycheckDate);
  const monthToken = parseYearMonthToken(month);
  if (!dateToken || !monthToken) {
    return undefined;
  }

  const daysInTargetMonth = new Date(monthToken.year, monthToken.month, 0).getDate();
  const day = Math.min(dateToken.day, daysInTargetMonth);
  return formatIsoDate({
    year: monthToken.year,
    month: monthToken.month,
    day
  });
}

function cloneBudgetDataForMonth(source: BudgetData, month: string): BudgetData {
  return {
    ...source,
    month,
    paycheckDate: shiftPaycheckDateToMonth(source.paycheckDate, month),
    // Gross, percents, benefits and the tax model carry forward; the one-off reimbursement does not.
    compensation: source.compensation
      ? cloneCompensationForNextMonth(source.compensation)
      : undefined,
    categories: source.categories.map((category) => ({
      ...category,
      items: category.items.map(cloneBudgetItem)
    })),
    tagColors: source.tagColors
      ? { ...source.tagColors }
      : undefined,
    chart: source.chart
      ? { ...source.chart }
      : undefined,
    layout: source.layout
      ? { ...source.layout }
      : undefined,
    _frontmatterPassthrough: source._frontmatterPassthrough
      ? {
        topLevel: source._frontmatterPassthrough.topLevel
          ? { ...source._frontmatterPassthrough.topLevel }
          : undefined,
        tagColors: source._frontmatterPassthrough.tagColors
          ? { ...source._frontmatterPassthrough.tagColors }
          : undefined,
        chart: source._frontmatterPassthrough.chart
          ? { ...source._frontmatterPassthrough.chart }
          : undefined,
        layout: source._frontmatterPassthrough.layout
          ? { ...source._frontmatterPassthrough.layout }
          : undefined,
        compensation: source._frontmatterPassthrough.compensation
          ? {
            topLevel: source._frontmatterPassthrough.compensation.topLevel
              ? { ...source._frontmatterPassthrough.compensation.topLevel }
              : undefined,
            taxModel: source._frontmatterPassthrough.compensation.taxModel
              ? { ...source._frontmatterPassthrough.compensation.taxModel }
              : undefined
          }
          : undefined
      }
      : undefined
  };
}
