export default {
  about: 'dashboards stay open when the plugin is updated',
  seconds: 10,
  async run({ page, expect, months, paths }) {
    const wanted = [
      'markdown Plain note', `dashboard ${months.previous}-budget`, `dashboard ${months.current}-budget`
    ];
    await expect('The tabs are the same after a plugin reload', wanted, () => page(async (b, paths) => {
      await b.onlyPlainTab();
      await b.openDashboard(paths.previous);
      await b.openDashboard(paths.current);
      await b.reloadPlugin();
      return b.tabs();
    }, paths));
    await expect('Each dashboard shows its 5 rows again', [5, 5], () => page(async (b) => {
      const counts = [];
      for (const leaf of b.leaves().filter((leaf) => b.describe(leaf).startsWith('dashboard'))) {
        await b.activate(leaf);
        await b.until(() => b.rows(leaf).length > 0);
        counts.push(b.rows(leaf).length);
      }
      return counts;
    }));
  }
};
