// @vitest-environment jsdom
import { h } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { EMPTY_UNDO_STATE, UndoState } from '../undo';
import { isTypingInTextField } from '../views/textFieldFocus';
import { UndoBar, useUndoNotice } from './UndoBar';

const undoOf = (id: number, major = true): UndoState => ({
  undo: { id, label: `Change ${id}`, major },
  redo: null,
  restoreCount: 0
});

const Harness = (props: Parameters<typeof useUndoNotice>[0]) => <UndoBar notice={useUndoNotice(props)} />;

const setup = (initial: UndoState = EMPTY_UNDO_STATE, showEveryChange = false) => {
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  const bar = (state: UndoState) => (
    <Harness state={state} showEveryChange={showEveryChange} onUndo={onUndo} onRedo={onRedo} />
  );
  const view = render(bar(initial));
  return { onUndo, onRedo, show: (state: UndoState) => view.rerender(bar(state)) };
};

const button = (name: string) => screen.queryByRole('button', { name });

describe('UndoBar', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows a new change, undoes that step, then offers redo', () => {
    const { onUndo, onRedo, show } = setup();
    show(undoOf(1));
    expect(screen.getByRole('status').textContent).toBe('Change 1');
    fireEvent.click(button('Undo') as HTMLElement);
    expect(onUndo).toHaveBeenCalledWith(1);

    show({ undo: null, redo: { id: 2, label: 'Change 1', major: true }, restoreCount: 1 });
    expect(screen.getByRole('status').textContent).toBe('Undone: Change 1');
    fireEvent.click(button('Redo') as HTMLElement);
    expect(onRedo).toHaveBeenCalledWith(2);
  });

  it('goes away by itself, also when the undo state was empty for a moment', () => {
    const { show } = setup();
    show(undoOf(1));
    show(EMPTY_UNDO_STATE);
    expect(button('Undo')).toBeNull();
    show(undoOf(1));
    void act(() => { vi.advanceTimersByTime(8000); });
    expect(button('Undo')).toBeNull();
  });

  it('stays quiet about changes from before the view opened', () => {
    setup(undoOf(1));
    expect(button('Undo')).toBeNull();
  });

  it('shows small edits only where there is no undo key', () => {
    setup().show(undoOf(1, false));
    expect(button('Undo')).toBeNull();
    setup(EMPTY_UNDO_STATE, true).show(undoOf(2, false));
    expect(button('Undo')).not.toBeNull();
  });

  it('stays put while it is pressed, although an open edit is saved just before the click', () => {
    const { onUndo, show } = setup();
    show(undoOf(1));
    fireEvent.pointerDown(button('Undo') as HTMLElement);
    show(undoOf(2, false));
    fireEvent.click(button('Undo') as HTMLElement);
    expect(onUndo).toHaveBeenCalledWith(1);
    expect(button('Undo')).toBeNull();
  });

  it('closes when a small edit follows, so Undo never means another change', () => {
    const { show } = setup();
    show(undoOf(1));
    show(undoOf(2, false));
    expect(button('Undo')).toBeNull();
  });
});

describe('isTypingInTextField', () => {
  it('is true for text fields only', () => {
    const input = (type: string) => Object.assign(document.createElement('input'), { type });
    expect(isTypingInTextField(input('text'))).toBe(true);
    expect(isTypingInTextField(input('date'))).toBe(true);
    expect(isTypingInTextField(document.createElement('textarea'))).toBe(true);
    expect(isTypingInTextField(input('color'))).toBe(false);
    expect(isTypingInTextField(document.createElement('select'))).toBe(false);
    expect(isTypingInTextField(null)).toBe(false);
  });
});
