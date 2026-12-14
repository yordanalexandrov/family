import {
  type Rating,
  type Recipe,
  type RecipeInput,
  type RecipeKind,
  type RecipeSummary,
  type RecipesQuery,
  type ReplaceRecipeInput,
  tagsOfKind,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { holdApplianceByName } from '../db/repositories/appliances.js';
import { existingIngredientIds } from '../db/repositories/ingredients.js';
import {
  existingRecipeIds,
  findRecipe,
  type ImportedSource,
  insertRecipe,
  listRecipes,
  lockRecipeKind,
  type RecipeOfKind,
  type ResolvedRecipeInput,
  replaceLinkedRecipes,
  replaceRecipeLines,
  setRecipeArchivedAt,
  setRecipeRating,
  updateRecipe,
} from '../db/repositories/recipes.js';
import { existingStepPhotoIds } from '../db/repositories/step-photos.js';
import { InvalidReferenceError, NotFoundError } from './errors.js';
import { acceptRevision } from './recipe-revisions.js';
import { stepPhotoIds } from './step-photos.js';

const NO_SUCH_RECIPE = 'Няма такава рецепта';

/**
 * The registry (GLOSSARY: Регистър рецепти) ordered by title or by rating; archived recipes only with `includeArchived`.
 * `ingredientIds` keeps the recipes with all of them, also in a component; only the external chat searches by them.
 */
export function findRecipes(
  db: Db,
  query: RecipesQuery & { ingredientIds?: readonly string[] },
): Promise<RecipeSummary[]> {
  return listRecipes(db, query);
}

/** One recipe with its components and ingredient lines; an unknown id is a `NotFoundError`. */
export async function getRecipe(db: DbExecutor, id: string): Promise<Recipe> {
  const found = await findRecipe(db, id);
  if (!found) {
    throw new NotFoundError(NO_SUCH_RECIPE);
  }
  return found;
}

/** `getRecipe` with the recipe's row locked until the transaction ends, so nobody changes it before the caller does. */
export async function getLockedRecipe(
  tx: DbExecutor,
  id: string,
): Promise<Recipe> {
  await lockRecipeKind(tx, id);
  return getRecipe(tx, id);
}

/** The input as it is stored: of `kind`, unless it names its own, and without the slot tags that kind does not have. */
function ofKind(input: ResolvedRecipeInput, kind: RecipeKind): RecipeOfKind {
  const settled = input.kind ?? kind;
  return { ...input, kind: settled, tags: tagsOfKind(settled, input.tags) };
}

/**
 * Adds a recipe to the registry, a `dish` unless the input names its kind; an unknown `ingredientId`, step `photoId`,
 * linked recipe or appliance is an `InvalidReferenceError`.
 */
export function createRecipe(db: Db, input: RecipeInput): Promise<Recipe> {
  return db.transaction(async (tx) => addRecipe(tx, await resolved(tx, input)));
}

/**
 * The id of the household's appliance (GLOSSARY: Уред) called `name`, enabled or not, held until the transaction ends;
 * `null` without a name, and an unknown one is an `InvalidReferenceError`. Call it before the recipe is locked: deleting
 * an appliance locks in that order.
 */
export async function applianceIdOf(
  tx: DbExecutor,
  name: string | null | undefined,
): Promise<string | null> {
  if (name === undefined || name === null) {
    return null;
  }
  const appliance = await holdApplianceByName(tx, name);
  if (!appliance) {
    throw new InvalidReferenceError(
      `Няма уред „${name}“. Избери друг или остави рецептата без уред.`,
    );
  }
  return appliance.id;
}

/** The input of a client with its appliance found by {@link applianceIdOf}. */
async function resolved(
  tx: DbExecutor,
  { appliance, ...input }: RecipeInput,
): Promise<ResolvedRecipeInput> {
  return { ...input, applianceId: await applianceIdOf(tx, appliance) };
}

/**
 * `createRecipe` inside a transaction the caller owns (e.g. approving a suggestion); `source` is what the approved
 * import keeps of its source (GLOSSARY: Източник на рецепта).
 */
export async function addRecipe(
  tx: DbExecutor,
  input: ResolvedRecipeInput,
  source?: ImportedSource,
): Promise<Recipe> {
  await checkReferencesExist(tx, input);
  const id = await insertRecipe(tx, ofKind(input, 'dish'), source);
  await replaceRecipeLines(tx, id, input);
  await replaceLinkedRecipes(tx, id, input.linkedRecipes);
  return getRecipe(tx, id);
}

/**
 * Replaces the whole recipe, its components and ingredient list included. With `revisionId` the form held that
 * revision (GLOSSARY: Поправка на рецепта), which the save marks `accepted` by `actingUserId`. Without `kind` or
 * `linkedRecipes` the recipe keeps the ones it has; a link to itself is an `InvalidReferenceError`.
 */
export function replaceRecipe(
  db: Db,
  id: string,
  { revisionId, ...input }: ReplaceRecipeInput,
  actingUserId: string,
): Promise<Recipe> {
  return db.transaction(async (tx) => {
    const recipe = await resolved(tx, input);
    if (revisionId !== undefined) {
      await acceptRevision(tx, revisionId, id, actingUserId);
    }
    return saveRecipe(tx, id, recipe);
  });
}

/** `replaceRecipe` inside a transaction the caller owns, without a revision. */
export async function saveRecipe(
  tx: DbExecutor,
  id: string,
  input: ResolvedRecipeInput,
): Promise<Recipe> {
  await checkReferencesExist(tx, input);
  if (input.linkedRecipes?.some((linked) => linked.id === id)) {
    throw new InvalidReferenceError('Рецептата не може да върви със себе си');
  }
  const kind = await lockRecipeKind(tx, id);
  if (kind === undefined) {
    throw new NotFoundError(NO_SUCH_RECIPE);
  }
  await updateRecipe(tx, id, ofKind(input, kind));
  await replaceRecipeLines(tx, id, input);
  await replaceLinkedRecipes(tx, id, input.linkedRecipes);
  return getRecipe(tx, id);
}

/**
 * Archives (`archived = true`) or brings back a recipe; archiving again keeps the first date. One conditional UPDATE
 * in a transaction, so concurrent requests cannot overwrite each other's date.
 */
export function setRecipeArchived(
  db: Db,
  id: string,
  archived: boolean,
): Promise<Recipe> {
  return db.transaction(async (tx) => {
    await setRecipeArchivedAt(tx, id, archived);
    return getRecipe(tx, id);
  });
}

/**
 * GLOSSARY: Оценка. Rates a recipe (`null` takes the rating back); archived recipes too. No change signal: the rating
 * is on the recipe, not on a meal, so the menu has not changed.
 */
export function rateRecipe(
  db: Db,
  id: string,
  rating: Rating | null,
): Promise<Recipe> {
  return db.transaction(async (tx) => {
    if (!(await setRecipeRating(tx, id, rating))) {
      throw new NotFoundError(NO_SUCH_RECIPE);
    }
    return getRecipe(tx, id);
  });
}

async function checkReferencesExist(
  db: DbExecutor,
  input: ResolvedRecipeInput,
): Promise<void> {
  const ids = [...new Set(input.ingredients.map((line) => line.ingredientId))];
  const existing = await existingIngredientIds(db, ids);
  if (ids.some((id) => !existing.has(id))) {
    throw new InvalidReferenceError('Рецептата сочи непознат продукт');
  }
  const photoIds = stepPhotoIds(input.steps);
  const photos = await existingStepPhotoIds(db, photoIds);
  if (photoIds.some((id) => !photos.has(id))) {
    throw new InvalidReferenceError(
      'Стъпка сочи снимка, която я няма. Добави снимката пак.',
    );
  }
  const linkedIds = (input.linkedRecipes ?? []).map((linked) => linked.id);
  const recipes = await existingRecipeIds(db, linkedIds);
  if (linkedIds.some((id) => !recipes.has(id))) {
    throw new InvalidReferenceError('„Върви с“ сочи непозната рецепта');
  }
}
