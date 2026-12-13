import type { UnknownIngredient } from '../services/ingredient-names.js';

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
