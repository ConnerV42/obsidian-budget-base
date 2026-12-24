import fs from 'node:fs';

const ZOOM = 'budgetbase:mobile-ui-scale';
const CONFLICTS = 'budgetbase:conflicts';

export default {
  about: 'Sync cannot overwrite the zoom or an open conflict of this device',
  seconds: 20,
  async run({ page, expect, paths, settingsFile }) {
    /** As Obsidian Sync does it: the file changes, the app is not asked. */
    const syncSettings = (settings, more = {}) =>
      fs.writeFileSync(settingsFile, JSON.stringify({ settings, ...more }, null, 2));
    const savedSettings = () => (fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : '');
    const local = (key) => page((b, key) => app.loadLocalStorage(key), key);

    await expect('Settings from another device arrive', 1230, async () => {
      await page((b) => b.plugin().saveSettings());
      await new Promise((resolve) => setTimeout(resolve, 100));
      syncSettings({ defaultIncome: 1230, mobileUiScale: 1.2 }, { conflictsByFilePath: {} });
      return page(async (b) => {
        await b.until(() => b.plugin().settings.defaultIncome === 1230, 4000);
        return b.plugin().settings.defaultIncome;
      });
    });

    await expect('The zoom of this device stays', 0.7, async () => {
      await page(async (b, key) => {
        app.saveLocalStorage(key, 0.7);
        await b.reloadPlugin();
      }, ZOOM);
      syncSettings({ defaultIncome: 1240, mobileUiScale: 1.2 });
      return page(async (b) => {
        await b.until(() => b.plugin().settings.defaultIncome === 1240, 4000);
        return b.plugin().mobileUiScale ?? b.plugin().settings.mobileUiScale;
      });
    });

    await expect('The zoom from the old settings file is not lost, also after a save', 0.6, async () => {
      await page(async (b) => {
        await app.plugins.disablePlugin('budgetbase');
        b.clearPluginStorage();
      });
      syncSettings({ defaultIncome: 0, mobileUiScale: 0.6 });
      return page(async (b) => {
        await b.reloadPlugin();
        await b.plugin().saveSettings();
        await b.reloadPlugin();
        return b.plugin().mobileUiScale ?? b.plugin().settings.mobileUiScale;
      });
    });

    await expect('An open conflict is saved on this device', [paths.current], async () => {
      await page(async (b, path) => { await b.openConflict(path); }, paths.current);
      return Object.keys(await local(CONFLICTS) ?? {});
    });
    await expect('It is not in the settings file that Sync copies', false,
      () => savedSettings().includes('pendingLocalSerialized'));
    await expect('Settings from another device do not remove it', 'conflict, Insurance $60', async () => {
      syncSettings({ defaultIncome: 1100 }, { conflictsByFilePath: {} });
      return page(async (b, path) => {
        await b.sleep(600);
        await b.reloadPlugin();
        await b.onlyPlainTab();
        const leaf = await b.openDashboard(path);
        await b.until(() => b.banner(leaf), 800);
        return b.banner(leaf) ? `conflict, Insurance ${b.amount(leaf, 'Insurance')}` : 'no conflict';
      }, paths.current);
    });
  }
};
