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

  const matchBy = (isMatch: (previous: BudgetItem, item: BudgetItem) => boolean) => {
    items.forEach((item, index) => {
      if (ids[index] !== undefined) return;
      const match = previousItems.findIndex((previous, i) => free.has(previousIds[i]) && isMatch(previous, item));
      if (match === -1) return;
      ids[index] = previousIds[match];
      free.delete(previousIds[match]);
    });
  };

  matchBy((previous, item) => previous === item);
  matchBy(isSameContent);

  return ids.map((id, index) => {
    if (id !== undefined) return id;
    const samePlace = previousIds[index];
    if (samePlace !== undefined && free.delete(samePlace)) return samePlace;
    return createId();
  });
}
