import { describe, expect, it } from 'vitest';
import type { BudgetItem } from './parser';
import { matchRowIds } from './matchRowIds';

const item = (name: string, amount = 100, tag = 'Bill'): BudgetItem => ({ name, amount, tag });
const copy = (items: BudgetItem[]) => items.map((it) => ({ ...it }));

const RENT = item('Rent', 500);
const POWER = item('Power');
const MUSIC = item('Music', 10);
const ITEMS = [RENT, POWER, MUSIC];

const match = (items: BudgetItem[], previous = ITEMS, ids = [1, 2, 3]) => {
  let next = 10;
  return matchRowIds(previous, ids, items, () => next++);
};

describe('matchRowIds', () => {
  it('keeps the id of a row that moved, also when the note was read again', () => {
    expect(match([MUSIC, RENT, POWER])).toEqual([3, 1, 2]);
    expect(match(copy([MUSIC, RENT, POWER]))).toEqual([3, 1, 2]);
  });

  it('keeps the id of a row that was edited in its place', () => {
    expect(match([RENT, item('Power and water', 120), MUSIC])).toEqual([1, 2, 3]);
    expect(match(copy([item('Rent', 510), POWER, MUSIC]))).toEqual([1, 2, 3]);
  });

  it('drops the id of a deleted row and gives a new row a new one', () => {
    expect(match(copy([RENT, MUSIC]))).toEqual([1, 3]);
    expect(match([...ITEMS, item('Gym')])).toEqual([1, 2, 3, 10]);
    expect(match([RENT, item('Gym'), POWER, MUSIC])).toEqual([1, 10, 2, 3]);
  });

  it('gives rows with the same content their own ids', () => {
    const twins = [POWER, item('Power'), RENT];
    expect(match(copy([RENT, twins[0], twins[1]]), twins)).toEqual([3, 1, 2]);
  });
});
