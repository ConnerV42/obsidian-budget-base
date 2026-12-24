export default {
  about: 'budgets open as the dashboard, and the raw note stays raw',
  seconds: 25,
  async run({ page, expect, months, paths }) {
    const names = Object.values(months).map((month) => `${month}-budget`);

    for (const [what, target] of [['the same tab', false], ['a new tab', 'tab']]) {
      await expect(`A link in ${what} opens the dashboard, 6 of 6`, 6, () => page(async (b, names, target) => {
        let opened = 0;
        for (let i = 0; i < 6; i += 1) {
          await b.onlyPlainTab();
          await app.workspace.openLinkText(names[i % names.length], 'Plain note.md', target);
          const shown = await b.until(() => b.describe(b.active()) === `dashboard ${names[i % names.length]}`
            && b.rows(b.active()).length > 0, 700);
          // It must also stay that way.
          await b.sleep(100);
          if (shown && b.describe(b.active()).startsWith('dashboard')) opened += 1;
        }
        return opened;
      }, names, target));
    }

    await expect('Two budgets are open side by side', [`dashboard ${names[0]}`, `dashboard ${names[1]}`],
      () => page(async (b, names) => {
        await b.onlyPlainTab();
        await app.workspace.openLinkText(names[0], 'Plain note.md', false);
        await b.sleep(400);
        const second = app.workspace.getLeaf('tab');
        await second.openFile(b.file('Plain note.md'), { active: true });
        await b.activate(second);
        await app.workspace.openLinkText(names[1], 'Plain note.md', false);
        await b.sleep(400);
        return b.tabs();
      }, names));

    await expect('One Back lands on the note before the budget', 'markdown Plain note', () => page(async (b, names) => {
      await b.onlyPlainTab();
      await app.workspace.openLinkText(names[1], 'Plain note.md', false);
      await b.sleep(400);
      b.run('app:go-back');
      await b.sleep(400);
      return b.describe(b.active());
    }, names));

    await expect('The raw note stays raw when its tab is visited 3 times', Array(3).fill(`markdown ${names[1]}`),
      () => page(async (b, path) => {
        const plain = await b.onlyPlainTab();
        const leaf = await b.openDashboard(path);
        b.run('budgetbase:toggle-source');
        await b.sleep(400);
        const seen = [];
        for (let i = 0; i < 3; i += 1) {
          await b.activate(plain);
          await b.sleep(150);
          await b.activate(leaf);
          await b.sleep(250);
          seen.push(b.describe(leaf));
        }
        return seen;
      }, paths.current));

    await expect('The same command brings the dashboard back', `dashboard ${names[1]}`, () => page(async (b, path) => {
      await b.onlyPlainTab();
      const leaf = await b.openDashboard(path);
      b.run('budgetbase:toggle-source');
      await b.sleep(400);
      if (b.describe(leaf).startsWith('dashboard')) return 'the raw note did not open';
      b.run('budgetbase:toggle-source');
      await b.until(() => b.rows(leaf).length > 0);
      return b.describe(leaf);
    }, paths.current));

    await expect('Back to a raw note shows the raw note', `markdown ${names[1]}`, () => page(async (b, path) => {
      await b.onlyPlainTab();
      const leaf = await b.openDashboard(path);
      b.run('budgetbase:toggle-source');
      await b.sleep(400);
      await app.workspace.openLinkText('Plain note', path, false);
      await b.sleep(400);
      if (b.describe(leaf) !== 'markdown Plain note') return `the link opened ${b.describe(leaf)}`;
      b.run('app:go-back');
      await b.sleep(400);
      return b.describe(leaf);
    }, paths.current));
  }
};
