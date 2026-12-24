import { FileView, Scope } from 'obsidian';
import type { IconName, Menu, TFile, WorkspaceLeaf } from 'obsidian';
import type { ItemSortOption } from '../sorting';
import type { UndoState } from '../undo';
import { isTypingInTextField } from './textFieldFocus';
import { addBudgetDashboardPaneMenuItems } from './budgetDashboardPaneMenu';

export const BUDGET_DASHBOARD_VIEW_TYPE = 'budgetbase-dashboard';

export interface BudgetDashboardRenderContext {
  container: HTMLElement;
  file: TFile;
  isCurrent: () => boolean;
  /** Goes up by one each time a command or a link asks for the add card. */
  addItemRequest: number;
}

export interface BudgetDashboardViewOptions {
  onRender: (context: BudgetDashboardRenderContext) => Promise<void>;
  onClear: (container: HTMLElement) => void;
  onOpenSourceNote: (file: TFile) => Promise<void> | void;
  canCreateNextMonth: (file: TFile) => boolean;
  onCreateNextMonth: (file: TFile) => Promise<void> | void;
  canSortItems: (file: TFile) => boolean;
  onSortItems: (file: TFile, sortBy: ItemSortOption) => Promise<void> | void;
  getUndoState: (file: TFile) => UndoState;
  onUndo: (file: TFile) => void;
  onRedo: (file: TFile) => void;
}

export class BudgetDashboardView extends FileView {
  private renderTargetEl: HTMLElement | null = null;
  private renderVersion = 0;
  private addItemRequest = 0;

  constructor(leaf: WorkspaceLeaf, private readonly options: BudgetDashboardViewOptions) {
    super(leaf);
    this.scope = new Scope(this.app.scope);
    this.scope.register(['Mod'], 'z', () => this.handleHistoryKey(this.options.onUndo));
    this.scope.register(['Mod', 'Shift'], 'z', () => this.handleHistoryKey(this.options.onRedo));
    // The last one added is the first in the header.
    this.addAction('calendar-plus', 'Next month budget', () => {
      if (this.file && this.options.canCreateNextMonth(this.file)) void this.options.onCreateNextMonth(this.file);
    });
    this.addAction('file-text', 'Open source note', () => {
      if (this.file) void this.options.onOpenSourceNote(this.file);
    });
  }

  getViewType(): string {
    return BUDGET_DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    if (this.file) {
      return `Budget: ${this.file.basename}`;
    }
    return 'Budget Dashboard';
  }

  getIcon(): IconName {
    return 'wallet';
  }

  protected async onOpen(): Promise<void> {
    this.contentEl.replaceChildren();
    this.contentEl.classList.add('budgetbase-dashboard-content');

    this.renderTargetEl = this.contentEl.createDiv({ cls: 'budgetbase-dashboard-root' });
    // The components listen to the window they were made in, so a tab that moves to another window needs new ones.
    this.register(this.contentEl.onWindowMigrated(() => {
      this.clearRenderedContent();
      void this.refreshCurrentFile();
    }));

    if (this.file) {
      await this.renderForFile(this.file);
    }
  }

  protected async onClose(): Promise<void> {
    this.renderVersion += 1;
    this.clearRenderedContent();
    this.contentEl.classList.remove('budgetbase-dashboard-content');
    this.contentEl.replaceChildren();
    this.renderTargetEl = null;
  }

  async onLoadFile(file: TFile): Promise<void> {
    await this.renderForFile(file);
  }

  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    addBudgetDashboardPaneMenuItems(menu, this.file, this.options);
  }

  /** Opens the add card, also when this view is still loading. */
  async requestAddItem(): Promise<void> {
    this.addItemRequest += 1;
    await this.refreshCurrentFile();
  }

  async onUnloadFile(_file: TFile): Promise<void> {
    this.addItemRequest = 0;
    this.clearRenderedContent();
  }

  async refreshCurrentFile(): Promise<void> {
    if (!this.file) {
      return;
    }
    await this.renderForFile(this.file);
  }

  // In a text field the keys keep their normal job: undo the typing.
  private handleHistoryKey(run: (file: TFile) => void): false | undefined {
    if (!this.file || isTypingInTextField(this.contentEl.ownerDocument.activeElement)) {
      return undefined;
    }
    run(this.file);
    return false;
  }

  private async renderForFile(file: TFile): Promise<void> {
    if (!this.renderTargetEl) {
      return;
    }

    const version = this.beginRenderCycle();

    await this.options.onRender({
      container: this.renderTargetEl,
      file,
      addItemRequest: this.addItemRequest,
      isCurrent: () => this.isRenderCycleCurrent(version, file.path)
    });
  }

  private beginRenderCycle(): number {
    this.renderVersion += 1;
    return this.renderVersion;
  }

  private isRenderCycleCurrent(version: number, filePath: string): boolean {
    return this.renderVersion === version
      && Boolean(this.renderTargetEl?.isConnected)
      && this.file?.path === filePath;
  }

  private clearRenderedContent() {
    if (!this.renderTargetEl) {
      return;
    }
    this.options.onClear(this.renderTargetEl);
  }
}

export function isBudgetDashboardView(value: unknown): value is BudgetDashboardView {
  return value instanceof BudgetDashboardView;
}
