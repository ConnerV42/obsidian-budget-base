import type { BudgetItem } from './parser';

const isSameContent = (a: BudgetItem, b: BudgetItem): boolean =>
  a.name === b.name && a.tag === b.tag && a.account === b.account && a.amount === b.amount;

/**
 * Give every row an id that stays with it when it moves or is edited.
 *
 * Objects cannot do that alone: the note is read again after each save, and
 * then every item is a new object. So a row is matched by object, then by
 * content, and an edited row by its place.
 */
export function matchRowIds(
  previousItems: BudgetItem[],
  previousIds: number[],
  items: BudgetItem[],
  createId: () => number
): number[] {
  const free = new Set(previousIds);
  const ids: (number | undefined)[] = items.map(() => undefined);

  // This runs for every kept undo step when a row is moved, so it must not search the
  // whole list for each row. The same object is looked up.
  const idByItem = new Map<BudgetItem, number>();
  previousItems.forEach((item, i) => { if (!idByItem.has(item)) idByItem.set(item, previousIds[i]); });
  items.forEach((item, index) => {
    const id = idByItem.get(item);
    if (id !== undefined && free.delete(id)) ids[index] = id;
  });

  // Most lists have the same order, so a search by content starts at the first free row.
  let firstFree = 0;
  items.forEach((item, index) => {
    if (ids[index] !== undefined) return;
    while (firstFree < previousIds.length && !free.has(previousIds[firstFree])) firstFree += 1;
    for (let i = firstFree; i < previousIds.length; i += 1) {
      if (!free.has(previousIds[i]) || !isSameContent(previousItems[i], item)) continue;
      ids[index] = previousIds[i];
      free.delete(previousIds[i]);
      return;
    }
  });

  return ids.map((id, index) => {
    if (id !== undefined) return id;
    const samePlace = previousIds[index];
    if (samePlace !== undefined && free.delete(samePlace)) return samePlace;
    return createId();
  });
}
