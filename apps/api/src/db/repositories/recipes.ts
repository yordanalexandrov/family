import {
  canonicalTitle,
  type DuplicateOf,
  isSlotTag,
  type LinkedRecipe,
  type MenuProposeRecipe,
  type OpenRevision,
  PREP_TIME_RANGES,
  type PrepTimeRange,
  type Rating,
  type Recipe,
  type RecipeComponent,
  type RecipeInput,
  type RecipeKind,
  type RecipeLine,
  type RecipeSummary,
  type RecipesSort,
  type Slot,
  type Tag,
} from '@family/shared';
import {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  count,
  eq,
  exists,
  getTableColumns,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import { likePattern } from '../like.js';
import { appliance } from '../schema/appliance.js';
import {
  ingredient,
  recipe,
  recipeComponent,
  recipeIngredient,
  recipeLink,
} from '../schema/food.js';
import { meal } from '../schema/menu.js';
import { ingredientColumns } from './ingredients.js';
import { followLinks, listRecipeLinks } from './recipe-links.js';
import { findOpenRevisions } from './recipe-revisions.js';

/** A recipe's row with the name of its appliance. */
type RecipeRow = typeof recipe.$inferSelect & { appliance: string | null };

/** API shape of a stored recipe: DB nulls of optional fields become absent, dates ISO strings. */
function toRecipe(
  row: RecipeRow,
  components: RecipeComponent[],
  ingredients: RecipeLine[],
  linkedRecipes: LinkedRecipe[],
  openRevision: OpenRevision | null,
): Recipe {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    servings: row.servings,
    yieldText: row.yieldText,
    tips: row.tips,
    steps: row.steps,
    sourceUrl: row.sourceUrl ?? undefined,
    prepMinutes: row.prepMinutes ?? undefined,
    tags: row.tags,
    nutritionPer100g: row.nutritionPer100g ?? undefined,
    appliance: row.appliance ?? undefined,
    preparation: row.preparation,
    components,
    ingredients,
    linkedRecipes,
    sourceText: row.sourceText,
    sourcePhotos: row.sourcePhotos,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    rating: row.rating,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    openRevision,
  };
}

/**
 * A `RecipeInput` with its appliance (GLOSSARY: Уред) found by the name: `null` is none, left out the recipe keeps the
 * one it has.
 */
export type ResolvedRecipeInput = Omit<RecipeInput, 'appliance'> & {
  applianceId?: string | null;
};

/** A recipe to store, with its kind (GLOSSARY: Вид на рецептата) settled. */
export type RecipeOfKind = ResolvedRecipeInput & { kind: RecipeKind };

/**
 * The recipe columns that come from `RecipeInput`; the ingredient lines live in `recipe_ingredient`. The source (GLOSSARY:
 * Източник на рецепта) only when the input removes it: left out, the columns keep what they have. So do the yield and
 * the tips (GLOSSARY: Добив, Съвети) and the appliance, which the input may also set.
 */
function recipeValues(input: RecipeOfKind) {
  return {
    ...(input.sourceText === undefined ? {} : { sourceText: null }),
    ...(input.sourcePhotos === undefined ? {} : { sourcePhotos: [] }),
    ...(input.yieldText === undefined ? {} : { yieldText: input.yieldText }),
    ...(input.tips === undefined ? {} : { tips: input.tips }),
    ...(input.applianceId === undefined
      ? {}
      : { applianceId: input.applianceId }),
    title: input.title,
    kind: input.kind,
    servings: input.servings,
    steps: input.steps,
    sourceUrl: input.sourceUrl ?? null,
    prepMinutes: input.prepMinutes ?? null,
    tags: input.tags,
    nutritionPer100g: input.nutritionPer100g ?? null,
    preparation: input.preparation,
  };
}

