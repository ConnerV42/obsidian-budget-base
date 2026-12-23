import { describe, expect, it } from 'vitest';
import { getDropIndex, getDropTop, limitOffset } from './useRowDrag';

// The third row is taller, like a selected row or one with an open bill sheet.
const HEIGHTS = [40, 40, 100, 40];
const TOPS = [0, 40, 80, 180];

describe('row drag positions', () => {
  it('takes the place of a row once it covers half of it', () => {
    expect(getDropIndex(TOPS, HEIGHTS, 0, 0)).toBe(0);
    expect(getDropIndex(TOPS, HEIGHTS, 0, 19)).toBe(0);
    expect(getDropIndex(TOPS, HEIGHTS, 0, 21)).toBe(1);
    expect(getDropIndex(TOPS, HEIGHTS, 0, 89)).toBe(1);
    expect(getDropIndex(TOPS, HEIGHTS, 0, 91)).toBe(2);
    expect(getDropIndex(TOPS, HEIGHTS, 3, -49)).toBe(3);
    expect(getDropIndex(TOPS, HEIGHTS, 3, -51)).toBe(2);
  });

  it('stays inside the list', () => {
    expect(getDropIndex(TOPS, HEIGHTS, 1, -900)).toBe(0);
    expect(getDropIndex(TOPS, HEIGHTS, 1, 900)).toBe(3);
  });

  it('finds the free place under rows of other heights', () => {
    expect(getDropTop(TOPS, HEIGHTS, 0, 0)).toBe(0);
    expect(getDropTop(TOPS, HEIGHTS, 0, 2)).toBe(140);
    expect(getDropTop(TOPS, HEIGHTS, 3, 2)).toBe(80);
  });

  it('follows more slowly past the ends', () => {
    expect(limitOffset(10, -40, 60)).toBe(10);
    expect(limitOffset(-90, -40, 60)).toBe(-50);
    expect(limitOffset(110, -40, 60)).toBe(70);
  });
});
