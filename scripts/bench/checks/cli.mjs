export default {
  about: 'the budgetbase: commands of the Obsidian CLI read and change a budget',
  seconds: 60,
  async run({ page, cli, expect, months, paths, readNote }) {
    const call = async (...args) => {
      const text = await cli(...args);
      try {
        return JSON.parse(text);
      } catch {
        return text.split('\n')[0];
      }
    };
    const month = `month=${months.current}`;
    const row = (name, note = paths.current) =>
      readNote(note).split('\n').find((line) => line.startsWith(`| ${name} |`)) ?? 'no row';
    // Obsidian itself answers `Error: Command "…" not found` when the command is missing.
    const isError = (answer) => typeof answer === 'string' && /^Error: (?!Command ")/.test(answer);

    await expect('show gives the numbers of the month',
      { month: months.current, takeHome: 675, allocated: 580, left: 95, items: 5 }, async () => {
        const answer = await call('budgetbase:show', month);
        if (typeof answer === 'string') return answer;
        const { month: shown, takeHome, allocated, left, items } = answer;
        return { month: shown, takeHome, allocated, left, items: items?.length };
      });
    await expect('add writes a row', { left: 65, row: '| Tickets | Bill | Checking | 30 |' }, async () => {
      await page(async (b, path) => { await b.openDashboard(path); }, paths.current);
      const answer = await call('budgetbase:add', 'name=Tickets', 'amount=30', 'tag=Bill', 'account=Checking', month);
      return { left: answer.left ?? answer, row: row('Tickets') };
    });
    await expect('Undo in the dashboard takes that row away', ['$30', 'no row'], () => page(async (b) => {
      await b.until(() => b.amount(b.active(), 'Tickets') !== 'no row', 800);
      const before = b.amount(b.active(), 'Tickets');
      b.press('z');
      await b.until(() => b.amount(b.active(), 'Tickets') === 'no row', 800);
      return [before, b.amount(b.active(), 'Tickets')];
    }));
    await expect('set changes the amount', { left: 85, row: '| Insurance | Bill | Checking | 60 |' }, async () => {
      const answer = await call('budgetbase:set', 'item=Insurance', 'amount=60', month);
      return { left: answer.left ?? answer, row: row('Insurance') };
    });
    await expect('set changes name, tag and account', '| Garbage | Home | Savings | 10 |', async () => {
      await call('budgetbase:set', 'item=Trash', 'name=Garbage', 'tag=Home', 'account=Savings', month);
      return row('Garbage');
    });
    // 240 a year and 60 twice a year: 360 / 12.
    await expect('set changes one bill, and the item follows', { bill: true, row: '| Yearly Bills | Smoothed |  | 30 |' },
      async () => {
        await call('budgetbase:set', 'item=Yearly Bills', 'bill=Car Check', 'amount=240', `month=${months.next}`);
        return {
          bill: row('Car Check', paths.next).startsWith('| Car Check | 240 | 1 year | Mar |'),
          row: row('Yearly Bills', paths.next)
        };
      });
    await expect('Wrong input answers with Error: and writes nothing', { errors: [true, true, true, true], same: true },
      async () => {
        const before = readNote(paths.current);
        const errors = [
          await call('budgetbase:show', 'month=2001-01'),
          await call('budgetbase:set', 'item=Nothing', 'amount=5', month),
          await call('budgetbase:set', 'item=Rent', 'amount=abc', month),
          await call('budgetbase:add', 'amount=5', month)
        ].map(isError);
        return { errors, same: readNote(paths.current) === before };
      });
  }
};
