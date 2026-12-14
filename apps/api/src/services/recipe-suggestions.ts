import {
  type AnyRecipeSuggestion,
  type ApproveSuggestionInput,
  canonicalTitle,
  type ImportPayload,
  type Recipe,
  type RecipeStep,
  type RecipeSuggestInput,
  type RecipeSuggestMeal,
  type RecipeSuggestOutput,
  type RecipeSuggestParams,
  type SuggestionRequest,
  type SuggestionRequestDetail,
  stepsOfText,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import {
  holdApplianceByName,
  listEnabledApplianceNames,
} from '../db/repositories/appliances.js';
import { listIngredientNames } from '../db/repositories/ingredients.js';
import { findMeal } from '../db/repositories/menu.js';
import { findImportSource } from '../db/repositories/recipe-imports.js';
import {
  decideSuggestion,
  findSuggestionRequest,
  insertSuggestionRequest,
  insertSuggestions,
  listSuggestionRequests,
  listSuggestions,
  lockSuggestion,
  undecideSuggestion,
} from '../db/repositories/recipe-suggestions.js';
import {
  type ImportedSource,
  listActiveRecipesByTitle,
  listActiveRecipeTitles,
} from '../db/repositories/recipes.js';
import { existingStepPhotoIds } from '../db/repositories/step-photos.js';
import { recipeSuggestionRequest } from '../db/schema/food.js';
import type {
  ContractRequestHandle,
  ContractRequestStore,
} from './contract-requests.js';
import { ConflictError, NotFoundError } from './errors.js';
import {
  approveParts,
  recipeAndParts,
  withCreatedRecipes,
} from './import-parts.js';
import { agentThread, NO_SUCH_MEAL } from './menu.js';
import { acceptSuggestionRevision } from './recipe-revisions.js';
import { addRecipe, applianceIdOf } from './recipes.js';
import { stepPhotoIds } from './step-photos.js';

/**
 * What the recipe of an import keeps of its source (GLOSSARY: Източник на рецепта): the pasted text, or the ids of its
 * photos; neither for a link.
 */
async function importedSource(
  db: DbExecutor,
  importRequestId: string,
): Promise<ImportedSource> {
  const source = await findImportSource(db, importRequestId);
  return {
    text: source.kind === 'text' ? source.text : null,
    photos: source.kind === 'photo' ? source.photos : [],
  };
}

const NO_SUCH_REQUEST = 'Няма такава заявка за предложения';
const NO_SUCH_SUGGESTION = 'Няма такова предложение';
const ALREADY_DECIDED = 'Предложението вече е решено';
const ONLY_REJECTED_RESTORED = 'Само отхвърлено предложение може да се върне';

export interface RecipeSuggestionsService {
  /** Stores a `pending` request and starts its run in the background; the request is returned at once. */
  requestSuggestions(
    params: RecipeSuggestParams,
    actingUserId: string,
  ): Promise<SuggestionRequest>;
  listRequests(limit: number): Promise<SuggestionRequest[]>;
  getRequest(id: string): Promise<SuggestionRequestDetail>;
  /**
   * Copies the (edited) suggestion into the registry and marks it approved, in one transaction. Without `appliance` in
   * the input the recipe takes the suggestion's, if the household still has it; `null` is none. Without `yieldText`,
   * `tips` or `kind` it takes the suggestion's too. The separated parts of an import are approved with it and linked to
   * it (`approveParts`).
   */
  approveSuggestion(
    id: string,
    input: ApproveSuggestionInput,
    actingUserId: string,
  ): Promise<{ recipe: Recipe; suggestion: AnyRecipeSuggestion }>;
  rejectSuggestion(
    id: string,
    actingUserId: string,
  ): Promise<AnyRecipeSuggestion>;
  /** „Върни“ after „Отхвърли“: a rejected suggestion is `proposed` again. An approved one has its recipe and stays. */
  restoreSuggestion(id: string): Promise<AnyRecipeSuggestion>;
}

/** `recipe.suggest` as AI requests (GLOSSARY: Заявка за предложения), registered in `buildApp()`. */
export type SuggestionRequests = ContractRequestHandle<
  RecipeSuggestParams,
  SuggestionRequest
>;

/**
 * How `recipe.suggest` requests are stored: refused (404) for an unknown meal. The input is the request plus the
 * registry context (active recipe titles, ingredient names) and the enabled household appliances, and for a request
 * from a meal the meal with its thread, read when the request runs; a valid answer stores the suggestions in the agent's order, or ends
 * `no_results` when the agent found none.
 */
export const suggestionRequestStore: ContractRequestStore<
  RecipeSuggestParams,
  SuggestionRequest,
  RecipeSuggestInput,
  RecipeSuggestOutput
> = {
  table: recipeSuggestionRequest,

  async insert(tx, params, requestedBy) {
    if (params.mealId !== undefined && !(await findMeal(tx, params.mealId))) {
      throw new NotFoundError(NO_SUCH_MEAL);
    }
    return insertSuggestionRequest(tx, params, requestedBy);
  },

  find: findSuggestionRequest,

  async buildInput(db, request) {
    return {
      slots: request.slots,
      times: request.times.length > 0 ? request.times : undefined,
      tags: request.tags.length > 0 ? request.tags : undefined,
      hint: request.hint,
      meal: request.meal && (await mealOfRequest(db, request.meal.id)),
      existingRecipeTitles: await listActiveRecipeTitles(db),
      ingredientNames: await listIngredientNames(db),
      appliances: await listEnabledApplianceNames(db),
    };
  },

  async onDone(tx, request, output) {
    await insertSuggestions(
      tx,
      request.id,
      output.suggestions.map((suggestion) => ({
        ...suggestion,
        steps: stepsOfText(suggestion.steps),
      })),
    );
  },

  noResults(output) {
    return output.noResults;
  },
};

/** The meal of a request asked from the menu, as the agent reads it; `undefined` when it was deleted meanwhile. */
async function mealOfRequest(
  db: DbExecutor,
  mealId: string,
): Promise<RecipeSuggestMeal | undefined> {
  const meal = await findMeal(db, mealId);
  if (!meal) {
    return undefined;
  }
  return {
    date: meal.date,
    slot: meal.slot,
    current: {
      ...(meal.recipe ? { title: meal.recipe.title } : {}),
      ...(meal.note === null ? {} : { note: meal.note }),
    },
    thread: await agentThread(db, meal.id),
  };
}

/**
 * The suggestions with `duplicateOf` on each proposed one whose title a recipe in the registry already has (canonically);
 * a decided suggestion gets none, an approved one would find its own recipe. The same for the separated parts of an
 * import, in `partDuplicates`.
 */
export async function withDuplicateOf<T extends AnyRecipeSuggestion>(
  db: DbExecutor,
  suggestions: T[],
): Promise<T[]> {
  if (!suggestions.some((s) => s.status === 'proposed')) {
    return suggestions;
  }
  const byTitle = await listActiveRecipesByTitle(db);
  return suggestions.map((suggestion) => {
    if (suggestion.status !== 'proposed') {
      return suggestion;
    }
    const duplicateOf = byTitle.get(canonicalTitle(suggestion.payload.title));
    const parts =
      suggestion.origin === 'import' ? suggestion.payload.parts : [];
    const partDuplicates = parts.flatMap(({ id, title }) => {
      const duplicate = byTitle.get(canonicalTitle(title));
      return duplicate ? [[id, duplicate] as const] : [];
    });
    return {
      ...suggestion,
      ...(duplicateOf ? { duplicateOf } : {}),
      ...(partDuplicates.length > 0
        ? { partDuplicates: Object.fromEntries(partDuplicates) }
        : {}),
    };
  });
}

/**
 * The id of the household's appliance with the name the agent gave the suggestion, turned off too, held until the
 * transaction ends; `null` without a name or when it was renamed or removed meanwhile. A suggestion of an import has none.
 */
async function suggestedApplianceId(
  tx: DbExecutor,
  { payload }: AnyRecipeSuggestion,
): Promise<string | null> {
  const name = 'appliance' in payload ? payload.appliance : undefined;
  const held = name && (await holdApplianceByName(tx, name));
  return held ? held.id : null;
}

/**
 * The kind, the yield and the tips the agent gave the suggestion of an import (GLOSSARY: Вид на рецептата, Добив,
 * Съвети); nothing for one of `recipe.suggest`, which is always a dish.
 */
function importFieldsOf(
  suggestion: AnyRecipeSuggestion,
): Pick<ApproveSuggestionInput, 'kind' | 'yieldText' | 'tips'> {
  if (suggestion.origin !== 'import') {
    return {};
  }
  const { kind, yieldText, tips } = suggestion.payload;
  return { kind, yieldText, tips };
}

/**
 * Suggestion requests and the decisions on their suggestions (GLOSSARY: Заявка за предложения, Предложение за рецепта),
 * also on the one suggestion of an import (`recipe.normalize`): approval and rejection do not depend on the origin. Created once in `buildApp()` as `app.recipeSuggestions`. Requests go through `requests`, registered with
 * {@link suggestionRequestStore}.
 */
export function createRecipeSuggestionsService({
  db,
  requests,
}: {
  db: Db;
  requests: SuggestionRequests;
}): RecipeSuggestionsService {
  /** The suggestion, locked, if it has the status `expected`; otherwise 404, or 409 with `conflict` and the suggestion. */
  async function lockWith(
    tx: DbExecutor,
    id: string,
    expected: AnyRecipeSuggestion['status'],
    conflict: string,
  ): Promise<AnyRecipeSuggestion> {
    const suggestion = await lockSuggestion(tx, id);
    if (!suggestion) {
      throw new NotFoundError(NO_SUCH_SUGGESTION);
    }
    if (suggestion.status !== expected) {
      throw new ConflictError(conflict, { suggestion });
    }
    return suggestion;
  }

  return {
    requestSuggestions(params, actingUserId) {
      return requests.request(params, actingUserId);
    },

    listRequests(limit) {
      return listSuggestionRequests(db, limit);
    },

    async getRequest(id) {
      const request = await requests.get(id);
      if (!request) {
        throw new NotFoundError(NO_SUCH_REQUEST);
      }
      return {
        request,
        suggestions: await withDuplicateOf(db, await listSuggestions(db, id)),
      };
    },

    approveSuggestion(id, input, actingUserId) {
      return db.transaction(async (tx) => {
        const proposed = await lockWith(tx, id, 'proposed', ALREADY_DECIDED);
        const fromAgent = importFieldsOf(proposed);
        const {
          appliance,
          kind = fromAgent.kind,
          yieldText = fromAgent.yieldText,
          tips = fromAgent.tips,
          revisionId,
          parts: decisions,
          linkedRecipes,
          ...rest
        } = input;
        const applianceId =
          appliance === undefined
            ? await suggestedApplianceId(tx, proposed)
            : await applianceIdOf(tx, appliance);
        if (revisionId !== undefined) {
          await acceptSuggestionRevision(tx, revisionId, id, actingUserId);
        }
        const imported = proposed.origin === 'import' ? proposed : undefined;
        const source =
          imported && (await importedSource(tx, imported.importRequestId));
        const parts = await approveParts(tx, {
          parts: imported?.payload.parts ?? [],
          decisions,
          linkedRecipes,
          sourceUrl: rest.sourceUrl,
          source,
        });
        const recipe = await addRecipe(
          tx,
          {
            ...rest,
            linkedRecipes: parts.linkedRecipes,
            kind,
            yieldText,
            tips,
            applianceId,
          },
          source,
        );
        const suggestion = await decideSuggestion(tx, id, {
          status: 'approved',
          recipeId: recipe.id,
          decidedBy: actingUserId,
          ...(imported
            ? { payload: withCreatedRecipes(imported.payload, parts.created) }
            : {}),
        });
        return { recipe, suggestion };
      });
    },

    rejectSuggestion(id, actingUserId) {
      return db.transaction(async (tx) => {
        await lockWith(tx, id, 'proposed', ALREADY_DECIDED);
        return decideSuggestion(tx, id, {
          status: 'rejected',
          recipeId: null,
          decidedBy: actingUserId,
        });
      });
    },

    restoreSuggestion(id) {
      return db.transaction(async (tx) => {
        const { payload } = await lockWith(
          tx,
          id,
          'rejected',
          ONLY_REJECTED_RESTORED,
        );
        return undecideSuggestion(
          tx,
          id,
          await withoutRemovedPhotos(tx, payload),
        );
      });
    },
  };
}

/**
 * The payload of a rejected suggestion without the step photos, those of its separated parts too, that the nightly
 * cleanup removed while it was rejected (its photos were orphans then), or `undefined` when all are still there.
 * Restored, it shows and approves without them.
 */
async function withoutRemovedPhotos<P extends AnyRecipeSuggestion['payload']>(
  db: DbExecutor,
  payload: P,
): Promise<P | undefined> {
  const recipes: { steps: RecipeStep[] }[] =
    'parts' in payload ? recipeAndParts<ImportPayload>(payload) : [payload];
  const photoIds = stepPhotoIds(recipes.flatMap(({ steps }) => steps));
  const existing = await existingStepPhotoIds(db, photoIds);
  if (existing.size === photoIds.length) {
    return undefined;
  }
  const withExisting = (steps: RecipeStep[]) =>
    steps.map((step) =>
      step.photoId === undefined || existing.has(step.photoId)
        ? step
        : { text: step.text },
    );
  return {
    ...payload,
    steps: withExisting(payload.steps),
    ...('parts' in payload
      ? {
          parts: payload.parts.map((part) => ({
            ...part,
            steps: withExisting(part.steps),
          })),
        }
      : {}),
  };
}