export async function findRecipe(
  db: DbExecutor,
  id: string,
): Promise<Recipe | undefined> {
  const [row] = await db
    .select({ ...getTableColumns(recipe), appliance: appliance.name })
    .from(recipe)
    .leftJoin(appliance, eq(appliance.id, recipe.applianceId))
    .where(eq(recipe.id, id))
    .limit(1);
  if (!row) {
    return undefined;
  }
  const components = await db
    .select({
      id: recipeComponent.id,
      name: recipeComponent.name,
      servings: recipeComponent.servings,
    })
    .from(recipeComponent)
    .where(eq(recipeComponent.recipeId, id))
    .orderBy(asc(recipeComponent.position));
  const componentIndex = new Map(
    components.map((component, index) => [component.id, index]),
  );
  const lines = await db
    .select({
      ingredientId: recipeIngredient.ingredientId,
      // numeric comes back from pg as a string.
      quantity: recipeIngredient.quantity,
      unit: recipeIngredient.unit,
      note: recipeIngredient.note,
      componentId: recipeIngredient.componentId,
      ingredient: ingredientColumns,
    })
    .from(recipeIngredient)
    .innerJoin(ingredient, eq(ingredient.id, recipeIngredient.ingredientId))
    .where(eq(recipeIngredient.recipeId, id))
    .orderBy(asc(recipeIngredient.position));
  return toRecipe(
    row,
    components.map(({ name, servings }) => ({ name, servings })),
    lines.map(({ componentId, ...line }) => ({
      ...line,
      quantity: line.quantity === null ? null : Number(line.quantity),
      note: line.note ?? undefined,
      component:
        componentId === null ? null : (componentIndex.get(componentId) ?? null),
    })),
    await findLinkedRecipes(db, id),
    (await findOpenRevisions(db, [id])).get(id) ?? null,
  );
}

/** The recipe's linked recipes (GLOSSARY: Свързана рецепта), in order, the archived too; their own links are not read. */
async function findLinkedRecipes(
  db: DbExecutor,
  recipeId: string,
): Promise<LinkedRecipe[]> {
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      kind: recipe.kind,
      archivedAt: recipe.archivedAt,
    })
    .from(recipeLink)
    .innerJoin(recipe, eq(recipe.id, recipeLink.linkedRecipeId))
    .where(eq(recipeLink.recipeId, recipeId))
    .orderBy(asc(recipeLink.position));
  return rows.map((row) => ({
    ...row,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  }));
}

/** Slot tags match any of them (обяд или вечеря), the other tags all of them. */
function tagsFilter(tags: readonly Tag[]): SQL | undefined {
  const slots = tags.filter(isSlotTag);
  const others = tags.filter((tag) => !isSlotTag(tag));
  return and(
    slots.length > 0 ? arrayOverlaps(recipe.tags, slots) : undefined,
    others.length > 0 ? arrayContains(recipe.tags, others) : undefined,
  );
}

/** Prep time in any of the intervals; a recipe without a time does not match. */
function timeFilter(ranges: readonly PrepTimeRange[]): SQL | undefined {
  return or(
    ...ranges.map((range) => {
      const { above, upTo } = PREP_TIME_RANGES[range];
      return and(
        gt(recipe.prepMinutes, above),
        upTo === null ? undefined : lte(recipe.prepMinutes, upTo),
      );
    }),
  );
}

/** Has a line, a main one or of a component, of each of the ingredients; those of linked recipes do not count. */
function ingredientsFilter(
  db: DbExecutor,
  ingredientIds: readonly string[],
): SQL | undefined {
  return and(
    ...ingredientIds.map((id) =>
      exists(
        db
          .select({ one: sql`1` })
          .from(recipeIngredient)
          .where(
            and(
              eq(recipeIngredient.recipeId, recipe.id),
              eq(recipeIngredient.ingredientId, id),
            ),
          ),
      ),
    ),
  );
}

