import type { ViewState } from 'obsidian';

interface LeafLike {
  view: object;
}

type SetViewState<TLeaf> = (this: TLeaf, state: ViewState, eState?: unknown) => Promise<void>;

interface LeafPrototype<TLeaf> {
  setViewState: SetViewState<TLeaf>;
}

interface BudgetLeafRouterOptions {
  dashboardType: string;
  isBudgetPath: (path: string) => boolean;
  /** False while Obsidian brings back the tabs of the last session. */
  isLayoutReady: () => boolean;
}

/**
 * Opens a budget note straight in the dashboard. Obsidian has no official way to give one kind of
 * note its own view, so this wraps `WorkspaceLeaf.setViewState`, as the Kanban plugin does. The view
 * is chosen before the editor is made, so there is no flash and no extra entry in the tab history.
 */
export class BudgetLeafRouter<TLeaf extends LeafLike> {
  /** Tabs that show the Markdown of a budget because the user asked for it, with the path. */
  private readonly sourceTabs = new WeakMap<TLeaf, string>();
  private readonly sourceRequests = new WeakMap<TLeaf, string>();

  constructor(private readonly options: BudgetLeafRouterOptions) {}

  /** Returns the function that takes the wrapper out again. */
  install(prototype: LeafPrototype<TLeaf>): () => void {
    const original = prototype.setViewState;
    let isActive = true;
    const route = (leaf: TLeaf, state: ViewState) => (isActive ? this.route(leaf, state) : state);
    const wrapped: SetViewState<TLeaf> = function (state, eState) {
      return original.call(this, route(this, state), eState) as Promise<void>;
    };
    prototype.setViewState = wrapped;

    return () => {
      isActive = false;
      // Another plugin can have wrapped it after us. Then ours stays and only passes the call on.
      if (prototype.setViewState === wrapped) prototype.setViewState = original;
    };
  }

  /** The next time this tab opens the note, it shows the Markdown. */
  requestSource(leaf: TLeaf, path: string) {
    this.sourceRequests.set(leaf, path);
  }

  isSourceTab(leaf: TLeaf, path: string): boolean {
    const sourcePath = this.sourceTabs.get(leaf);
    // The second check is for a note that was renamed while it was open.
    return sourcePath === path || (sourcePath !== undefined && (leaf.view as { file?: { path: string } | null }).file?.path === path);
  }

  route(leaf: TLeaf, state: ViewState): ViewState {
    if (state.type === 'empty') return state;

    const path = state.type === 'markdown' ? state.state?.file : undefined;
    if (typeof path !== 'string') {
      this.sourceTabs.delete(leaf);
      return state;
    }

    // Back, Forward and the tabs of the last session bring back what was there.
    const isRestored = !this.options.isLayoutReady() || (state as { popstate?: boolean }).popstate === true;
    const isRequested = this.sourceRequests.get(leaf) === path;
    this.sourceRequests.delete(leaf);
    if (isRestored || isRequested || this.isSourceTab(leaf, path)) {
      this.sourceTabs.set(leaf, path);
      return state;
    }

    this.sourceTabs.delete(leaf);
    return this.options.isBudgetPath(path)
      ? { ...state, type: this.options.dashboardType, state: { file: path } }
      : state;
  }
}
