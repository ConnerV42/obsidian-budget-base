const NOTHING_LOST = 'nothing lost';
const isSafe = (outcome) => ['conflict shown', 'both edits kept'].includes(outcome);

export default {
  about: 'no edit is lost when something else writes or renames the note',
  seconds: 40,
  async run({ app, page, expect, paths, readNote }) {
    const { reset } = await import('../app.mjs');

    const byGap = { 0: paths.previous, 20: paths.current, 60: paths.next };
    for (const [gap, path] of Object.entries(byGap)) {
      await expect(`An outside edit ${gap} ms before a dashboard edit`, NOTHING_LOST, async () => {
        const outcome = await page(async (b, path, gap) => b.clash(await b.openDashboard(path), gap), path, Number(gap));
        return isSafe(outcome) ? NOTHING_LOST : outcome;
      });
    }

    await reset(app);
    await expect('Undo works with its key', ['$310', '$300'], () => page(async (b, path) => {
      const leaf = await b.openDashboard(path);
      await b.editAmount(leaf, 'Rent', 310);
      const before = b.amount(leaf, 'Rent');
      b.press('z');
      await b.until(() => b.amount(leaf, 'Rent') !== before, 800);
      return [before, b.amount(leaf, 'Rent')];
    }, paths.previous));
    await expect('Undo still works after a rename', ['$410', '$400'], () => page(async (b, path) => {
      const leaf = await b.openDashboard(path);
      await b.editAmount(leaf, 'Rent', 410);
      await app.fileManager.renameFile(b.file(path), 'budget/renamed.md');
      await b.sleep(300);
      const before = b.amount(leaf, 'Rent');
      b.press('z');
      await b.until(() => b.amount(leaf, 'Rent') !== before, 800);
      return [before, b.amount(leaf, 'Rent')];
    }, paths.current));

    const conflictAfter = async (path, from, to) => {
      await reset(app);
      const shown = await page(async (b, path, from, to) => {
        const leaf = await b.openConflict(path);
        await app.fileManager.renameFile(app.vault.getAbstractFileByPath(from), to);
        await b.sleep(400);
        const seen = () => (b.banner(leaf) ? `conflict, Insurance ${b.amount(leaf, 'Insurance')}` : 'no conflict');
        const result = [seen()];
        await b.reloadPlugin();
        const again = b.leaves().find((other) => b.describe(other).startsWith('dashboard'))
          ?? await b.openDashboard(path.replace(from, to));
        await b.activate(again);
        await b.until(() => b.rows(again).length > 0);
        result.push(b.banner(again) ? `conflict, Insurance ${b.amount(again, 'Insurance')}` : 'no conflict');
        return result;
      }, path, from, to);
      return shown;
    };
    const kept = ['conflict, Insurance $60', 'conflict, Insurance $60'];
    await expect('An open conflict survives a rename, also after a reload', kept,
      () => conflictAfter(paths.previous, paths.previous, 'budget/renamed.md'));
    await expect('Retry Local writes the held edit to the renamed note', [true, false], async () => {
      await page(async (b) => {
        const button = [...document.querySelectorAll('.budget-conflict-btn')].find((el) => el.textContent === 'Retry Local');
        if (!button) throw new Error('No conflict to resolve');
        button.click();
        await b.until(() => !b.banner(b.active()));
        await b.sleep(200);
      });
      const text = readNote('budget/renamed.md');
      return [/\| Insurance \|.*\| 60 \|/.test(text), text.includes('| Tickets |')];
    });
    await expect('An open conflict survives a rename of its folder', kept,
      () => conflictAfter(paths.current, 'budget', 'moved budgets'));
  }
};
