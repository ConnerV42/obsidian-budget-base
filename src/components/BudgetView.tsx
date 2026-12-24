import { h } from 'preact';
import type { CSSProperties, TargetedKeyboardEvent, TargetedPointerEvent, TargetedTouchEvent } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  BudgetData,
  BudgetItem,
  BudgetItemField,
  CompensationData,
  calculateTotals,
  normalizeAccount
} from '../parser';
import { ItemSortOption, sortBudgetData } from '../sorting';
import { BudgetBill, hasBills, setItemBills } from '../bills';
import { BudgetHeader } from './BudgetHeader';
import { ItemList } from './ItemList';
import { AllocationPieChart } from './AllocationPieChart';
import type { ChartGroupBy } from '../chartGroups';
import { UndoBar, useUndoNotice } from './UndoBar';
import { EMPTY_UNDO_STATE, UndoState } from '../undo';
import { normalizeTag, normalizeTagColorMap } from '../tagUtils';
import { BudgetConflictState, BudgetUpdateOptions, ConflictResolutionStrategy } from '../services/budgetPersistence';
import {
  applyComputedIncome,
  cloneCompensation,
  computeCompensation,
  createStarterCompensationZero
} from '../compensation';
import {
  calculatePinchScale,
  distanceBetweenPoints,
  normalizeMobileUiScale
} from '../mobileUiScale';

interface BudgetViewProps {
  data: BudgetData;
  onUpdate: (update: BudgetData | ((prev: BudgetData) => BudgetData), options?: BudgetUpdateOptions) => void;
  mobileUiScale: number;
  onMobileUiScaleChange: (scale: number) => void;
  conflictState?: BudgetConflictState | null;
  onResolveConflict?: (strategy: ConflictResolutionStrategy) => Promise<void> | void;
  undoState?: UndoState;
  onUndo?: (stepId: number) => void;
  onRedo?: (stepId: number) => void;
  /** The window that shows this view. It can be a pop-out window. */
  hostWindow?: Window;
  /** Goes up by one when a command or a link asks for the add card. */
  addItemRequest?: number;
}

type MobilePanel = 'list' | 'chart';

const MOBILE_LAYOUT_QUERY = '(max-width: 768px), (pointer: coarse)';
const DEFAULT_SPLIT_RATIO = 0.34;
const MIN_SPLIT_RATIO = 0.22;
const MAX_SPLIT_RATIO = 0.55;
const DEFAULT_CHART_SIZE = 240;
const MIN_CHART_SIZE = 180;
const MAX_CHART_SIZE = 440;
const CHART_WIDTH_OFFSET = 8;
const SPLITTER_STEP = 0.01;
const SPLITTER_STEP_LARGE = 0.03;
const MOBILE_SCALE_EPSILON = 0.005;
// Each new scale lays out the whole page again, and a smaller step cannot be seen.
const PINCH_STEP = 0.02;
const YEAR_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR_MONTH_DAY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

interface YearMonthToken {
  year: number;
  month: number;
}

interface IsoDateToken extends YearMonthToken {
  day: number;
}

const parseYearMonthToken = (value: string): YearMonthToken | null => {
  const match = value.trim().match(YEAR_MONTH_PATTERN);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2])
  };
};

const parseIsoDateToken = (value: string): IsoDateToken | null => {
  const match = value.trim().match(YEAR_MONTH_DAY_PATTERN);
  if (!match) return null;

  const token: IsoDateToken = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3])
  };
  const date = new Date(token.year, token.month - 1, token.day);
  if (
    date.getFullYear() !== token.year
    || date.getMonth() !== token.month - 1
    || date.getDate() !== token.day
  ) {
    return null;
  }

  return token;
};

const formatIsoDate = (token: IsoDateToken): string =>
  `${token.year}-${String(token.month).padStart(2, '0')}-${String(token.day).padStart(2, '0')}`;

const getDaysInMonth = (year: number, month: number): number => {
  return new Date(year, month, 0).getDate();
};

