import { z } from 'zod';
import { NotFoundError } from '../services/errors.js';

/** The id of the recipe a tool is about. */
export const recipeIdField = z.uuid();

/** What a service does with the recipe of a call; the refusal for an unknown one says how to find the right id. */
export async function known<T>(result: Promise<T>): Promise<T> {
  try {
    return await result;
  } catch (error) {
    throw error instanceof NotFoundError
      ? new NotFoundError(
          'Няма рецепта с това id. Намери я със search_recipes, с includeArchived: true, ако може да е архивирана.',
        )
      : error;
  }
}
