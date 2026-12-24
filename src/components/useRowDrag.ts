import { useEffect, useRef, useState } from 'preact/hooks';
import { blurInside } from './domFocus';

/** A finger that rests this long on a row picks it up. Not below 200 ms: until then Obsidian can start a swipe. */
const HOLD_MS = 220;
/** Further than this, and it is not a tap. */
const MOVE_TOLERANCE_PX = 7;
/** How far a row can be pulled past the ends of the list. */
const OVERPULL = 0.2;
const SCROLL_EDGE_PX = 56;
const SCROLL_MAX_STEP_PX = 14;
/** The Obsidian toolbar covers the bottom of the view on a phone. */
const MOBILE_TOOLBAR_PX = 72;
/** When the new order never arrives (a write that was refused), the row goes back. */
const LANDING_TIMEOUT_MS = 600;
const SKIP_CLICK_MS = 300;

/** Presses on these do their own thing. */
const NOT_DRAGGABLE = 'input, select, textarea, .budget-item-delete, .budget-account-suggest, .budget-bill-sheet';

export type RowElements = Map<number, HTMLElement>;

interface RowDragOptions {
  ids: number[];
  rows: RowElements;
  getContainer: () => HTMLElement | null;
  disabled: boolean;
  onMove: (fromIndex: number, toIndex: number) => void;
  /** The row was let go where it started. Its element still has the drag styles. */
  onReturn: (id: number) => void;
}

interface Press {
  phase: 'pressed';
  id: number;
  isTouch: boolean;
  x: number;
  y: number;
  lastY: number;
}

interface Drag {
  phase: 'dragging' | 'landing';
  id: number;
  order: number[];
  tops: number[];
  heights: number[];
  from: number;
  to: number;
  startY: number;
  lastY: number;
  startScroll: number;
}

/**
 * Where a row lands: it takes the place of each row that it covers by half.
 * `offset` is how far it was moved from its own place.
 */
export function getDropIndex(tops: number[], heights: number[], from: number, offset: number): number {
  const top = tops[from] + offset;
  const bottom = top + heights[from];
  const middle = (i: number) => tops[i] + heights[i] / 2;

  let to = from;
  while (to + 1 < tops.length && bottom > middle(to + 1)) to += 1;
  if (to !== from) return to;
  while (to - 1 >= 0 && top < middle(to - 1)) to -= 1;
  return to;
}

/** The top of the free place while the row at `from` is over `to`. */
export function getDropTop(tops: number[], heights: number[], from: number, to: number): number {
  return to > from ? tops[to] + heights[to] - heights[from] : tops[to];
}

/** Past the ends of the list the row follows more slowly. */
export function limitOffset(offset: number, min: number, max: number): number {
  if (offset < min) return min + (offset - min) * OVERPULL;
  if (offset > max) return max + (offset - max) * OVERPULL;
  return offset;
}

/**
 * Press, hold and drag for the rows, for mouse and touch. While a row moves,
 * only `translate` changes. The order is saved once, when the row is let go.
 */
