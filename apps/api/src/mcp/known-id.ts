import { z } from 'zod';
import { NotFoundError } from '../services/errors.js';

/** What a service does with the record of a call; for an unknown id `refusal` says how to find the right one. */
export async function withKnownId<T>(
  result: Promise<T>,
  refusal: string,
): Promise<T> {
  try {
    return await result;
  } catch (error) {
    throw error instanceof NotFoundError ? new NotFoundError(refusal) : error;
  }
}

/** The id of the recipe a tool is about. */
export const recipeIdField = z.uuid();

/** {@link withKnownId} for a recipe. */
export function knownRecipe<T>(result: Promise<T>): Promise<T> {
  return withKnownId(
    result,
    'Няма рецепта с това id. Намери я със search_recipes, с includeArchived: true, ако може да е архивирана.',
  );
}
