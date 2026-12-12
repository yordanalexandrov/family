import { z } from 'zod';
import { batches } from '../food/component.js';
import { isPreparationKind, type RecipeKind } from '../food/recipe-kind.js';

/** The most extras (GLOSSARY: Допълнение към ястие) of a meal: those that come with its recipe and those added by hand. */
export const MEAL_EXTRAS_MAX = 10;

/** The most batches (GLOSSARY: Доза) of an extra a person can choose. */
export const EXTRA_BATCHES_MAX = 9;

/**
 * GLOSSARY: Доза. How many whole batches of a preparation go with a meal: `chosen` by a person (1 to
 * {@link EXTRA_BATCHES_MAX}), or computed from the meal's servings, then 0 for a meal for nobody and without an upper
 * limit.
 */
export const extraBatchesSchema = z.object({
  count: z.int().min(0),
  chosen: z.boolean(),
});

export type ExtraBatches = z.infer<typeof extraBatchesSchema>;

/**
 * The batches of an extra of a meal for `mealServings` (ADR-0019): the `chosen` number, or with `null` as many as make
 * the meal's servings, as for a component ({@link batches}). `null` for a side or a dish: they have no batches and are
 * made for the meal's servings.
 */
export function extraBatches(
  recipe: { kind: RecipeKind; servings: number },
  chosen: number | null,
  mealServings: number,
): ExtraBatches | null {
  if (!isPreparationKind(recipe.kind)) {
    return null;
  }
  return chosen === null
    ? { count: batches(mealServings, recipe), chosen: false }
    : { count: chosen, chosen: true };
}

/**
 * The servings an extra is made for: its batches times the servings its recipe is written for (`servings`), or the
 * meal's servings for a side or a dish. Chosen batches count also for a meal for nobody: whoever needs nothing for such
 * a meal checks its servings first.
 */
export function extraServings(
  extra: { servings: number; batches: ExtraBatches | null },
  mealServings: number,
): number {
  return extra.batches === null
    ? mealServings
    : extra.batches.count * extra.servings;
}