export async function listRecipes(
  db: DbExecutor,
  {
    q,
    kind = [],
    tag = [],
    time = [],
    ingredientIds = [],
    includeArchived,
    sort = 'title',
  }: {
    q?: string;
    kind?: readonly RecipeKind[];
    tag?: readonly Tag[];
    time?: readonly PrepTimeRange[];
    ingredientIds?: readonly string[];
    includeArchived: boolean;
    sort?: RecipesSort;
  },
): Promise<RecipeSummary[]> {
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      kind: recipe.kind,
      servings: recipe.servings,
      prepMinutes: recipe.prepMinutes,
      tags: recipe.tags,
      archivedAt: recipe.archivedAt,
      rating: recipe.rating,
    })
    .from(recipe)
    .where(
      and(
        q ? ilike(recipe.title, likePattern(q)) : undefined,
        kind.length > 0 ? inArray(recipe.kind, [...kind]) : undefined,
        tagsFilter(tag),
        timeFilter(time),
        ingredientsFilter(db, ingredientIds),
        includeArchived ? undefined : isNull(recipe.archivedAt),
      ),
    )
    .orderBy(
      ...(sort === 'rating' ? [sql`${recipe.rating} desc nulls last`] : []),
      asc(recipe.title),
      asc(recipe.createdAt),
    );
  const open = await findOpenRevisions(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    ...row,
    prepMinutes: row.prepMinutes ?? undefined,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    openRevision: open.get(row.id) ?? null,
  }));
}

/**
 * What a recipe keeps of the import it came from (GLOSSARY: Източник на рецепта), copied by the api on approval: the
 * pasted text, or the ids of the photos (`source_photo`) in their order.
 */
export interface ImportedSource {
  text: string | null;
  photos: string[];
}

/** Inserts the recipe row only, with the source of the import it came from, if any; returns its id. */
export async function insertRecipe(
  db: DbExecutor,
  input: RecipeOfKind,
  source: ImportedSource = { text: null, photos: [] },
): Promise<string> {
  const [row] = await db
    .insert(recipe)
    .values({
      ...recipeValues(input),
      sourceText: source.text,
      sourcePhotos: source.photos,
    })
    .returning({ id: recipe.id });
  if (!row) {
    throw new Error('insert into recipe returned no row');
  }
  return row.id;
}

/**
 * The recipe's kind, its row locked until the transaction ends; `undefined` when there is no such recipe. `no key
 * update`, as the UPDATE itself takes: the links of another recipe being saved may point here, and a full lock would
 * deadlock two recipes that link each other.
 */
export async function lockRecipeKind(
  db: DbExecutor,
  id: string,
): Promise<RecipeKind | undefined> {
  const [row] = await db
    .select({ kind: recipe.kind })
    .from(recipe)
    .where(eq(recipe.id, id))
    .for('no key update');
  return row?.kind;
}

/** Overwrites the recipe row (not its lines) and bumps `updated_at`; a no-op for an unknown id. */
export async function updateRecipe(
  db: DbExecutor,
  id: string,
  input: RecipeOfKind,
): Promise<void> {
  await db
    .update(recipe)
    .set({ ...recipeValues(input), updatedAt: new Date() })
    .where(eq(recipe.id, id));
}

/**
 * Archives (keeping an earlier `archived_at`) or brings back the recipe; `updated_at` moves only when the state changes.
 * A no-op for an unknown id.
 */
export async function setRecipeArchivedAt(
  db: DbExecutor,
  id: string,
  archived: boolean,
): Promise<void> {
  await db
    .update(recipe)
    .set({
      archivedAt: archived ? sql`now()` : null,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(recipe.id, id),
        archived ? isNull(recipe.archivedAt) : isNotNull(recipe.archivedAt),
      ),
    );
}

/**
 * Sets (`1..5`) or clears (`null`) the family's rating; `updated_at` stays, a rating is not an edit of the recipe.
 * `false` when there is no such recipe.
 */
export async function setRecipeRating(
  db: DbExecutor,
  id: string,
  rating: Rating | null,
): Promise<boolean> {
  const rows = await db
    .update(recipe)
    .set({ rating })
    .where(eq(recipe.id, id))
    .returning({ id: recipe.id });
  return rows.length > 0;
}

/**
 * Takes the appliance (GLOSSARY: Уред) off every recipe that has it, the archived too; `updated_at` stays, it is not an
 * edit of the recipe. Returns their ids.
 */
export async function clearRecipeAppliance(
  db: DbExecutor,
  applianceId: string,
): Promise<string[]> {
  const rows = await db
    .update(recipe)
    .set({ applianceId: null })
    .where(eq(recipe.applianceId, applianceId))
    .returning({ id: recipe.id });
  return rows.map((row) => row.id);
}

