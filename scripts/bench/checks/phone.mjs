import fs from 'node:fs';

const ZOOM = 'budgetbase:mobile-ui-scale';

export default {
  about: 'on a phone screen of 466 x 678 the page ends where Obsidian wants it to',
  seconds: 30,
  phone: true,
  async run({ page, expect, paths, settingsFile }) {
    await expect('The phone layout shows 5 rows', { layout: true, rows: 5 }, () => page(async (b, path) => {
      const leaf = await b.openDashboard(path);
      return { layout: Boolean(leaf.view.containerEl.querySelector('.mobile-layout')), rows: b.rows(leaf).length };
    }, paths.current));

    for (const zoom of [1, 0.5]) {
      // Both places, so the older builds get the zoom too.
      await page(async (b, key, zoom) => {
        await app.plugins.disablePlugin('budgetbase');
        app.saveLocalStorage(key, zoom);
      }, ZOOM, zoom);
      fs.writeFileSync(settingsFile, JSON.stringify({ settings: { mobileUiScale: zoom }, conflictsByFilePath: {} }));

      const measure = (bar) => page(async (b, path, bar) => {
        if (!b.plugin()) await b.reloadPlugin();
        let leaf = b.active();
        if (!b.describe(leaf).startsWith('dashboard')) leaf = await b.openDashboard(path);
        document.body.classList.toggle('has-native-chrome', bar === 'Duo');
        document.body.classList.toggle('has-native-bar', bar === 'Duo');
        await b.sleep(250);
        const flow = leaf.view.containerEl.querySelector('.budget-flow');
        const marker = flow.appendChild(document.createElement('div'));
        const ours = flow.getBoundingClientRect().bottom - marker.getBoundingClientRect().bottom;
        marker.remove();
        const ruler = leaf.view.contentEl.appendChild(document.createElement('div'));
        ruler.style.cssText = 'position:absolute;visibility:hidden;height:var(--view-bottom-spacing)';
        const obsidian = ruler.getBoundingClientRect().height;
        ruler.remove();
        document.body.classList.remove('has-native-chrome', 'has-native-bar');
        return {
          zoom: Number(getComputedStyle(flow).getPropertyValue('--budget-mobile-scale')),
          ours: Math.round(ours), obsidian: Math.round(obsidian)
        };
      }, paths.current, bar);

      for (const bar of ['floating', 'Duo']) {
        await expect(`Bottom space with the ${bar} bar at zoom ${zoom}`,
          (got) => ({ zoom, ours: got.obsidian, obsidian: got.obsidian }), () => measure(bar));
      }
    }

    await expect('A pinch saves the zoom on this device only', { zoomedIn: true, inSettingsFile: false }, async () => {
      fs.writeFileSync(settingsFile, JSON.stringify({ settings: {} }));
      const saved = await page(async (b, key, path) => {
        await b.reloadPlugin();
        if (!b.describe(b.active()).startsWith('dashboard')) await b.openDashboard(path);
        const flow = b.active().view.containerEl.querySelector('.budget-flow');
        const send = (type, distance) => {
          const touches = distance === null ? [] : [0, distance].map((x, identifier) => new Touch({
            identifier, target: flow, clientX: 100 + x, clientY: 200
          }));
          flow.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, targetTouches: touches }));
        };
        send('touchstart', 100);
        for (const distance of [120, 140, 160]) {
          send('touchmove', distance);
          await b.sleep(40);
        }
        send('touchend', null);
        await b.sleep(400);
        return app.loadLocalStorage(key);
      }, ZOOM, paths.current);
      return {
        zoomedIn: saved === 0.8 ? true : saved,
        inSettingsFile: fs.readFileSync(settingsFile, 'utf8').includes('mobileUiScale')
      };
    });
  }
};
