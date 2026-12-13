import { type Ingredient, normalizeIngredientName } from '@family/shared';
import type { DbExecutor } from '../db/client.js';
import { listIngredients } from '../db/repositories/ingredients.js';
import { closestNames } from './closest-names.js';

/** A name that is not in the registry, as it was given, and the closest ones that are (possibly none). */
export interface UnknownIngredient {
  name: string;
  closest: string[];
}

export interface NamedIngredients {
  /** The ingredients that were found, by their canonical name (`normalizeIngredientName`). */
  byName: Map<string, Ingredient>;
  /** The names that were not found, each once, in the given order. */
  unknown: UnknownIngredient[];
}

/**
 * The ingredients (GLOSSARY: Продукт) the external chat names, where the screens point at them by id. Names are compared
 * in their canonical form and never guessed: a name that is only close is `unknown`.
 */
export async function findNamedIngredients(
  db: DbExecutor,
  names: readonly string[],
): Promise<NamedIngredients> {
  const byName = new Map<string, Ingredient>();
  const unknown: UnknownIngredient[] = [];
  if (names.length === 0) {
    return { byName, unknown };
  }
  const registry = new Map(
    (await listIngredients(db)).map((ingredient) => [
      normalizeIngredientName(ingredient.name),
      ingredient,
    ]),
  );
  const given = new Map(
    names.map((name) => [normalizeIngredientName(name), name]),
  );
  for (const [canonical, name] of given) {
    const ingredient = registry.get(canonical);
    if (ingredient) {
      byName.set(canonical, ingredient);
    } else {
      unknown.push({
        name,
        closest: closestNames(canonical, [...registry.keys()]),
      });
    }
  }
  return { byName, unknown };
}

/** The unknown ingredients of a refusal, one a line, each with the names the chat may have meant. */
export function unknownIngredientLines(
  unknown: readonly UnknownIngredient[],
): string {
  return unknown
    .map(
      ({ name, closest }) =>
        `- „${name}“: ${
          closest.length === 0
            ? 'няма близки имена'
            : `близки са ${closest.map((other) => `„${other}“`).join(', ')}`
        }`,
    )
    .join('\n');
}
