import type {
  CreateIngredient,
  Ingredient,
  IngredientsQuery,
  UpdateIngredient,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { isUniqueViolation } from '../db/errors.js';
import {
  findIngredientByName,
  insertIngredient,
  listIngredients,
  searchIngredients,
  updateIngredient,
} from '../db/repositories/ingredients.js';
import { ConflictError, NotFoundError } from './errors.js';

/** Enough for an autocomplete list; the client narrows with a longer `q`. */
const SEARCH_LIMIT = 50;

/** Ingredients (GLOSSARY: Продукт) whose name contains `q`, ordered by name with an exact match first, at most 50. */
export function findIngredients(
  db: Db,
  { q }: IngredientsQuery,
): Promise<Ingredient[]> {
  return searchIngredients(db, { q, limit: SEARCH_LIMIT });
}

/** The whole registry, by name: the external chat picks from it, where the screens search. */
export function getIngredientRegistry(db: Db): Promise<Ingredient[]> {
  return listIngredients(db);
}

/**
 * `input.name` is canonical already (`createIngredientSchema` normalizes it); a taken name is a `ConflictError`. It can
 * be part of a transaction of the caller: the insert has its own (a savepoint there), so a taken name does not abort it.
 */
export async function createIngredient(
  db: DbExecutor,
  input: CreateIngredient,
): Promise<Ingredient> {
  try {
    return await db.transaction((tx) => insertIngredient(tx, input));
  } catch (error) {
    throw await conflictOrRethrow(db, error, input.name);
  }
}

/** Fixes the name, aisle or unit; an unknown id is a `NotFoundError`, a taken name a `ConflictError`. */
export async function changeIngredient(
  db: Db,
  id: string,
  changes: UpdateIngredient,
): Promise<Ingredient> {
  let updated: Ingredient | undefined;
  try {
    updated = await updateIngredient(db, id, changes);
  } catch (error) {
    // Only a new name can clash with the unique index.
    throw changes.name === undefined
      ? error
      : await conflictOrRethrow(db, error, changes.name);
  }
  if (!updated) {
    throw new NotFoundError('Няма такъв продукт');
  }
  return updated;
}

/** A duplicate name becomes a `ConflictError` carrying the existing ingredient; anything else is passed on. */
async function conflictOrRethrow(
  db: DbExecutor,
  error: unknown,
  name: string,
): Promise<unknown> {
  if (!isUniqueViolation(error, 'ingredient_name_key')) {
    return error;
  }
  const existing = await findIngredientByName(db, name);
  return new ConflictError(`Вече има продукт „${name}“`, {
    ingredient: existing,
  });
}
