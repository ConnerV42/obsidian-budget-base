import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { UndoState, getLatestStep } from '../undo';

const VISIBLE_MS = 8000;
const PRESS_MS = 1000;

interface UndoNoticeOptions {
  state: UndoState;
  /** Phones and tablets have no undo key, so there the notice follows every change. */
  showEveryChange: boolean;
  onUndo?: (stepId: number) => void;
  onRedo?: (stepId: number) => void;
}

/** Names the change that was just made, with the button that takes it back. */
export interface UndoNotice {
  label: string;
  buttonLabel: 'Undo' | 'Redo';
  onPointerDown: () => void;
  onClick: () => void;
}

export function useUndoNotice({ state, showEveryChange, onUndo, onRedo }: UndoNoticeOptions): UndoNotice | null {
  const latest = getLatestStep(state);
  const latestId = latest?.step.id ?? 0;
  // Changes from before this view opened do not bring the notice up.
  const seenIdRef = useRef(latestId);
  const [shownId, setShownId] = useState(0);

  useEffect(() => {
    if (!latest || latestId <= seenIdRef.current) return;
    seenIdRef.current = latestId;
    if (!latest.step.major && !showEveryChange && latest.action === 'undo') return;

    setShownId(latestId);
  }, [latestId]);

  useEffect(() => {
    if (!shownId) return;
    const timeout = window.setTimeout(() => setShownId(0), VISIBLE_MS);
    return () => window.clearTimeout(timeout);
  }, [shownId]);

  // Pressing the button ends an edit that is still open, and saving that edit is
  // a newer change. The notice must stay as it is until the click lands.
  const [pressed, setPressed] = useState<typeof latest>(null);

  useEffect(() => {
    if (!pressed) return;
    const timeout = window.setTimeout(() => setPressed(null), PRESS_MS);
    return () => window.clearTimeout(timeout);
  }, [pressed]);

  const visible = pressed ?? (latest && latestId === shownId ? latest : null);
  if (!visible) return null;

  const { step, action } = visible;
  return {
    label: action === 'undo' ? step.label : `Undone: ${step.label}`,
    buttonLabel: action === 'undo' ? 'Undo' : 'Redo',
    onPointerDown: () => setPressed(visible),
    onClick: () => {
      setPressed(null);
      (action === 'undo' ? onUndo : onRedo)?.(step.id);
    }
  };
}

export function UndoButton({ notice }: { notice: UndoNotice }) {
  return (
    <button
      type="button"
      className="budget-undo-btn"
      onPointerDown={notice.onPointerDown}
      onClick={notice.onClick}
    >
      {notice.buttonLabel}
    </button>
  );
}

/** Floats over the bottom of the view. */
export function UndoBar({ notice }: { notice: UndoNotice | null }) {
  return (
    <div className="budget-undo-dock">
      <div className={`budget-undo-bar ${notice ? 'visible' : ''}`}>
        <span className="budget-undo-label" role="status">{notice?.label}</span>
        {notice && <UndoButton notice={notice} />}
      </div>
    </div>
  );
}