/**
 * Gives the appliance to those of `recipeIds` that have none; `updated_at` stays. A recipe with another appliance, or
 * one that is gone, is skipped.
 */
export async function giveRecipesAppliance(
  db: DbExecutor,
  recipeIds: readonly string[],
  applianceId: string,
): Promise<void> {
  if (recipeIds.length === 0) {
    return;
  }
  await db
    .update(recipe)
    .set({ applianceId })
    .where(and(inArray(recipe.id, [...recipeIds]), isNull(recipe.applianceId)));
}

/**
 * Replaces all components (GLOSSARY: Компонент) and ingredient lines of a recipe, each numbered in the given order; a
 * line's `component` is the index of its component. Run it in a transaction.
 */
export async function replaceRecipeLines(
  db: DbExecutor,
  recipeId: string,
  { components, ingredients }: Pick<RecipeInput, 'components' | 'ingredients'>,
): Promise<void> {
  await db
    .delete(recipeIngredient)
    .where(eq(recipeIngredient.recipeId, recipeId));
  await db
    .delete(recipeComponent)
    .where(eq(recipeComponent.recipeId, recipeId));
  const componentIds =
    components.length === 0
      ? []
      : (
          await db
            .insert(recipeComponent)
            .values(
              components.map((component, position) => ({
                recipeId,
                position,
                name: component.name,
                servings: component.servings,
              })),
            )
            .returning({
              id: recipeComponent.id,
              position: recipeComponent.position,
            })
        )
          .sort((a, b) => a.position - b.position)
          .map((row) => row.id);
  if (ingredients.length === 0) {
    return;
  }
  await db.insert(recipeIngredient).values(
    ingredients.map((line, position) => ({
      recipeId,
      ingredientId: line.ingredientId,
      position,
      quantity: line.quantity === null ? null : String(line.quantity),
      unit: line.unit,
      note: line.note ?? null,
      componentId:
        line.component === null ? null : (componentIds[line.component] ?? null),
    })),
  );
}

/**
 * Replaces the linked recipes of a recipe (GLOSSARY: Свързана рецепта), numbered in the given order; left out, it keeps
 * the ones it has. Run it in a transaction.
 */
export async function replaceLinkedRecipes(
  db: DbExecutor,
  recipeId: string,
  linkedRecipes: RecipeInput['linkedRecipes'],
): Promise<void> {
  if (linkedRecipes === undefined) {
    return;
  }
  await db.delete(recipeLink).where(eq(recipeLink.recipeId, recipeId));
  if (linkedRecipes.length === 0) {
    return;
  }
  await db.insert(recipeLink).values(
    linkedRecipes.map(({ id }, position) => ({
      recipeId,
      linkedRecipeId: id,
      position,
    })),
  );
}

/** The ids among `ids` that are recipes of the registry, the archived too. */
export async function existingRecipeIds(
  db: DbExecutor,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await db
    .select({ id: recipe.id })
    .from(recipe)
    .where(inArray(recipe.id, [...ids]));
  return new Set(rows.map((row) => row.id));
}

/** Whether the recipe is in the registry and not archived, of any kind. */
export async function isActiveRecipe(
  db: DbExecutor,
  id: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.id, id), isNull(recipe.archivedAt)))
    .limit(1);
  return row !== undefined;
}

/** Titles of the recipes that are not archived: the registry context of `recipe.suggest`. */
export async function listActiveRecipeTitles(
  db: DbExecutor,
): Promise<string[]> {
  const rows = await db
    .select({ title: recipe.title })
    .from(recipe)
    .where(isNull(recipe.archivedAt))
    .orderBy(asc(recipe.title));
  return rows.map((row) => row.title);
}

/**
 * The recipes that are not archived, by canonical title (trimmed, lower case, single spaces, as the names of products),
 * the oldest of a title first; for the `duplicateOf` of proposed suggestions. Few rows, so compared here, not in SQL.
 */
