import {
  type ApproveSuggestionInput,
  canonicalTitle,
  countLinkedRecipes,
  type ImportPart,
  type ImportPayload,
  LINKED_RECIPES_MAX,
  normalizeIngredientName,
  type PartDecision,
  type RecipeInput,
  type RefusalDetails,
} from '@family/shared';
import type { DbExecutor } from '../db/client.js';
import { listRegistryIngredients } from '../db/repositories/ingredients.js';
import {
  type ImportedSource,
  isActiveRecipe,
  listActiveRecipesByTitle,
} from '../db/repositories/recipes.js';
import { InvalidActionError, InvalidReferenceError, refuse } from './errors.js';
import { addRecipe } from './recipes.js';

/** The recipe of a part before it gets the link of the main one. */
type PartRecipe = Omit<RecipeInput, 'sourceUrl'>;

/** What happens with a part: a recipe to add or one of the registry to link; a merged part is left out. */
type Settled =
  | { part: ImportPart; add: PartRecipe }
  | { part: ImportPart; link: string };

/**
 * Approves the separated parts of an import (GLOSSARY: Внасяне на рецепта) in the transaction of its main recipe: adds
 * the new recipes, each with the source of the main one, and answers what the main recipe links: `linkedRecipes` and
 * then the parts, each once. `created` has the new recipes by the `id` of their part. Any refusal is of the whole
 * approval.
 */
export async function approveParts(
  tx: DbExecutor,
  {
    parts,
    decisions,
    linkedRecipes,
    sourceUrl,
    source,
  }: {
    parts: ImportPart[];
    decisions: PartDecision[] | undefined;
    linkedRecipes: ApproveSuggestionInput['linkedRecipes'];
    sourceUrl: string | undefined;
    source: ImportedSource | undefined;
  },
): Promise<{
  linkedRecipes: ApproveSuggestionInput['linkedRecipes'];
  created: Map<string, string>;
}> {
  const settled = decisions
    ? await settledBy(tx, parts, decisions)
    : await settledByDefault(tx, parts);
  checkLinkedCount(linkedRecipes ?? [], settled);

  const created = new Map<string, string>();
  const links = new Set(linkedRecipes?.map(({ id }) => id));
  for (const entry of settled) {
    if ('add' in entry) {
      const input = { ...entry.add, ...(sourceUrl ? { sourceUrl } : {}) };
      const id = await addPart(tx, entry.part, input, source);
      created.set(entry.part.id, id);
      links.add(id);
    } else {
      links.add(entry.link);
    }
  }
  return {
    linkedRecipes:
      links.size > 0 ? [...links].map((id) => ({ id })) : undefined,
    created,
  };
}

/** An imported recipe and then its separated parts, in their order: for what both have (steps, ingredients). */
export function recipeAndParts<R extends { parts: readonly unknown[] }>(
  recipe: R,
): (R | R['parts'][number])[] {
  return [recipe, ...recipe.parts];
}

/** The payload of the approved suggestion, each part with the recipe made of it. */
export function withCreatedRecipes(
  payload: ImportPayload,
  created: ReadonlyMap<string, string>,
): ImportPayload {
  return {
    ...payload,
    parts: payload.parts.map((part) => {
      const createdRecipeId = created.get(part.id);
      return createdRecipeId ? { ...part, createdRecipeId } : part;
    }),
  };
}

/**
 * Without decisions: the recipe of the part's title in the registry, or else a new one as the agent gave it. Its new
 * products are linked to the registry by name; those it does not have are a refusal, since only a person creates them.
 */