export const alignPaycheckDateToMonth = (paycheckDate: string | undefined, month: string): string | undefined => {
  if (!paycheckDate) return undefined;
  const paycheckToken = parseIsoDateToken(paycheckDate);
  const monthToken = parseYearMonthToken(month);
  if (!paycheckToken || !monthToken) return undefined;

  const day = Math.min(paycheckToken.day, getDaysInMonth(monthToken.year, monthToken.month));
  return formatIsoDate({
    year: monthToken.year,
    month: monthToken.month,
    day
  });
};

/**
 * Return a copy of the item with one field changed.
 * An empty account removes the `account` key, so it is never stored as ''.
 */
export const applyItemFieldUpdate = (
  item: BudgetItem,
  field: BudgetItemField,
  value: string | number
): BudgetItem => {
  const next = { ...item };

  if (field === 'amount') {
    // With bills the amount is calculated, so it cannot be typed over.
    if (hasBills(item)) return item;
    next.amount = typeof value === 'number' ? value : parseFloat(String(value)) || 0;
  } else if (field === 'name') {
    next.name = String(value);
  } else if (field === 'tag') {
    next.tag = String(value);
  } else if (field === 'account') {
    const account = normalizeAccount(String(value));
    if (account) {
      next.account = account;
    } else {
      delete next.account;
    }
  }

  return next;
};

/** Build a new item; the `account` key is left out when no account is given. */
export const createBudgetItem = (
  tag: string,
  name: string,
  amount: number,
  account?: string,
  bills?: BudgetBill[]
): BudgetItem => {
  const normalizedAccount = normalizeAccount(account);
  const item: BudgetItem = normalizedAccount
    ? { tag, name, amount, account: normalizedAccount }
    : { tag, name, amount };
  return bills ? setItemBills(item, bills) : item;
};

export const monthFromIsoDate = (paycheckDate: string): string | null => {
  const token = parseIsoDateToken(paycheckDate);
  if (!token) return null;
  return `${token.year}-${String(token.month).padStart(2, '0')}`;
};

const clampSplitRatio = (ratio?: number): number => {
  const parsed = Number(ratio);
  if (!Number.isFinite(parsed)) return DEFAULT_SPLIT_RATIO;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, parsed));
};

const normalizeStoredSplitRatio = (ratio: number): number => Number(clampSplitRatio(ratio).toFixed(3));

const splitRatioEquals = (a: number | undefined, b: number): boolean =>
  a !== undefined && Math.abs(a - b) < 0.0005;

const clampChartSize = (size?: number): number => {
  const parsed = Number(size);
  if (!Number.isFinite(parsed)) return DEFAULT_CHART_SIZE;
  return Math.max(MIN_CHART_SIZE, Math.min(MAX_CHART_SIZE, Math.round(parsed)));
};

