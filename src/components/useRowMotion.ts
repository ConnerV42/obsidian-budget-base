import { useLayoutEffect, useRef } from 'preact/hooks';
import type { RowElements } from './useRowDrag';

const GLIDE_MS = 150;
const FADE_MS = 100;
const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

interface Snapshot {
  tops: Map<number, number>;
  height: number;
  /** Copies of rows that are about to go, to fade them out. */
  leaving: { copy: HTMLElement; top: number; height: number }[];
}

interface RowMotionOptions {
  ids: number[];
  rows: RowElements;
  getContainer: () => HTMLElement | null;
  getGhosts: () => HTMLElement | null;
  /** What is under the rows. It follows when the list gets shorter or longer. */
  getFooter: () => HTMLElement | null;
  /** Called with the new order in place, before the new positions are read. */
  onNewOrder: (change: { appeared: number[] }) => void;
}

const canAnimate = (element: Element): boolean =>
  typeof element.animate === 'function'
  && !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/**
 * When rows change places, each one glides from where it was on screen to its
 * new place. That covers a drop, a delete, undo and a sort.
 */
export function useRowMotion({
  ids, rows, getContainer, getGhosts, getFooter, onNewOrder
}: RowMotionOptions) {
  const shownIdsRef = useRef<number[]>([]);
  const glidesRef = useRef(new Map<HTMLElement, Animation>());

  const topOf = (element: HTMLElement, container: HTMLElement) =>
    element.getBoundingClientRect().top - container.getBoundingClientRect().top;

  const takeSnapshot = (): Snapshot => {
    const container = getContainer();
    const snapshot: Snapshot = { tops: new Map(), height: container?.offsetHeight ?? 0, leaving: [] };
    if (!container) return snapshot;
    shownIdsRef.current.forEach((id) => {
      const row = rows.get(id);
      if (!row) return;
      const top = topOf(row, container);
      snapshot.tops.set(id, top);
      if (!ids.includes(id)) {
        snapshot.leaving.push({ copy: row.cloneNode(true) as HTMLElement, top, height: row.offsetHeight });
      }
    });
    return snapshot;
  };

  const glide = (element: HTMLElement, distance: number) => {
    if (Math.abs(distance) < 1 || !canAnimate(element)) return;
    const animation = element.animate(
      [{ translate: `0 ${distance}px` }, { translate: '0 0' }],
      { duration: GLIDE_MS, easing: EASING }
    );
    glidesRef.current.set(element, animation);
    animation.onfinish = () => glidesRef.current.delete(element);
  };

  const fadeOut = ({ copy, top, height }: Snapshot['leaving'][number]) => {
    const ghosts = getGhosts();
    if (!ghosts || !canAnimate(ghosts)) return;
    copy.style.cssText += `;position:absolute;left:0;right:0;top:${top}px;height:${height}px;translate:none`;
    ghosts.appendChild(copy);
    const animation = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out' });
    animation.onfinish = () => copy.remove();
    animation.oncancel = () => copy.remove();
  };

  const shown = shownIdsRef.current;
  const isNewOrder = shown.length > 0 && (shown.length !== ids.length || shown.some((id, i) => id !== ids[i]));
  // Here the page still shows the old order.
  const before = isNewOrder ? takeSnapshot() : null;

  useLayoutEffect(() => {
    shownIdsRef.current = ids;
    const container = getContainer();
    if (!before || !container) return;

    glidesRef.current.forEach((animation) => animation.cancel());
    glidesRef.current.clear();
    onNewOrder({ appeared: ids.filter((id) => !before.tops.has(id)) });

    const moves = ids.map((id): [HTMLElement | undefined, number] => {
      const row = rows.get(id);
      const from = before.tops.get(id);
      return [row, row && from !== undefined ? from - topOf(row, container) : 0];
    });
    const footerMove = before.height - container.offsetHeight;
    moves.forEach(([row, distance]) => { if (row) glide(row, distance); });
    const footer = getFooter();
    if (footer) glide(footer, footerMove);
    before.leaving.forEach(fadeOut);
  });

  /** For a row that goes back to its own place: nothing in the list changes. */
  const glideFrom = (change: () => void) => {
    const container = getContainer();
    if (!container) return change();
    const from = new Map(ids.map((id) => [id, rows.has(id) ? topOf(rows.get(id) as HTMLElement, container) : 0]));
    change();
    ids.forEach((id) => {
      const row = rows.get(id);
      if (row) glide(row, (from.get(id) ?? 0) - topOf(row, container));
    });
  };

  return { glideFrom };
}
