import { useRef } from 'preact/hooks';
import { matchRowIds } from '../matchRowIds';
import type { BudgetItem } from '../parser';

interface RowIds {
  ids: number[];
  /** The id the next new row gets, so it can be selected before it is there. */
  nextId: number;
}

export function useRowIds(items: BudgetItem[]): RowIds {
  const ref = useRef<{ items: BudgetItem[]; ids: number[]; nextId: number }>({ items: [], ids: [], nextId: 1 });
  const state = ref.current;

  const isSameList = state.items.length === items.length && state.items.every((item, i) => item === items[i]);
  if (!isSameList) {
    state.ids = matchRowIds(state.items, state.ids, items, () => state.nextId++);
    state.items = items;
  }

  return { ids: state.ids, nextId: state.nextId };
}
