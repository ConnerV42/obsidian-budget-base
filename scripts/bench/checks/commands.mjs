const SORTS = ['sort-amount-desc', 'sort-amount-asc', 'sort-tag', 'sort-name', 'sort-account'];
const ON_A_BUDGET = ['add-item', 'create-next-month', ...SORTS, 'toggle-source'];
const NEEDS_A_BUDGET = [...ON_A_BUDGET, 'undo', 'redo'];

export default {
  about: 'the palette offers the actions that work now',
  seconds: 12,
  async run({ page, expect, paths, readNote }) {
    const offered = async () => (await page((b) => b.available())).filter((id) => NEEDS_A_BUDGET.includes(id)).sort();

    await expect('None on a plain note', [], offered);
    await expect('All but undo and redo on a fresh dashboard', [...ON_A_BUDGET].sort(), async () => {
      await page(async (b, path) => { await b.openDashboard(path); }, paths.current);
      return offered();
    });
    await expect('Undo after a change', [...ON_A_BUDGET, 'undo'].sort(), async () => {
      await page((b) => b.editAmount(b.active(), 'Rent', 410));
      return offered();
    });
    await expect('The undo command takes the change back, and then redo is offered',
      { rent: '$400', offered: [...ON_A_BUDGET, 'redo'].sort() }, async () => {
        const rent = await page(async (b) => {
          b.run('budgetbase:undo');
          await b.until(() => b.amount(b.active(), 'Rent') === '$400', 800);
          await b.sleep(200);
          return b.amount(b.active(), 'Rent');
        });
        return { rent, offered: await offered() };
      });
    await expect('Sort by amount changes the order in the note', ['Trash', 'Membership', 'Insurance', 'Savings', 'Rent'],
      async () => {
        await page(async (b) => {
          b.run('budgetbase:sort-amount-asc');
          await b.sleep(500);
        });
        return [...readNote(paths.current).matchAll(/^\| (\w+) \| \w+ \|.*\| \d+ \|$/gm)].map(([, name]) => name);
      });
    await expect('Add item opens the card, ready to type', { card: true, typing: 'Item name' }, () => page(async (b) => {
      b.run('budgetbase:add-item');
      await b.sleep(400);
      return {
        card: Boolean(document.querySelector('.budget-add-card')),
        typing: document.activeElement?.getAttribute('aria-label')
      };
    }));
  }
};
