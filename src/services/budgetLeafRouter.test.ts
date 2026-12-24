import type { ViewState } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { BudgetLeafRouter } from './budgetLeafRouter';

const BUDGET = 'budget/2026-03-budget.md';
const NOTE = 'Plain note.md';

class FakeLeaf {
  view: { file?: { path: string } } = {};
  shown: string[] = [];

  async setViewState(state: ViewState): Promise<void> {
    const file = state.state?.file as string | undefined;
    this.view = file ? { file: { path: file } } : {};
    this.shown.push(state.type);
  }

  open(path: string, extra: object = {}) {
    return this.setViewState({ type: 'markdown', state: { file: path, mode: 'source' }, ...extra });
  }
}

function setup({ layoutReady = true } = {}) {
  class Leaf extends FakeLeaf {}
  const prototype: { setViewState: (this: Leaf, state: ViewState) => Promise<void> } = Leaf.prototype;
  const original = prototype.setViewState;
  const status = { layoutReady };
  const router = new BudgetLeafRouter<Leaf>({
    dashboardType: 'dashboard',
    isBudgetPath: (path) => path.startsWith('budget/'),
    isLayoutReady: () => status.layoutReady
  });
  const uninstall = router.install(Leaf.prototype);
  return { Leaf, leaf: new Leaf(), prototype, router, uninstall, original, status };
}

describe('budget leaf router', () => {
  it('opens a budget in the dashboard and leaves other notes alone', async () => {
    const { leaf } = setup();
    await leaf.open(BUDGET);
    await leaf.open(NOTE);
    expect(leaf.shown).toEqual(['dashboard', 'markdown']);
  });

  it('keeps the Markdown that was asked for, also when the view mode changes or the note gets a new name', async () => {
    const { leaf, router } = setup();
    router.requestSource(leaf, BUDGET);
    await leaf.open(BUDGET);
    await leaf.open(BUDGET);
    leaf.view = { file: { path: 'budget/renamed.md' } };
    await leaf.open('budget/renamed.md');
    expect(leaf.shown).toEqual(['markdown', 'markdown', 'markdown']);
  });

  it('forgets the Markdown choice once the tab shows something else', async () => {
    const { leaf, router } = setup();
    router.requestSource(leaf, BUDGET);
    await leaf.open(BUDGET);
    await leaf.open(NOTE);
    await leaf.open(BUDGET);
    expect(leaf.shown).toEqual(['markdown', 'markdown', 'dashboard']);
  });

  it('gives Back and the last session the view they had', async () => {
    const { leaf, router, status } = setup({ layoutReady: false });
    await leaf.open(BUDGET);
    status.layoutReady = true;
    expect(router.isSourceTab(leaf, BUDGET)).toBe(true);
    await leaf.open(NOTE);
    await leaf.open(BUDGET, { popstate: true });
    expect(leaf.shown).toEqual(['markdown', 'markdown', 'markdown']);
  });

  it('uses the choice for one tab only', async () => {
    const { Leaf, leaf, router } = setup();
    const other = new Leaf();
    router.requestSource(leaf, BUDGET);
    await leaf.open(BUDGET);
    await other.open(BUDGET);
    expect([leaf.shown, other.shown]).toEqual([['markdown'], ['dashboard']]);
  });

  it('takes the wrapper out, and stays harmless under the wrapper of another plugin', async () => {
    const first = setup();
    first.uninstall();
    expect(first.prototype.setViewState).toBe(first.original);

    const second = setup();
    const ours = second.prototype.setViewState;
    second.prototype.setViewState = async function (state) { await ours.call(this, state); };
    second.uninstall();
    await second.leaf.open(BUDGET);
    expect(second.leaf.shown).toEqual(['markdown']);
  });
});
