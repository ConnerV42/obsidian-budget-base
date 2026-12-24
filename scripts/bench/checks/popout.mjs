export default {
  about: 'the dashboard works in a window of its own',
  seconds: 15,
  async run({ page, expect, paths }) {
    await page(async (b, path) => {
      const leaf = app.workspace.openPopoutLeaf({ size: { width: 1200, height: 800 } });
      await b.sleep(700);
      await leaf.setViewState({ type: b.DASHBOARD, state: { file: path }, active: true });
      await b.until(() => b.rows(leaf).length > 0);
      if (leaf.view.containerEl.win === window) throw new Error('No separate window opened');
      window.benchPopout = leaf;
    }, paths.current);

    const splitter = await page(async (b) => {
      const { containerEl } = window.benchPopout.view;
      const { win, doc } = containerEl;
      const side = containerEl.querySelector('.budget-flow-sidebar');
      const handle = containerEl.querySelector('.budget-pane-splitter');
      const box = handle.getBoundingClientRect();
      const send = (target, type, x) => target.dispatchEvent(new win.PointerEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: box.top + 50,
        pointerId: 1, button: 0, buttons: 1, isPrimary: true, pointerType: 'mouse'
      }));
      const before = side.getBoundingClientRect().width;
      send(handle, 'pointerdown', box.left);
      await b.sleep(80);
      send(doc, 'pointermove', box.left - 100);
      await b.sleep(80);
      const resizing = [document, doc].map(({ body }) => body.classList.contains('budget-resizing-splitter'));
      const moved = side.getBoundingClientRect().width - before;
      send(doc, 'pointerup', box.left - 100);
      // Frees the splitter if the plugin listened to the wrong window.
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: box.left }));
      await b.sleep(80);
      return { moved, resizing };
    });
    await expect('The splitter follows the pointer', true, Math.abs(splitter.moved - 100) < 15);
    await expect('The resize style is on the own window, not on the main one', { main: false, own: true },
      { main: splitter.resizing[0], own: splitter.resizing[1] });

    await expect('A click outside the row deselects it', { afterClick: 1, afterClickOutside: 0 }, () => page(async (b) => {
      const { containerEl } = window.benchPopout.view;
      const selected = () => containerEl.querySelectorAll('.row-focused').length;
      containerEl.querySelectorAll('.budget-item')[1].click();
      await b.until(() => selected() === 1, 500);
      const afterClick = selected();
      containerEl.querySelector('.budget-header')
        .dispatchEvent(new containerEl.win.PointerEvent('pointerdown', { bubbles: true }));
      await b.until(() => selected() === 0, 500);
      return { afterClick, afterClickOutside: selected() };
    }));

    await expect('A window 500 px wide gets the phone layout', true, () => page(async (b) => {
      const { containerEl } = window.benchPopout.view;
      containerEl.win.resizeTo(500, 800);
      await b.until(() => containerEl.win.innerWidth <= 520);
      if (containerEl.win.innerWidth > 520) throw new Error(`The window is still ${containerEl.win.innerWidth} px wide`);
      await b.until(() => containerEl.querySelector('.mobile-layout'), 800);
      return Boolean(containerEl.querySelector('.mobile-layout'));
    }));
  }
};
