import { randomUUID } from 'node:crypto';
import {
  type NormalizedRecipe,
  type NormalizedStep,
  normalizeSourceUrl,
  type RecipeImportDetail,
  type RecipeImportParams,
  type RecipeImportRequest,
  type RecipeNormalizeInput,
  type RecipeNormalizeOutput,
  type RecipeNormalizeSource,
  withoutSameServingsComponents,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import {
  findIngredientsByIds,
  listRegistryIngredients,
} from '../db/repositories/ingredients.js';
import {
  findImportedSuggestion,
  findImportRequest,
  findImportSource,
  findSourceUrlMatches,
  insertImportedSuggestion,
  insertImportRequest,
  listImportRequests,
  setImportNoResults,
  setImportUrl,
} from '../db/repositories/recipe-imports.js';
import {
  existingSourcePhotoIds,
  findSourcePhotosData,
  insertSourcePhotos,
} from '../db/repositories/source-photos.js';
import { recipeImportRequest } from '../db/schema/food.js';
import type { ContractImage } from '../openclaw/client.js';
import {
  ContractRequestFailure,
  type ContractRequestHandle,
  type ContractRequestStore,
} from './contract-requests.js';
import {
  AlreadyImportedError,
  InvalidReferenceError,
  NotFoundError,
} from './errors.js';
import { recipeAndParts } from './import-parts.js';
import {
  type PreparedStepPhotos,
  prepareStepPhotos,
  stepsWithPhotos,
  withDroppedPhotos,
} from './imported-step-photos.js';
import { readRecipePage, type StepImages } from './recipe-page/index.js';
import { withDuplicateOf } from './recipe-suggestions.js';
import { sourcePhotoJpeg } from './source-photos.js';

const NO_SUCH_IMPORT = 'Няма такова внасяне';

/**
 * What the api imports: the client's JSON (text, link, or as `photo` the ids of photos already stored with an earlier
 * import), or as `upload` the new photos of the multipart form (one photo, or the parts of a long screenshot, in their
 * order) as they were uploaded.
 */
export type ImportParams =
  | RecipeImportParams
  | { kind: 'upload'; uploadedPhotos: Buffer[] };

/**
 * What the store inserts: as `upload` the new photos as the api keeps them, made ready (`sourcePhotoJpeg`) outside its
 * transaction.
 */
export type StoredImportParams =
  | RecipeImportParams
  | { kind: 'upload'; keptPhotos: Buffer[] };

/** `recipe.normalize` as AI requests (GLOSSARY: Внасяне на рецепта), registered in `buildApp()`. */
export type RecipeImportRequests = ContractRequestHandle<
  StoredImportParams,
  RecipeImportRequest
>;

/**
 * How imports are stored: the input is the source plus the whole registry (id, name, base unit); a valid answer stores
 * its one recipe as a suggestion of the import, or ends `no_results` when the agent says the source has none. A link
 * already in the registry is refused before anything is stored (409 `already_imported`, unless `force`); the page of a
 * link is fetched and read when the run starts (`recipe-page/`), and a page that will not open ends the run
 * `fetch_blocked` or `fetch_failed` without asking the agent. The photos of an import are stored with it
 * (`source_photo`, ADR-0016), in their order; its run reads them (`load`) and sends them to the agent as images next to
 * the input (`{ kind: 'photo' }`), the same for the client's retry and after a restart. A new import of photos already
 * stored (the retry of a failed one) points at the same rows in their order, without copying them; an id that is not
 * stored is 400 `invalid_reference`. Approval and rejection of the
 * suggestion are the suggestions' own (`app.recipeSuggestions`).
 *
 * A page's step photos (GLOSSARY: Снимка на стъпка) go to the agent as references only. Their URLs stay with what the
 * run loaded (`load`), in memory; once the agent has answered, the photos it chose are downloaded and made ready
 * (`prepare`, outside the transaction) and stored with the suggestion, and the note of the suggestion says how many
 * were dropped, those of its separated parts too. Each part is stored in the suggestion with an id of its own.
 */
export function createRecipeImportStore(): ContractRequestStore<
  StoredImportParams,
  RecipeImportRequest,
  RecipeNormalizeInput,
  RecipeNormalizeOutput,
  string,
  PreparedStepPhotos,
  AgentSource
> {
  return {
    table: recipeImportRequest,
    async insert(tx, params, requestedBy) {
      switch (params.kind) {
        case 'upload': {
          const photos = await insertSourcePhotos(tx, params.keptPhotos);
          return insertImportRequest(
            tx,
            { kind: 'photo', photos },
            requestedBy,
          );
        }
        case 'photo': {
          // The new import points at the same rows, in their order; it copies nothing.
          const stored = await existingSourcePhotoIds(tx, params.photos);
          if (params.photos.some((id) => !stored.has(id))) {
            throw new InvalidReferenceError('Няма такава снимка');
          }
          return insertImportRequest(tx, params, requestedBy);
        }
        case 'url': {
          if (!params.force) {
            const matches = await findSourceUrlMatches(tx, params.url);
            if (matches.recipe || matches.suggestion) {
              throw new AlreadyImportedError(
                matches.recipe
                  ? `Вече е в регистъра: ${matches.recipe.title}`
                  : `Вече чака одобрение: ${matches.suggestion?.title}`,
                matches,
              );
            }
          }
          return insertImportRequest(tx, params, requestedBy);
        }
        case 'text':
          return insertImportRequest(tx, params, requestedBy);
      }
    },
    find: findImportRequest,

    images({ images }) {
      return images ?? [];
    },

    load(db, request) {
      return agentSource(db, request.id);
    },

    async buildInput(db, _request, { source }) {
      return { source, ingredients: await listRegistryIngredients(db) };
    },

    async prepare(output, { stepImages }, signal) {
      return stepImages && output.recipe
        ? prepareStepPhotos(stepImages, stepsOfAll(output.recipe), signal)
        : new Map();
    },

    async onDone(tx, request, output, prepared) {
      if (output.recipe) {
        const recipe = withoutSameServingsComponents(output.recipe);
        const { steps, dropped } = await stepsWithPhotos(
          tx,
          stepsOfAll(recipe),
          prepared,
        );
        // `steps` is in the order of `stepsOfAll`: the recipe and then each part removes its own from the front.
        const takeSteps = (count: number) => steps.splice(0, count);
        await insertImportedSuggestion(tx, request.id, {
          ...recipe,
          assumptions: withDroppedPhotos(recipe.assumptions, dropped),
          steps: takeSteps(recipe.steps.length),
          parts: recipe.parts.map((part) => ({
            ...part,
            id: randomUUID(),
            steps: takeSteps(part.steps.length),
          })),
        });
      }
    },

    noResults(output) {
      return output.noResults;
    },

    async onNoResults(tx, request, reason) {
      await setImportNoResults(tx, request.id, reason);
    },
  };
}

/** The steps of the recipe and of its separated parts, in their order: their photos are stored and counted together. */
function stepsOfAll(recipe: NormalizedRecipe): NormalizedStep[] {
  return recipeAndParts(recipe).flatMap(({ steps }) => steps);
}

/**
 * The source the agent reads, the stored photos of a photo import that go with it, and the URLs of the step photos of a
 * page by their references in it.
 */
interface AgentSource {
  source: RecipeNormalizeSource;
  images?: ContractImage[];
  stepImages?: StepImages;
}

/**
 * Pasted text goes to the agent as it is; photos as their stored JPEGs, in their order; a link as the page read from
 * it, whose final URL the import keeps normalised (no utm, `#` or trailing `/`; one spelling of its escapes), with the
 * URLs of the step photos of its JSON-LD or its text by the references the agent gets instead.
 */
async function agentSource(db: DbExecutor, id: string): Promise<AgentSource> {
  const source = await findImportSource(db, id);
  if (source.kind === 'text') {
    return { source };
  }
  if (source.kind === 'photo') {
    const photos = await findSourcePhotosData(db, source.photos);
    return {
      source: { kind: 'photo' },
      images: photos.map((data) => ({ mediaType: 'image/jpeg', data })),
    };
  }
  const page = await readRecipePage(source.url);
  if (!page.ok) {
    throw new ContractRequestFailure(
      page.failure,
      `${page.reason}: ${page.url}`,
    );
  }
  const url = normalizeSourceUrl(page.url);
  if (url !== source.url) {
    await setImportUrl(db, id, url);
  }
  return {
    source: page.jsonLd
      ? { kind: 'page', url, jsonLd: page.jsonLd }
      : { kind: 'page', url, text: page.text },
    ...(page.stepImages ? { stepImages: page.stepImages } : {}),
  };
}

export interface RecipeImportsService {
  /** Stores a `pending` import and starts its run in the background; the import is returned at once. */
  requestImport(
    params: ImportParams,
    actingUserId: string,
  ): Promise<RecipeImportRequest>;
  listImports(limit: number): Promise<RecipeImportRequest[]>;
  /** The import, its suggestion once done, and the registry ingredients its lines (and its parts') are linked to. */
  getImport(id: string): Promise<RecipeImportDetail>;
}

/** Imports of recipes (GLOSSARY: Внасяне на рецепта); created once in `buildApp()` as `app.recipeImports`. */
export function createRecipeImportsService({
  db,
  requests,
}: {
  db: Db;
  requests: RecipeImportRequests;
}): RecipeImportsService {
  return {
    async requestImport(params, actingUserId) {
      if (params.kind !== 'upload') {
        return requests.request(params, actingUserId);
      }
      // One at a time: each decodes up to 50 megapixels.
      const keptPhotos: Buffer[] = [];
      for (const photo of params.uploadedPhotos) {
        keptPhotos.push(await sourcePhotoJpeg(photo));
      }
      return requests.request({ kind: 'upload', keptPhotos }, actingUserId);
    },

    listImports(limit) {
      return listImportRequests(db, limit);
    },

    async getImport(id) {
      const request = await requests.get(id);
      if (!request) {
        throw new NotFoundError(NO_SUCH_IMPORT);
      }
      const found = await findImportedSuggestion(db, id);
      const [suggestion] = found ? await withDuplicateOf(db, [found]) : [];
      const linked = suggestion
        ? recipeAndParts(suggestion.payload)
            .flatMap(({ ingredients }) => ingredients)
            .flatMap((line) => line.ingredientId ?? [])
        : [];
      const source = await findImportSource(db, id);
      return {
        request,
        ...(source.kind === 'text' ? { text: source.text } : {}),
        ...(source.kind === 'photo' ? { photos: source.photos } : {}),
        ...(suggestion ? { suggestion } : {}),
        ingredients: await findIngredientsByIds(db, [...new Set(linked)]),
      };
    },
  };
}
