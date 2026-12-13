import type { Servings } from '../schemas/menu.js';

/** What is cooked (GLOSSARY: Ястие): the recipe's title, else the note; `null` for an empty meal. */
export function mealTitle(meal: {
  recipe: { title: string } | null;
  note: string | null;
}): string | null {
  return meal.recipe?.title ?? meal.note;
}

/** What a meal cooks (GLOSSARY: Ястие): a recipe, a note, both or neither. */
export interface MealContent {
  recipeId: string | null;
  note: string | null;
}

/** GLOSSARY: Ястие. A day with neither a recipe nor a note: nothing is cooked, so there is nothing to vote on. */
export function isEmptyMeal(meal: MealContent): boolean {
  return meal.recipeId === null && meal.note === null;
}

/** The recipes needed to cook `meals`: the one of each and those of its extras (ready ones too), each once. */
export function recipeIdsOf(
  meals: readonly {
    recipeId: string | null;
    extras: readonly { recipeId: string }[];
  }[],
): string[] {
  const ids = meals.flatMap((meal) => [
    ...(meal.recipeId === null ? [] : [meal.recipeId]),
    ...meal.extras.map((extra) => extra.recipeId),
  ]);
  return [...new Set(ids)];
}

/** The servings of a new meal: 1 for each user (GLOSSARY: Порции). */
export function oneServingEach(userIds: readonly string[]): Servings {
  return Object.fromEntries(userIds.map((id) => [id, 1]));
}

/** Whether the servings are still the default of a new meal, 1 for each of `userIds` and nobody else. */
export function isOneServingEach(
  servings: Servings,
  userIds: readonly string[],
): boolean {
  return (
    Object.keys(servings).length === userIds.length &&
    userIds.every((id) => servings[id] === 1)
  );
}

/** The servings of all users together. */
export function totalServings(servings: Servings): number {
  return Object.values(servings).reduce((total, n) => total + n, 0);
}