async function settledByDefault(
  tx: DbExecutor,
  parts: ImportPart[],
): Promise<Settled[]> {
  if (parts.length === 0) {
    return [];
  }
  const byTitle = await listActiveRecipesByTitle(tx);
  const productIds = new Map(
    (await listRegistryIngredients(tx)).map(({ id, name }) => [
      normalizeIngredientName(name),
      id,
    ]),
  );
  const missing: RefusalDetails<'part_products_missing'>['parts'] = [];
  const settled = parts.map((part): Settled => {
    const existing = byTitle.get(canonicalTitle(part.title));
    if (existing) {
      return { part, link: existing.id };
    }
    const products = new Set<string>();
    const ingredients = part.ingredients.flatMap((line) => {
      const name = normalizeIngredientName(line.newProduct?.name ?? '');
      const ingredientId = line.ingredientId ?? productIds.get(name);
      if (ingredientId === undefined) {
        products.add(name);
        return [];
      }
      return [
        {
          ingredientId,
          quantity: line.quantity,
          unit: line.unit,
          component: null,
          ...(line.note === null ? {} : { note: line.note }),
        },
      ];
    });
    if (products.size > 0) {
      missing.push({ id: part.id, title: part.title, products: [...products] });
    }
    return { part, add: asSuggested(part, ingredients) };
  });
  if (missing.length > 0) {
    const named = missing.map(
      ({ title, products }) => `${quoted(title)}: ${products.join(', ')}`,
    );
    throw refuse(
      'part_products_missing',
      `Първо създай новите продукти на отделените рецепти. ${named.join('; ')}`,
      { parts: missing },
    );
  }
  return settled;
}

/** The part as the recipe the agent gave, with its lines linked; it has no tags and no components. */
function asSuggested(
  part: ImportPart,
  ingredients: RecipeInput['ingredients'],
): PartRecipe {
  const { title, kind, servings, yieldText, tips, steps, preparation } = part;
  return {
    title,
    kind,
    servings,
    yieldText,
    tips,
    steps,
    preparation,
    ...(part.prepMinutes === null ? {} : { prepMinutes: part.prepMinutes }),
    tags: [],
    components: [],
    ingredients,
  };
}

/** The decisions in the order of the parts: one for each part, and an existing recipe still in the registry. */
async function settledBy(
  tx: DbExecutor,
  parts: ImportPart[],
  decisions: PartDecision[],
): Promise<Settled[]> {
  if (decisions.some(({ partId }) => !parts.some(({ id }) => id === partId))) {
    throw new InvalidReferenceError(
      'Решение за отделена рецепта, която я няма в предложението',
    );
  }
  const byPart = new Map(decisions.map((d) => [d.partId, d]));
  const undecided = parts.filter(({ id }) => !byPart.has(id));
  if (undecided.length > 0) {
    throw new InvalidActionError(
      `Няма решение за: ${undecided.map(({ title }) => quoted(title)).join(', ')}`,
      { partIds: undecided.map(({ id }) => id) },
    );
  }
  const settled: Settled[] = [];
  for (const part of parts) {
    const decision = byPart.get(part.id);
    if (decision?.choice === 'new') {
      const { kind = part.kind, yieldText = part.yieldText } = decision.recipe;
      const { tips = part.tips } = decision.recipe;
      settled.push({
        part,
        add: { ...decision.recipe, kind, yieldText, tips },
      });
    } else if (decision?.choice === 'existing') {
      if (!(await isActiveRecipe(tx, decision.recipeId))) {
        throw new InvalidReferenceError(
          `${quoted(part.title)}: избраната рецепта я няма или е архивирана`,
          { partId: part.id },
        );
      }
      settled.push({ part, link: decision.recipeId });
    }
  }
  return settled;
}

/** Refuses a main recipe that would link more than `LINKED_RECIPES_MAX`, before anything is added. */
function checkLinkedCount(
  linked: readonly { id: string }[],
  settled: readonly Settled[],
): void {
  const links = settled.flatMap((entry) =>
    'link' in entry ? [entry.link] : [],
  );
  const count = countLinkedRecipes(
    [...linked.map(({ id }) => id), ...links],
    settled.length - links.length,
  );
  if (count > LINKED_RECIPES_MAX) {
    throw refuse(
      'too_many_linked_recipes',
      `Една рецепта върви най-много с ${LINKED_RECIPES_MAX} други, а с отделените стават ${count}`,
      { count, max: LINKED_RECIPES_MAX },
    );
  }
}

/** Adds the recipe of a part; a refusal of its input names the part, as the main recipe is refused in the same words. */
async function addPart(
  tx: DbExecutor,
  part: ImportPart,
  input: RecipeInput,
  source: ImportedSource | undefined,
): Promise<string> {
  try {
    return (await addRecipe(tx, input, source)).id;
  } catch (error) {
    throw error instanceof InvalidReferenceError
      ? new InvalidReferenceError(`${quoted(part.title)}: ${error.message}`, {
          partId: part.id,
        })
      : error;
  }
}

function quoted(title: string): string {
  return `„${title}“`;
}