export function BudgetView({
  data,
  onUpdate: saveUpdate,
  mobileUiScale,
  onMobileUiScaleChange,
  conflictState = null,
  onResolveConflict,
  undoState = EMPTY_UNDO_STATE,
  onUndo,
  onRedo,
  hostWindow = window,
  addItemRequest = 0
}: BudgetViewProps) {
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('list');
  const [isMobileLayout, setIsMobileLayout] = useState<boolean>(() => {
    if (typeof hostWindow.matchMedia !== 'function') {
      return false;
    }
    return hostWindow.matchMedia(MOBILE_LAYOUT_QUERY).matches;
  });
  // Held here because the phone layout unmounts the chart while the list shows.
  const [chartGroupBy, setChartGroupBy] = useState<ChartGroupBy>('tag');
  const [splitRatio, setSplitRatio] = useState<number>(() => clampSplitRatio(data.layout?.splitRatio));
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);
  const [chartPaneWidth, setChartPaneWidth] = useState(0);
  const [isInspectOpen, setIsInspectOpen] = useState(false);
  const [activeConflictAction, setActiveConflictAction] = useState<ConflictResolutionStrategy | null>(null);
  const [mobileScale, setMobileScale] = useState(() => normalizeMobileUiScale(mobileUiScale));

  const undoNotice = useUndoNotice({ state: undoState, showEveryChange: isMobileLayout, onUndo, onRedo });
  // The add card shows the notice for its own items, where the bar would cover it.
  const lastChangeIsAddRef = useRef(false);

  const onUpdate: BudgetViewProps['onUpdate'] = (update) => {
    lastChangeIsAddRef.current = false;
    saveUpdate(update);
  };

  const flowBodyRef = useRef<HTMLDivElement>(null);
  const chartPaneRef = useRef<HTMLDivElement>(null);
  const splitRatioRef = useRef(splitRatio);
  const mobileScaleRef = useRef(mobileScale);
  const persistedMobileScaleRef = useRef(normalizeMobileUiScale(mobileUiScale));
  const listScrollTopRef = useRef(0);
  const pinchStateRef = useRef<{ active: boolean; startDistance: number; startScale: number }>({
    active: false,
    startDistance: 0,
    startScale: mobileScale
  });

  const hasPersistedCompensation = Boolean(data.compensation);
  const effectiveCompensation = data.compensation
    ? cloneCompensation(data.compensation)
    : createStarterCompensationZero();
  const compensationComputation = computeCompensation(effectiveCompensation);
  const totals = calculateTotals({
    ...data,
    income: compensationComputation.takeHome
  });
  const allocationsLocked = !hasPersistedCompensation;
  const flattenItems = (budgetData: BudgetData): BudgetItem[] =>
    budgetData.categories.flatMap(cat => cat.items);
  const normalizedTagColors = normalizeTagColorMap(data.tagColors);

  // Flatten all items from all categories into one list
  const allItems: BudgetItem[] = flattenItems(data);

  const chartSize = clampChartSize(chartPaneWidth > 0 ? chartPaneWidth - CHART_WIDTH_OFFSET : undefined);
  const allocatedPercent = totals.income > 0 ? (totals.totalAllocated / totals.income) * 100 : 0;
  const chartToggleProgress = Math.max(0, Math.min(allocatedPercent, 100));

  const handleCompensationChange = (update: (prev: CompensationData) => CompensationData) => {
    onUpdate((prev) => {
      const baseCompensation = prev.compensation
        ? cloneCompensation(prev.compensation)
        : createStarterCompensationZero();
      const nextCompensation = update(baseCompensation);
      return applyComputedIncome(prev, nextCompensation);
    });
  };

  const persistSplitRatio = (ratio: number) => {
    const normalized = normalizeStoredSplitRatio(ratio);
    onUpdate((prev) => {
      if (splitRatioEquals(prev.layout?.splitRatio, normalized)) return prev;
      return {
        ...prev,
        layout: {
          ...(prev.layout || {}),
          splitRatio: normalized
        }
      };
    });
  };

  const getSplitRatioFromClientX = (clientX: number): number => {
    const rect = flowBodyRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return splitRatioRef.current;
    }

    const ratio = (rect.right - clientX) / rect.width;
    return clampSplitRatio(ratio);
  };

  const getPinchDistance = (touches: TouchList): number | null => {
    if (touches.length < 2) return null;
    return distanceBetweenPoints(
      touches[0].clientX,
      touches[0].clientY,
      touches[1].clientX,
      touches[1].clientY
    );
  };

  const commitMobileScale = () => {
    if (!pinchStateRef.current.active) return;
    pinchStateRef.current.active = false;

    const normalized = normalizeMobileUiScale(mobileScaleRef.current);
    mobileScaleRef.current = normalized;
    setMobileScale(normalized);

    if (Math.abs(normalized - persistedMobileScaleRef.current) < MOBILE_SCALE_EPSILON) {
      return;
    }

    persistedMobileScaleRef.current = normalized;
    onMobileUiScaleChange(normalized);
  };

  const handleTouchStart = (event: TargetedTouchEvent<HTMLDivElement>) => {
    if (!isMobileLayout) return;

    const distance = getPinchDistance(event.touches);
    if (distance === null) return;

    pinchStateRef.current = {
      active: true,
      startDistance: distance,
      startScale: mobileScaleRef.current
    };
  };

  const handleTouchMove = (event: TargetedTouchEvent<HTMLDivElement>) => {
    if (!isMobileLayout || !pinchStateRef.current.active) return;

    const distance = getPinchDistance(event.touches);
    if (distance === null) return;

    event.preventDefault();

    const nextScale = calculatePinchScale(
      pinchStateRef.current.startScale,
      pinchStateRef.current.startDistance,
      distance
    );

    // The ref follows the fingers exactly, so the last scale is right to the end of the range.
    mobileScaleRef.current = nextScale;
    if (Math.abs(nextScale - mobileScale) >= PINCH_STEP) setMobileScale(nextScale);
  };

  const handleTouchEnd = (event: TargetedTouchEvent<HTMLDivElement>) => {
    if (event.touches.length >= 2) return;
    commitMobileScale();
  };

  const handleTouchCancel = () => {
    commitMobileScale();
  };

  useEffect(() => {
    if (typeof hostWindow.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = hostWindow.matchMedia(MOBILE_LAYOUT_QUERY);
    const syncLayoutMode = () => setIsMobileLayout(mediaQuery.matches);
    syncLayoutMode();
    mediaQuery.addEventListener('change', syncLayoutMode);
    return () => mediaQuery.removeEventListener('change', syncLayoutMode);
  }, []);

  // The add card is in the list, which the phone layout hides while the chart shows.
  const openedAddRequestRef = useRef(0);
  useEffect(() => {
    if (addItemRequest > 0) setMobilePanel('list');
  }, [addItemRequest]);

  useEffect(() => {
    setSplitRatio(clampSplitRatio(data.layout?.splitRatio));
  }, [data.layout?.splitRatio]);

  useEffect(() => {
    splitRatioRef.current = splitRatio;
  }, [splitRatio]);

  useEffect(() => {
    const normalized = normalizeMobileUiScale(mobileUiScale);
    persistedMobileScaleRef.current = normalized;
    mobileScaleRef.current = normalized;
    setMobileScale(normalized);
  }, [mobileUiScale]);

  // The chart opens at its top, and the list comes back where it was.
  useLayoutEffect(() => {
    if (!isMobileLayout) return;
    const scroller = getScroller();
    if (scroller) scroller.scrollTop = mobilePanel === 'chart' ? 0 : listScrollTopRef.current;
  }, [mobilePanel]);

  useEffect(() => {
    if (!isDraggingSplitter) return;

    const handlePointerMove = (event: PointerEvent) => {
      setSplitRatio(getSplitRatioFromClientX(event.clientX));
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const nextRatio = getSplitRatioFromClientX(event.clientX);
      setSplitRatio(nextRatio);
      setIsDraggingSplitter(false);
      persistSplitRatio(nextRatio);
    };

    const doc = hostWindow.document;
    doc.body.classList.add('budget-resizing-splitter');
    doc.addEventListener('pointermove', handlePointerMove);
    doc.addEventListener('pointerup', handlePointerEnd);
    doc.addEventListener('pointercancel', handlePointerEnd);

    return () => {
      doc.body.classList.remove('budget-resizing-splitter');
      doc.removeEventListener('pointermove', handlePointerMove);
      doc.removeEventListener('pointerup', handlePointerEnd);
      doc.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [isDraggingSplitter, data]);

  useEffect(() => {
    const element = chartPaneRef.current;
    if (!element) return;

    const syncWidth = () => {
      const rect = element.getBoundingClientRect();
      setChartPaneWidth(rect.width);
    };

    syncWidth();

    if (typeof ResizeObserver === 'undefined') {
      hostWindow.addEventListener('resize', syncWidth);
      return () => hostWindow.removeEventListener('resize', syncWidth);
    }

    const observer = new ResizeObserver(() => syncWidth());
    observer.observe(element);
    return () => observer.disconnect();
  }, [isMobileLayout, mobilePanel]);

  useEffect(() => {
    if (!conflictState) {
      setIsInspectOpen(false);
      setActiveConflictAction(null);
    }
  }, [conflictState]);

  useEffect(() => {
    if (isMobileLayout) return;
    if (!pinchStateRef.current.active) return;
    commitMobileScale();
  }, [isMobileLayout]);

  // When updating, we store everything in a single "Items" category
  const handleItemUpdate = (index: number, field: BudgetItemField, value: string | number) => {
    if (allocationsLocked) return;
    onUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = [...prevItems];
      const currentItem = newItems[index];
      if (!currentItem) return prev;

      newItems[index] = applyItemFieldUpdate(currentItem, field, value);
      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }]
      };
    });
  };

  const handleItemBillsChange = (index: number, update: (bills: BudgetBill[]) => BudgetBill[]) => {
    if (allocationsLocked) return;
    onUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const currentItem = prevItems[index];
      if (!currentItem) return prev;

      const prevBills = currentItem.bills ?? [];
      const nextBills = update(prevBills);
      if (nextBills === prevBills) return prev;

      return {
        ...prev,
        categories: [{
          name: 'Items',
          items: prevItems.map((item, i) => (i === index ? setItemBills(item, nextBills) : item))
        }]
      };
    });
  };

  const handleAddItem = (tag: string, name: string, amount: number, account?: string, bills?: BudgetBill[]) => {
    if (allocationsLocked) return;
    lastChangeIsAddRef.current = true;
    saveUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = [...prevItems, createBudgetItem(tag, name, amount, account, bills)];
      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }]
      };
    });
  };

  const handleDeleteItem = (index: number) => {
    if (allocationsLocked) return;
    onUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = prevItems.filter((_, i) => i !== index);
      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }]
      };
    });
  };

  const handleReorderItem = (fromIndex: number, toIndex: number) => {
    if (allocationsLocked) return;
    // Not through `onUpdate`: a move is no undo step, so the notice of the last step stays where it is.
    saveUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = [...prevItems];
      const [movedItem] = newItems.splice(fromIndex, 1);
      if (!movedItem) return prev;
      newItems.splice(toIndex, 0, movedItem);
      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }]
      };
    }, { movedRowTo: toIndex });
  };

  // A sort is a one-time reorder of the note, the same as the pane-menu sort.
  const handleSortItems = (sortBy: ItemSortOption) => {
    if (allocationsLocked) return;
    onUpdate((prev) => sortBudgetData(prev, sortBy));
  };

  const handlePaycheckDateUpdate = (nextPaycheckDate: string | undefined) => {
    onUpdate((prev) => {
      if (!nextPaycheckDate) {
        if (!prev.paycheckDate) {
          return prev;
        }
        return {
          ...prev,
          paycheckDate: undefined
        };
      }

      const nextMonth = monthFromIsoDate(nextPaycheckDate);
      if (!nextMonth) {
        return prev;
      }

      if (prev.paycheckDate === nextPaycheckDate && prev.month === nextMonth) {
        return prev;
      }

      return {
        ...prev,
        month: nextMonth,
        paycheckDate: nextPaycheckDate
      };
    });
  };

  const getScroller = () => flowBodyRef.current?.closest('.budgetbase-dashboard-content');

  const handleMobilePanelToggle = () => {
    if (mobilePanel === 'list') listScrollTopRef.current = getScroller()?.scrollTop ?? 0;
    setMobilePanel(prev => (prev === 'list' ? 'chart' : 'list'));
  };

  const handleTagColorChange = (tag: string, color: string) => {
    if (allocationsLocked) return;
    const normalizedTag = normalizeTag(tag);
    onUpdate((prev) => ({
      ...prev,
      tagColors: {
        ...normalizeTagColorMap(prev.tagColors),
        [normalizedTag]: color
      }
    }));
  };

  const handleTagRename = (oldTag: string, newTag: string) => {
    if (allocationsLocked) return;
    const normalizedOld = normalizeTag(oldTag);
    const normalizedNew = normalizeTag(newTag);

    onUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = prevItems.map(item => {
        const normalizedItemTag = normalizeTag(item.tag);
        if (normalizedItemTag === normalizedOld) {
          return { ...item, tag: normalizedNew };
        }
        return item;
      });

      const newTagColors = normalizeTagColorMap(prev.tagColors);
      if (newTagColors[normalizedOld]) {
        newTagColors[normalizedNew] = newTagColors[normalizedOld];
        delete newTagColors[normalizedOld];
      }

      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }],
        tagColors: Object.keys(newTagColors).length > 0 ? newTagColors : undefined
      };
    });
  };

  const handleTagDelete = (tag: string) => {
    if (allocationsLocked) return;
    const normalizedTag = normalizeTag(tag);
    onUpdate((prev) => {
      const prevItems = flattenItems(prev);
      const newItems = prevItems.filter(item => {
        const normalizedItemTag = normalizeTag(item.tag);
        return normalizedItemTag !== normalizedTag;
      });

      const newTagColors = normalizeTagColorMap(prev.tagColors);
      delete newTagColors[normalizedTag];

      return {
        ...prev,
        categories: [{ name: 'Items', items: newItems }],
        tagColors: Object.keys(newTagColors).length > 0 ? newTagColors : undefined
      };
    });
  };

  const handleSplitterPointerDown = (event: TargetedPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    setIsDraggingSplitter(true);
  };

  const handleSplitterReset = () => {
    setSplitRatio(DEFAULT_SPLIT_RATIO);
    persistSplitRatio(DEFAULT_SPLIT_RATIO);
  };

  const handleResolveConflict = async (strategy: ConflictResolutionStrategy) => {
    if (!conflictState || !onResolveConflict || activeConflictAction) {
      return;
    }

    setActiveConflictAction(strategy);
    try {
      await onResolveConflict(strategy);
    } finally {
      setActiveConflictAction(null);
    }
  };

  const handleSplitterKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    let delta = 0;
    const step = event.shiftKey ? SPLITTER_STEP_LARGE : SPLITTER_STEP;

    if (event.key === 'ArrowLeft') {
      delta = step;
    } else if (event.key === 'ArrowRight') {
      delta = -step;
    }

    if (!delta) return;

    event.preventDefault();
    const nextRatio = clampSplitRatio(splitRatio + delta);
    setSplitRatio(nextRatio);
    persistSplitRatio(nextRatio);
  };

  const mainPaneStyle = !isMobileLayout
    ? { flexBasis: `${(1 - splitRatio) * 100}%` }
    : undefined;
  const sidebarPaneStyle = !isMobileLayout
    ? { flexBasis: `${splitRatio * 100}%` }
    : undefined;
  const mobileScaleStyle = isMobileLayout
    ? ({ '--budget-mobile-scale': String(mobileScale) } as CSSProperties)
    : undefined;
  const conflictDetectedAt = conflictState
    ? new Date(conflictState.detectedAt).toLocaleString()
    : '';

  return (
    <div
      className={`budget-flow ${isMobileLayout ? 'mobile-layout' : ''}`}
      style={mobileScaleStyle}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {conflictState && (
        <div className="budget-conflict-banner" role="alert">
          <div className="budget-conflict-banner-header">External change detected. Writes paused.</div>
          <div className="budget-conflict-banner-detail">
            Local edits are preserved until you resolve this conflict.
          </div>
          <div className="budget-conflict-banner-meta">
            {conflictState.remoteContentParsable
              ? `Remote content was parsed successfully at ${conflictDetectedAt}.`
              : `Remote content is not parseable as a budget at ${conflictDetectedAt}.`}
          </div>
          <div className="budget-conflict-actions">
            <button
              type="button"
              className="budget-conflict-btn primary"
              disabled={activeConflictAction !== null}
              onClick={() => { void handleResolveConflict('use-remote'); }}
            >
              {activeConflictAction === 'use-remote' ? 'Using Remote...' : 'Use Remote'}
            </button>
            <button
              type="button"
              className="budget-conflict-btn secondary"
              disabled={activeConflictAction !== null}
              onClick={() => { void handleResolveConflict('retry-local'); }}
            >
              {activeConflictAction === 'retry-local' ? 'Retrying...' : 'Retry Local'}
            </button>
            <button
              type="button"
              className="budget-conflict-btn tertiary"
              disabled={activeConflictAction !== null}
              onClick={() => setIsInspectOpen(prev => !prev)}
            >
              {isInspectOpen ? 'Hide Diff' : 'Open Diff'}
            </button>
          </div>
          {isInspectOpen && (
            <div className="budget-conflict-inspect-grid">
              <div className="budget-conflict-inspect-pane">
                <div className="budget-conflict-inspect-title">Local Pending Snapshot</div>
                <pre>{conflictState.pendingLocalSerialized}</pre>
              </div>
              <div className="budget-conflict-inspect-pane">
                <div className="budget-conflict-inspect-title">Remote Current Snapshot</div>
                <pre>{conflictState.latestRemoteContent}</pre>
              </div>
            </div>
          )}
        </div>
      )}
      <BudgetHeader
        month={data.month}
        paycheckDate={data.paycheckDate}
        takeHome={totals.income}
        allocated={totals.totalAllocated}
        unallocated={totals.unallocated}
        compensation={effectiveCompensation}
        compensationComputation={compensationComputation}
        isCompensationVirtual={!hasPersistedCompensation}
        onCompensationChange={handleCompensationChange}
        onPaycheckDateUpdate={handlePaycheckDateUpdate}
        compact={isMobileLayout}
        action={isMobileLayout && (
          <button
            type="button"
            className={`budget-chart-toggle ${mobilePanel === 'chart' ? 'chart-open' : ''}`}
            aria-label={mobilePanel === 'list' ? 'Show chart' : 'Show list'}
            style={{ '--budget-chart-toggle-progress': `${chartToggleProgress}%` }}
            onClick={handleMobilePanelToggle}
          >
            <span className="budget-chart-toggle-ring" aria-hidden="true">
              <span className="budget-chart-toggle-hole" />
            </span>
          </button>
        )}
      />

      <div
        ref={flowBodyRef}
        className={`budget-flow-body ${!isMobileLayout ? 'desktop-resizable' : ''}`}
      >
        {(!isMobileLayout || mobilePanel === 'list') && (
          <div className="budget-flow-main" style={mainPaneStyle}>
            <ItemList
              items={allItems}
              tagColors={normalizedTagColors}
              disabled={allocationsLocked}
              disabledMessage="Compensation is required before allocation editing. Set gross/tax/retirement above to initialize frontmatter."
              onItemUpdate={handleItemUpdate}
              onItemBillsChange={handleItemBillsChange}
              onAddItem={handleAddItem}
              onDeleteItem={handleDeleteItem}
              onReorderItem={handleReorderItem}
              onSortItems={handleSortItems}
              restoreCount={undoState.restoreCount}
              addUndoNotice={lastChangeIsAddRef.current ? undoNotice : null}
              addItemRequest={addItemRequest}
              openedAddRequestRef={openedAddRequestRef}
            />
          </div>
        )}

        {!isMobileLayout && (
          <div
            className={`budget-pane-splitter ${isDraggingSplitter ? 'dragging' : ''}`}
            role="separator"
            tabIndex={0}
            aria-label="Resize budget panes"
            aria-orientation="vertical"
            aria-valuemin={Math.round(MIN_SPLIT_RATIO * 100)}
            aria-valuemax={Math.round(MAX_SPLIT_RATIO * 100)}
            aria-valuenow={Math.round(splitRatio * 100)}
            onPointerDown={handleSplitterPointerDown}
            onKeyDown={handleSplitterKeyDown}
            onDblClick={handleSplitterReset}
          />
        )}

        {(!isMobileLayout || mobilePanel === 'chart') && (
          <div ref={chartPaneRef} className="budget-flow-sidebar" style={sidebarPaneStyle}>
            <div className="budget-flow-chart-sticky">
              <AllocationPieChart
                items={allItems}
                totals={totals}
                tagColors={normalizedTagColors}
                chartSize={chartSize}
                groupBy={chartGroupBy}
                onGroupByChange={setChartGroupBy}
                onTagColorChange={handleTagColorChange}
                onTagRename={handleTagRename}
                onTagDelete={handleTagDelete}
              />
            </div>
          </div>
        )}
      </div>

      <UndoBar notice={undoNotice} />
    </div>
  );
}