export function useRowDrag(options: RowDragOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [pressedId, setPressedId] = useState<number | null>(null);
  const [draggedId, setDraggedId] = useState<number | null>(null);

  const actionRef = useRef<Press | Drag | null>(null);
  const detachRef = useRef<() => void>(() => {});
  const timersRef = useRef<{ hold?: number; landing?: number; cancelFrame?: () => void }>({});
  const skipClickRef = useRef(false);
  const skipClickTimerRef = useRef<number | undefined>(undefined);

  const getScroller = () => optionsRef.current.getContainer()?.closest('.budgetbase-dashboard-content') ?? null;

  // The frames come from the window that shows the rows. The main window has none while it is covered.
  const requestScrollFrame = () => {
    const win = optionsRef.current.getContainer()?.ownerDocument.defaultView ?? window;
    const frame = win.requestAnimationFrame(scrollAtEdge);
    timersRef.current.cancelFrame = () => win.cancelAnimationFrame(frame);
  };

  const stopTimers = () => {
    const { hold, landing, cancelFrame } = timersRef.current;
    window.clearTimeout(hold);
    window.clearTimeout(landing);
    cancelFrame?.();
    timersRef.current = {};
  };

  /** End every action and take the drag styles off. Gives back the id of a row that was just let go. */
  const release = (): number | null => {
    const action = actionRef.current;
    stopTimers();
    detachRef.current();
    actionRef.current = null;
    setPressedId(null);
    setDraggedId(null);
    if (!action || action.phase === 'pressed') return null;

    const { rows, getContainer } = optionsRef.current;
    const container = getContainer();
    container?.classList.replace('is-dragging', 'is-released');
    rows.forEach((row) => { row.style.translate = ''; });
    // Read the layout without transitions, so the rows do not glide back from where they were.
    void container?.offsetHeight;
    container?.classList.remove('is-released');
    return action.phase === 'landing' ? action.id : null;
  };

  const moveTo = (y: number) => {
    const drag = actionRef.current;
    if (!drag || drag.phase !== 'dragging') return;
    const { rows, getContainer } = optionsRef.current;
    const { order, tops, heights, from } = drag;
    const last = order.length - 1;
    drag.lastY = y;

    const scrolled = (getScroller()?.scrollTop ?? 0) - drag.startScroll;
    const offset = limitOffset(
      y - drag.startY + scrolled,
      tops[0] - tops[from],
      tops[last] + heights[last] - heights[from] - tops[from]
    );
    const row = rows.get(drag.id);
    if (row) row.style.translate = `0 ${offset}px`;

    const to = getDropIndex(tops, heights, from, offset);
    if (to === drag.to) return;
    drag.to = to;
    order.forEach((id, i) => {
      const other = rows.get(id);
      if (!other || i === from) return;
      const shift = i > from && i <= to ? -heights[from] : i < from && i >= to ? heights[from] : 0;
      other.style.translate = shift ? `0 ${shift}px` : '';
    });
    getContainer()?.style.setProperty('--budget-drop-top', `${getDropTop(tops, heights, from, to)}px`);
  };

  /** Scrolls the view while a row is held near its top or bottom edge. */
  const scrollAtEdge = () => {
    const drag = actionRef.current;
    const scroller = getScroller();
    const container = optionsRef.current.getContainer();
    if (!drag || drag.phase !== 'dragging') return;

    if (scroller && container) {
      const view = scroller.getBoundingClientRect();
      const list = container.getBoundingClientRect();
      const pinned = container.closest('.mobile-layout')?.querySelector('.budget-header-top')?.getBoundingClientRect();
      const top = Math.max(view.top, pinned?.bottom ?? view.top);
      const bottom = view.bottom - (pinned ? MOBILE_TOOLBAR_PX : 0);

      // Only in the direction of the drag, so a row picked up near an edge stays put.
      let step = 0;
      if (drag.lastY < drag.startY && list.top < top) step = Math.min(0, drag.lastY - (top + SCROLL_EDGE_PX));
      if (drag.lastY > drag.startY && list.bottom > bottom) step = Math.max(0, drag.lastY - (bottom - SCROLL_EDGE_PX));
      if (step) {
        scroller.scrollTop += Math.max(-SCROLL_MAX_STEP_PX, Math.min(SCROLL_MAX_STEP_PX, step / 4));
        moveTo(drag.lastY);
      }
    }
    requestScrollFrame();
  };

  const pickUp = (id: number, y: number, isTouch: boolean) => {
    const { ids, rows, getContainer } = optionsRef.current;
    const container = getContainer();
    const from = ids.indexOf(id);
    if (!container || from === -1) return release();

    stopTimers();
    // Saves an edit that is still open.
    blurInside(container);

    // Every position is read once. `offsetTop` is not affected by a row that still glides.
    const tops = ids.map((rowId) => rows.get(rowId)?.offsetTop ?? 0);
    const heights = ids.map((rowId) => rows.get(rowId)?.offsetHeight ?? 0);
    actionRef.current = {
      phase: 'dragging', id, order: ids, tops, heights, from, to: from,
      startY: y, lastY: y, startScroll: getScroller()?.scrollTop ?? 0
    };
    container.style.setProperty('--budget-drop-top', `${tops[from]}px`);
    container.style.setProperty('--budget-drop-height', `${heights[from]}px`);
    // The mark must not glide over from the last drop.
    void container.offsetHeight;
    container.classList.add('is-dragging');
    // The timer of the last drop must not end this one early.
    window.clearTimeout(skipClickTimerRef.current);
    skipClickRef.current = true;
    setPressedId(null);
    setDraggedId(id);
    // Obsidian turns this into a haptic tap on an iPhone.
    if (isTouch) navigator.vibrate?.(100);
    requestScrollFrame();
  };

  const letGo = (isDrop: boolean) => {
    const drag = actionRef.current;
    if (!drag || drag.phase !== 'dragging') {
      release();
      return;
    }
    stopTimers();
    detachRef.current();
    drag.phase = 'landing';
    // The click of this press comes right after it. A later one is a new click.
    skipClickTimerRef.current = window.setTimeout(() => { skipClickRef.current = false; }, SKIP_CLICK_MS);

    const { ids, onMove, onReturn } = optionsRef.current;
    const isSameOrder = ids === drag.order || ids.join() === drag.order.join();
    if (!isDrop || drag.to === drag.from || !isSameOrder) {
      onReturn(drag.id);
      return;
    }
    // The styles stay until the list comes back in its new order: see `release`.
    timersRef.current.landing = window.setTimeout(() => onReturn(drag.id), LANDING_TIMEOUT_MS);
    onMove(drag.from, drag.to);
  };

  const handlePointerDown = (event: PointerEvent, id: number, isHandle: boolean) => {
    skipClickRef.current = false;
    if (actionRef.current) return;
    const target = event.target as Element;
    if (optionsRef.current.disabled || event.button !== 0 || event.isPrimary === false) return;
    if (!isHandle && target.closest(NOT_DRAGGABLE)) return;

    const isTouch = event.pointerType !== 'mouse';
    const doc = target.ownerDocument;
    const win = doc.defaultView ?? window;
    const pointerId = event.pointerId;

    const handleMove = (move: PointerEvent) => {
      const action = actionRef.current;
      if (!action || move.pointerId !== pointerId) return;
      if (action.phase === 'dragging') {
        moveTo(move.clientY);
        return;
      }
      if (action.phase !== 'pressed') return;
      action.lastY = move.clientY;
      if (Math.hypot(move.clientX - action.x, move.clientY - action.y) < MOVE_TOLERANCE_PX) return;
      if (action.isTouch) {
        release(); // The finger scrolls or swipes.
        return;
      }
      pickUp(id, action.y, false);
      moveTo(move.clientY);
    };
    const handleUp = (up: PointerEvent) => { if (up.pointerId === pointerId) letGo(true); };
    const handleCancel = (cancel: PointerEvent) => { if (cancel.pointerId === pointerId) letGo(false); };
    const handleBlur = () => letGo(false);
    // A second finger is a pinch, wherever it lands.
    const handleOther = (other: PointerEvent) => { if (other.pointerId !== pointerId) letGo(false); };

    doc.addEventListener('pointermove', handleMove);
    doc.addEventListener('pointerup', handleUp);
    doc.addEventListener('pointercancel', handleCancel);
    doc.addEventListener('pointerdown', handleOther, true);
    win.addEventListener('blur', handleBlur);
    detachRef.current = () => {
      doc.removeEventListener('pointermove', handleMove);
      doc.removeEventListener('pointerup', handleUp);
      doc.removeEventListener('pointercancel', handleCancel);
      doc.removeEventListener('pointerdown', handleOther, true);
      win.removeEventListener('blur', handleBlur);
      detachRef.current = () => {};
    };

    actionRef.current = { phase: 'pressed', id, isTouch, x: event.clientX, y: event.clientY, lastY: event.clientY };
    if (isHandle) {
      event.preventDefault();
      pickUp(id, event.clientY, isTouch);
      return;
    }
    // At once, not after a timer: some browsers hold timers back right after a touch.
    setPressedId(id);
    if (isTouch) {
      timersRef.current.hold = window.setTimeout(() => {
        const action = actionRef.current;
        if (action?.phase === 'pressed') pickUp(id, action.lastY, true);
      }, HOLD_MS);
    }
  };

  /** The click that ends a drag must not select or edit. */
  const handleClickCapture = (event: Event) => {
    if (!skipClickRef.current) return;
    skipClickRef.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  useEffect(() => {
    // The view must not scroll under a row that is held. Only a listener that is not passive can stop it.
    const container = optionsRef.current.getContainer();
    const handleTouchMove = (event: TouchEvent) => {
      if (actionRef.current?.phase === 'dragging' && event.cancelable) event.preventDefault();
    };
    container?.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      container?.removeEventListener('touchmove', handleTouchMove);
      stopTimers();
      window.clearTimeout(skipClickTimerRef.current);
      detachRef.current();
      actionRef.current = null;
    };
  }, []);

  return { pressedId, draggedId, handlePointerDown, handleClickCapture, release };
}