export async function listActiveRecipesByTitle(
  db: DbExecutor,
): Promise<Map<string, DuplicateOf>> {
  const rows = await db
    .select({ id: recipe.id, title: recipe.title })
    .from(recipe)
    .where(isNull(recipe.archivedAt))
    .orderBy(asc(recipe.createdAt), asc(recipe.id));
  const byTitle = new Map<string, DuplicateOf>();
  for (const row of rows) {
    const key = canonicalTitle(row.title);
    if (!byTitle.has(key)) {
      byTitle.set(key, row);
    }
  }
  return byTitle;
}

/** The recipes the menu takes for `slot`: a dish (GLOSSARY: Вид на рецептата), not archived, tagged with the slot. */
function menuFilter(slot: Slot): SQL | undefined {
  return and(
    eq(recipe.kind, 'dish'),
    isNull(recipe.archivedAt),
    arrayContains(recipe.tags, [slot]),
  );
}

/** Whether the recipe exists and may be picked for a meal of `slot` (see {@link menuFilter}). */
export async function isMenuRecipe(
  db: DbExecutor,
  id: string,
  slot: Slot,
): Promise<boolean> {
  const [row] = await db
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.id, id), menuFilter(slot)))
    .limit(1);
  return row !== undefined;
}

/**
 * The recipes `menu.propose` and `meal.replace` choose from: the dishes of `slot`, not archived, by title, each with the
 * names of its products and of those that would come with it ({@link withLinkedProducts}), its rating and the date of
 * its latest meal strictly before `before`: the proposed week's Monday, or the date of the meal being replaced. A meal
 * planned before that date counts as served, also when its day is still to come.
 */
export async function listMenuRecipes(
  db: DbExecutor,
  slot: Slot,
  before: string,
): Promise<MenuProposeRecipe[]> {
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      prepMinutes: recipe.prepMinutes,
      tags: recipe.tags,
      rating: recipe.rating,
      lastServedOn: max(meal.date),
    })
    .from(recipe)
    .leftJoin(meal, and(eq(meal.recipeId, recipe.id), lt(meal.date, before)))
    .where(menuFilter(slot))
    .groupBy(recipe.id)
    .orderBy(asc(recipe.title), asc(recipe.id));
  const products = await withLinkedProducts(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    ...row,
    prepMinutes: row.prepMinutes ?? undefined,
    ingredientNames: products.get(row.id) ?? [],
    rating: row.rating ?? undefined,
    lastServedOn: row.lastServedOn ?? undefined,
  }));
}

/**
 * The product names of each recipe, each name once: its own in line order, then those of the recipes that would be
 * copied as extras if it were picked (GLOSSARY: Допълнение към ястие, ADR-0019), in the order of {@link followLinks}.
 * Two queries, however many the recipes are.
 */
async function withLinkedProducts(
  db: DbExecutor,
  recipeIds: string[],
): Promise<Map<string, string[]>> {
  const links = await listRecipeLinks(db);
  const sources = new Map(
    recipeIds.map((id) => [id, [id, ...followLinks(links, id)]]),
  );
  const rows = await db
    .select({
      recipeId: recipeIngredient.recipeId,
      names: sql<
        string[]
      >`array_agg(${ingredient.name} order by ${recipeIngredient.position})`,
    })
    .from(recipeIngredient)
    .innerJoin(ingredient, eq(ingredient.id, recipeIngredient.ingredientId))
    .where(
      inArray(recipeIngredient.recipeId, [
        ...new Set([...sources.values()].flat()),
      ]),
    )
    .groupBy(recipeIngredient.recipeId);
  const names = new Map(rows.map((row) => [row.recipeId, row.names]));
  return new Map(
    [...sources].map(([id, from]) => [
      id,
      [...new Set(from.flatMap((source) => names.get(source) ?? []))],
    ]),
  );
}

/** How many recipes `menu.propose` could choose from for `slot` (see {@link listMenuRecipes}). */
export async function countMenuRecipes(
  db: DbExecutor,
  slot: Slot,
): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(recipe)
    .where(menuFilter(slot));
  return row?.count ?? 0;
}
