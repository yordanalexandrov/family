import { describe, expect, it } from 'vitest';
import { extraBatches, extraServings } from './extras.js';

const rice = { kind: 'side', servings: 4 } as const;
const chimichurri = { kind: 'sauce', servings: 6 } as const;

describe('extraBatches', () => {
  it('a preparation without a chosen number is in as many whole batches as make the meal’s servings', () => {
    expect(extraBatches(chimichurri, null, 2)).toEqual({
      count: 1,
      chosen: false,
    });
    expect(extraBatches(chimichurri, null, 6)).toEqual({
      count: 1,
      chosen: false,
    });
    expect(extraBatches(chimichurri, null, 7)).toEqual({
      count: 2,
      chosen: false,
    });
  });

  it('a chosen number stays whatever the servings', () => {
    expect(extraBatches(chimichurri, 3, 2)).toEqual({ count: 3, chosen: true });
    expect(extraBatches(chimichurri, 1, 20)).toEqual({
      count: 1,
      chosen: true,
    });
  });

  it('a meal for nobody wants no batch by itself', () => {
    expect(extraBatches(chimichurri, null, 0)).toEqual({
      count: 0,
      chosen: false,
    });
  });

  it('only a preparation has batches: a side and a dish have none', () => {
    expect(extraBatches(rice, null, 8)).toBeNull();
    expect(extraBatches({ kind: 'dish', servings: 2 }, 2, 8)).toBeNull();
    for (const kind of ['sauce', 'marinade', 'spice_mix', 'other'] as const) {
      expect(extraBatches({ kind, servings: 1 }, null, 2)?.count).toBe(2);
    }
  });
});

describe('extraServings', () => {
  it('a side is made for the meal’s servings', () => {
    expect(extraServings({ ...rice, batches: null }, 2)).toBe(2);
    expect(extraServings({ ...rice, batches: null }, 9)).toBe(9);
  });

  it('a preparation is made in whole batches of its own servings', () => {
    const batches = { count: 2, chosen: true };
    expect(extraServings({ ...chimichurri, batches }, 4)).toBe(12);
  });

  it('nothing is made for a meal for nobody, also with chosen batches', () => {
    const batches = { count: 2, chosen: true };
    expect(extraServings({ ...chimichurri, batches }, 0)).toBe(0);
    expect(extraServings({ ...rice, batches: null }, 0)).toBe(0);
  });
});
