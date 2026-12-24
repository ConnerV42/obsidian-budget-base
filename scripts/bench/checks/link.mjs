export default {
  about: 'obsidian://budgetbase links open the right month',
  seconds: 12,
  async run({ page, expect, months }) {
    const follow = (url) => page(async (b, url) => {
      await b.onlyPlainTab();
      b.followUrl(url);
      await b.until(() => b.describe(b.active()).startsWith('dashboard') && b.rows(b.active()).length > 0, 1500);
      await b.sleep(300);
      await b.closeModals();
      return {
        tab: b.describe(b.active()),
        card: Boolean(b.active().view.containerEl.querySelector('.budget-add-card'))
      };
    }, url);
    const dashboard = (month, card = false) => ({ tab: `dashboard ${month}-budget`, card });

    await expect('Without a month: the current one', dashboard(months.current), () => follow('obsidian://budgetbase'));
    await expect('Without a month, the day after payday: the next one', dashboard(months.next), async () => {
      await page(async (b, note) => {
        const day = new Date();
        day.setDate(day.getDate() - 1);
        const pad = (value) => String(value).padStart(2, '0');
        const yesterday = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
        const file = app.vault.getFileByPath(note);
        await app.vault.process(file, (text) => text.replace('\nincome:', `\npaycheckDate: ${yesterday}\nincome:`));
        await b.until(() => app.metadataCache.getFileCache(file)?.frontmatter?.paycheckDate === yesterday, 2000);
      }, `budget/${months.current}-budget.md`);
      return follow('obsidian://budgetbase');
    });
    await expect('With a month: that one', dashboard(months.previous),
      () => follow(`obsidian://budgetbase?month=${months.previous}`));
    await expect('With add: the same one, with the add card open', dashboard(months.next, true),
      () => follow('obsidian://budgetbase?add'));
    await expect('With add and a month', dashboard(months.previous, true),
      () => follow(`obsidian://budgetbase?add&month=${months.previous}`));
    await expect('A month without a budget changes nothing', { tab: 'markdown Plain note', card: false },
      () => follow('obsidian://budgetbase?month=2001-01'));
  }
};
