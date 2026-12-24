/* global app */
// This function runs inside Obsidian, not in Node. Checks get the result as `b`.
export function installPageHelpers() {
  const DASHBOARD = 'budgetbase-dashboard';
  const fs = window.require('fs');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const file = (path) => app.vault.getFileByPath(path);
  const active = () => app.workspace.getMostRecentLeaf();

  const until = async (test, ms = 2500) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (test()) return true;
      await sleep(15);
    }
    return Boolean(test());
  };

  const leaves = () => {
    const found = [];
    // Returning a value would end the walk early.
    app.workspace.iterateRootLeaves((leaf) => { found.push(leaf); });
    return found;
  };

  const describe = (leaf) => {
    const kind = leaf.getViewState().type === DASHBOARD ? 'dashboard' : leaf.getViewState().type;
    return `${kind} ${leaf.getViewState().state?.file?.split('/').pop().replace('.md', '') ?? ''}`.trim();
  };

  const rows = (leaf) => [...leaf.view.containerEl.querySelectorAll('.budget-item-group')];
  const row = (leaf, name) => {
    const found = rows(leaf).find((group) => group.querySelector('.budget-item-name')?.textContent === name);
    if (!found) throw new Error(`No row "${name}"`);
    return found;
  };
  const amount = (leaf, name) => {
    const found = rows(leaf).find((group) => group.querySelector('.budget-item-name')?.textContent === name);
    return found?.querySelector('.budget-item-amount')?.textContent ?? 'no row';
  };
  const banner = (leaf) => leaf.view.containerEl.querySelector('.budget-conflict-banner');

  const activate = async (leaf) => {
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await sleep(150);
  };

  /** Opens the dashboard in a new tab, whatever the plugin does with links. */
  const openDashboard = async (path) => {
    const leaf = app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: DASHBOARD, state: { file: path }, active: true });
    await activate(leaf);
    if (!await until(() => leaf.view.containerEl.querySelector('.budget-flow'))) throw new Error('The dashboard is empty');
    return leaf;
  };

  /** Types a new amount and leaves the field open. `blur()` on the result saves it. */
  const typeAmount = async (leaf, name, value) => {
    row(leaf, name).querySelector('.budget-item-amount').click();
    await until(() => leaf.view.containerEl.querySelector('.budget-item-input'));
    const input = leaf.view.containerEl.querySelector('.budget-item-input');
    input.focus();
    input.value = String(value);
    input.dispatchEvent(new input.win.InputEvent('input', { bubbles: true }));
    await sleep(30);
    return input;
  };

  const read = (path) => fs.readFileSync(app.vault.adapter.getFullPath(path), 'utf8');
  const editAmount = async (leaf, name, value) => {
    const { path } = leaf.view.file;
    (await typeAmount(leaf, name, value)).blur();
    if (!await until(() => new RegExp(`\\| ${name} \\|.*\\| ${value} \\|`).test(read(path)))) {
      throw new Error(`The new amount of ${name} did not reach the note`);
    }
    await sleep(150);
  };

  const OUTSIDE_ROW = '| Tickets | Bill |  | 30 |';
  /** Another program adds a row to the note. */
  const writeOutside = (path) => {
    const rowsEnd = /(\| Savings \|[^\n]*\n)/;
    fs.writeFileSync(app.vault.adapter.getFullPath(path), read(path).replace(rowsEnd, `$1${OUTSIDE_ROW}\n`));
  };

  /** Two edits of one note, `gapMs` apart: first another program, then the dashboard. */
  const clash = async (leaf, gapMs) => {
    const { path } = leaf.view.file;
    await editAmount(leaf, 'Rent', 500);
    const input = await typeAmount(leaf, 'Insurance', 60);
    writeOutside(path);
    if (gapMs) await sleep(gapMs);
    input.blur();
    await sleep(500);
    if (banner(leaf)) return 'conflict shown';
    const text = read(path);
    const outside = text.includes(OUTSIDE_ROW);
    const own = /\| Insurance \|.*\| 60 \|/.test(text);
    if (outside && own) return 'both edits kept';
    return outside ? 'DASHBOARD EDIT LOST' : 'OUTSIDE EDIT LOST';
  };

  const plugin = () => app.plugins.plugins.budgetbase;

  // A phone has these. Preact looks for them to find the event names, so without them it hears no touch.
  if (app.isMobile) {
    for (const name of ['ontouchstart', 'ontouchmove', 'ontouchend', 'ontouchcancel']) {
      if (!(name in HTMLElement.prototype)) HTMLElement.prototype[name] = null;
    }
  }

  window.budgetBench = {
    DASHBOARD, sleep, until, file, active, leaves, describe, rows, row, amount, banner, activate,
    openDashboard, typeAmount, editAmount, read, clash, plugin,

    tabs: () => leaves().map(describe),

    /**
     * A conflict that is still open, with the held edit Insurance = 60. An open dashboard
     * follows outside edits fast, so the news of this one is held back for a moment.
     */
    async openConflict(path) {
      const leaf = await openDashboard(path);
      await editAmount(leaf, 'Rent', 500);
      const input = await typeAmount(leaf, 'Insurance', 60);
      const { vault } = app;
      vault.trigger = function (name, ...args) {
        if (name !== 'modify') Object.getPrototypeOf(vault).trigger.call(this, name, ...args);
      };
      try {
        writeOutside(path);
        await sleep(200);
        input.blur();
        await until(() => banner(leaf));
      } finally {
        delete vault.trigger;
      }
      vault.trigger('modify', file(path));
      await sleep(200);
      if (!banner(leaf)) throw new Error('Could not make a conflict');
      return leaf;
    },

    press(key, { shift = false } = {}) {
      const target = active().view.containerEl.ownerDocument;
      (target.activeElement ?? target.body).dispatchEvent(new KeyboardEvent('keydown', {
        key, code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0),
        metaKey: true, shiftKey: shift, bubbles: true, cancelable: true
      }));
    },

    run(id) {
      if (!app.commands.commands[id]) throw new Error(`No command ${id}`);
      app.commands.executeCommandById(id);
    },
    available: () => app.commands.listCommands().map(({ id }) => id)
      .filter((id) => id.startsWith('budgetbase:')).map((id) => id.replace('budgetbase:', '')),

    /** As a tap on an obsidian:// link: Obsidian itself reads the link. */
    followUrl: (url) => app.workspace.protocolHandler.execCapacitorUrl(url),

    /** With their own close button: a dialog that is only removed keeps the focus trap on. */
    async closeModals() {
      for (let i = 0; i < 5 && document.querySelector('.modal-container'); i += 1) {
        document.querySelector('.modal-container .modal-close-button, .modal-container .modal-header-button')?.click();
        await sleep(100);
      }
      if (document.querySelector('.modal-container')) {
        throw new Error(`A dialog stays open: ${document.querySelector('.modal-title')?.textContent}`);
      }
    },

    async onlyPlainTab() {
      const old = [];
      app.workspace.iterateAllLeaves((leaf) => { old.push(leaf); });
      // An empty tab is used again. A new tab opens in the active window, and that can be a pop-out.
      app.workspace.setActiveLeaf(leaves()[0], { focus: true });
      const plain = app.workspace.getLeaf('tab');
      await plain.openFile(file('Plain note.md'), { active: true });
      for (const leaf of old) {
        if (leaf !== plain && (leaves().includes(leaf) || leaf.view.containerEl.win !== window)) leaf.detach();
      }
      await activate(plain);
      const open = leaves().map(describe);
      if (open.join() !== 'markdown Plain note') throw new Error(`Other tabs stay open: ${open.join(', ')}`);
      return plain;
    },

    clearPluginStorage() {
      for (const key of Object.keys(localStorage)) {
        if (key.includes('budgetbase:')) localStorage.removeItem(key);
      }
    },

    async reloadPlugin() {
      await app.plugins.disablePlugin('budgetbase');
      await app.plugins.loadManifests();
      await app.plugins.enablePlugin('budgetbase');
      if (!await until(plugin)) throw new Error('The plugin did not load');
      await sleep(250);
    },

    /** Obsidian has read all the notes again. */
    async vaultReady() {
      const isBudget = ({ path, stat }) => {
        const onDisk = fs.statSync(app.vault.adapter.getFullPath(path), { throwIfNoEntry: false });
        return stat.size === onDisk?.size && app.metadataCache.getCache(path)?.frontmatter?.type === 'budget';
      };
      const ready = await until(() => {
        const budgets = app.vault.getMarkdownFiles().filter(({ path }) => path.startsWith('budget/'));
        return budgets.length === 3 && budgets.every(isBudget) && file('Plain note.md');
      }, 6000);
      if (!ready) throw new Error('The bench notes did not load');
      await sleep(200);
    }
  };
}
