import {
  extraBatches,
  MEAL_EXTRAS_MAX,
  type Meal,
  type MealExtra,
  type PutMealExtra,
  type Servings,
  totalServings,
} from '@family/shared';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import { recipe } from '../schema/food.js';
import { type KeptMealExtra, mealExtra } from '../schema/menu.js';
import { followLinks, listRecipeLinks } from './recipe-links.js';

/**
 * The extras (GLOSSARY: Допълнение към ястие) of `meals` by meal id, in order, each with its recipe and its batches for
 * the servings of its meal; a meal without any is not in it.
 */
export async function listMealExtras(
  db: DbExecutor,
  meals: readonly { id: string; servings: Servings }[],
): Promise<Map<string, MealExtra[]>> {
  const extras = new Map<string, MealExtra[]>();
  if (meals.length === 0) {
    return extras;
  }
  const rows = await db
    .select({
      mealId: mealExtra.mealId,
      recipeId: mealExtra.recipeId,
      title: recipe.title,
      kind: recipe.kind,
      archivedAt: recipe.archivedAt,
      servings: recipe.servings,
      batches: mealExtra.batches,
      ready: mealExtra.ready,
    })
    .from(mealExtra)
    .innerJoin(recipe, eq(recipe.id, mealExtra.recipeId))
    .where(
      inArray(
        mealExtra.mealId,
        meals.map(({ id }) => id),
      ),
    )
    .orderBy(asc(mealExtra.position));
  for (const { id, servings } of meals) {
    const mealServings = totalServings(servings);
    const ofMeal = rows
      .filter((row) => row.mealId === id)
      .map(({ mealId: _mealId, ...row }) => ({
        ...row,
        archivedAt: row.archivedAt?.toISOString() ?? null,
        batches: extraBatches(row, row.batches, mealServings),
      }));
    if (ofMeal.length > 0) {
      extras.set(id, ofMeal);
    }
  }
  return extras;
}

/**
 * Gives each meal the extras that come with its recipe (`followLinks`) instead of the ones it had; a meal without a
 * recipe is left with none. Run it in the transaction that writes the recipe.
 */
export async function copyLinkedRecipes(
  db: DbExecutor,
  meals: readonly { id: string; recipeId: string | null }[],
): Promise<void> {
  const links = await listRecipeLinks(db);
  for (const { id, recipeId } of meals) {
    await replaceMealExtras(
      db,
      id,
      (recipeId === null ? [] : followLinks(links, recipeId)).map(
        (extraId) => ({ recipeId: extraId, batches: null, ready: false }),
      ),
    );
  }
}

/** Replaces the extras of a meal, numbered in the given order. Run it in a transaction. */
export async function replaceMealExtras(
  db: DbExecutor,
  mealId: string,
  extras: readonly KeptMealExtra[],
): Promise<void> {
  await db.delete(mealExtra).where(eq(mealExtra.mealId, mealId));
  if (extras.length > 0) {
    await db.insert(mealExtra).values(
      extras.map(({ recipeId, batches, ready }, position) => ({
        mealId,
        recipeId,
        position,
        batches,
        ready,
      })),
    );
  }
}

/**
 * Adds `recipeId` after the extras of `meal`, with the recipes it brings (`followLinks`) that are not there yet, as many
 * as fit in {@link MEAL_EXTRAS_MAX}; those already there stay as they are. The caller has checked that there is room for
 * the recipe itself. Run it in a transaction that holds the week's lock.
 */
export async function addMealExtra(
  db: DbExecutor,
  meal: Pick<Meal, 'id' | 'recipeId' | 'extras'>,
  recipeId: string,
): Promise<void> {
  const taken = new Set(meal.extras.map((extra) => extra.recipeId));
  if (meal.recipeId !== null) {
    taken.add(meal.recipeId);
  }
  const brought = followLinks(await listRecipeLinks(db), recipeId, {
    taken,
    limit: MEAL_EXTRAS_MAX - meal.extras.length - 1,
  });
  // Not the count of the extras: a removed one leaves a hole.
  const [last] = await db
    .select({ position: max(mealExtra.position) })
    .from(mealExtra)
    .where(eq(mealExtra.mealId, meal.id));
  const first = (last?.position ?? -1) + 1;
  await db.insert(mealExtra).values(
    [recipeId, ...brought].map((id, index) => ({
      mealId: meal.id,
      recipeId: id,
      position: first + index,
      batches: null,
      ready: false,
    })),
  );
}

/** Writes what `values` carries of one extra of a meal; a meal without it stays as it is. */
export async function updateMealExtra(
  db: DbExecutor,
  mealId: string,
  recipeId: string,
  values: PutMealExtra,
): Promise<void> {
  if (Object.keys(values).length > 0) {
    await db.update(mealExtra).set(values).where(oneExtra(mealId, recipeId));
  }
}

/** Takes one extra off a meal; the others keep their positions, so their order stays. */
export async function deleteMealExtra(
  db: DbExecutor,
  mealId: string,
  recipeId: string,
): Promise<void> {
  await db.delete(mealExtra).where(oneExtra(mealId, recipeId));
}

function oneExtra(mealId: string, recipeId: string) {
  return and(eq(mealExtra.mealId, mealId), eq(mealExtra.recipeId, recipeId));
}
