import { MEAL_EXTRAS_MAX } from '@family/shared';
import { asc, eq, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import { recipe, recipeLink } from '../schema/food.js';

/**
 * The links of the whole registry (GLOSSARY: Свързана рецепта): the ids of each recipe's linked recipes that are not
 * archived, in order. A recipe without any is not in it.
 */
export type RecipeLinks = ReadonlyMap<string, readonly string[]>;

/** All links in one query, so following them, for one recipe or for every one, asks the database nothing more. */
export async function listRecipeLinks(db: DbExecutor): Promise<RecipeLinks> {
  const rows = await db
    .select({
      recipeId: recipeLink.recipeId,
      linkedRecipeId: recipeLink.linkedRecipeId,
    })
    .from(recipeLink)
    .innerJoin(recipe, eq(recipe.id, recipeLink.linkedRecipeId))
    .where(isNull(recipe.archivedAt))
    .orderBy(asc(recipeLink.recipeId), asc(recipeLink.position));
  const links = new Map<string, string[]>();
  for (const { recipeId, linkedRecipeId } of rows) {
    const linked = links.get(recipeId);
    if (linked) {
      linked.push(linkedRecipeId);
    } else {
      links.set(recipeId, [linkedRecipeId]);
    }
  }
  return links;
}

/**
 * The recipes that come with `recipeId` when it is picked for a meal (GLOSSARY: Допълнение към ястие, ADR-0019): its
 * linked recipes, then theirs, and so on in breadth; each once, without `recipeId` itself, at most
 * {@link MEAL_EXTRAS_MAX}. An archived recipe is not taken and its links are not followed. The only place that follows
 * links: everything else reads the extras of the meal.
 *
 * For a recipe added to a meal that has others: `taken` are the recipes already there, neither taken again nor followed
 * (what they bring was decided for the day), and `limit` is how many still fit.
 */
export function followLinks(
  links: RecipeLinks,
  recipeId: string,
  {
    taken = new Set(),
    limit = MEAL_EXTRAS_MAX,
  }: { taken?: ReadonlySet<string>; limit?: number } = {},
): string[] {
  // A Set keeps the order of insertion and also goes over what is added to it during the loop: it is the queue.
  const found = new Set([recipeId]);
  for (const id of found) {
    for (const linked of links.get(id) ?? []) {
      if (found.size > limit) {
        break;
      }
      if (!taken.has(linked)) {
        found.add(linked);
      }
    }
  }
  found.delete(recipeId);
  return [...found];
}
