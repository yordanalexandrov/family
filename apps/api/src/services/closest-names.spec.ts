import { expect, it } from 'vitest';
import seed from '../db/seed/ingredients.json' with { type: 'json' };
import { closestNames } from './closest-names.js';

const NAMES = seed.ingredients.map(({ name }) => name);

it.each([
  // Another form of the same word.
  ['тиквички', 'тиквичка'],
  ['домати', 'домат'],
  ['яйца', 'яйце'],
  // A more exact or a more general name.
  ['кромид лук', 'лук'],
  ['пушен червен пипер', 'червен пипер'],
  ['олио', 'слънчогледово олио'],
  // A typo.
  ['босилик пресен', 'босилек пресен'],
])('„%s“ is closest to „%s“', (name, closest) => {
  expect(closestNames(name, NAMES)[0]).toBe(closest);
});

it('offers every ingredient that shares the word, a few at most', () => {
  expect(closestNames('кайма', NAMES)).toEqual(
    expect.arrayContaining(['свинска кайма', 'смесена кайма', 'телешка кайма']),
  );
  expect(closestNames('консерва', NAMES)).toHaveLength(5);
});

it.each(['ксантан', 'тофу', 'с', ''])('offers nothing for „%s“', (name) => {
  expect(closestNames(name, NAMES)).toEqual([]);
});
