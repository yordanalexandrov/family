import {
  type AlreadyImported,
  canonicalTitle,
  IMPORT_FIRST_LINE_MAX,
  type ImportedSuggestion,
  type ImportPayload,
  nonEmptyLines,
  normalizeSourceUrl,
  type RecipeImportParams,
  type RecipeImportRequest,
} from '@family/shared';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  isNotNull,
  isNull,
  not,
  sql,
} from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import {
  recipe,
  recipeImportRequest,
  recipeSuggestion,
} from '../schema/food.js';
import { toImportedSuggestion } from './recipe-suggestions.js';

/**
 * Whether the recipe was made of a separated part of an import, so it has the link of its main recipe. `recipe.id` is
 * written with its table: among the selected columns Drizzle leaves the table out, and `id` would be the suggestion's.
 */
const isSeparatedPart = sql<boolean>`exists (
  select 1 from recipe_suggestion, jsonb_path_query(recipe_suggestion.payload, '$.parts[*].createdRecipeId') created
    where created #>> '{}' = ${recipe}.id::text
)`;

type RequestRow = typeof recipeImportRequest.$inferSelect;

/** The request with its one suggestion's id and title, when there is one. */
const requestColumns = {
  ...getTableColumns(recipeImportRequest),
  suggestionId: recipeSuggestion.id,
  title: sql<string | null>`${recipeSuggestion.payload} ->> 'title'`,
};

type RequestWithSuggestion = RequestRow & {
  suggestionId: string | null;
  title: string | null;
};

/** The first non-empty line of pasted text, trimmed and cut to `IMPORT_FIRST_LINE_MAX`; none for empty text. */
function firstLineOf(text: string | null): string | undefined {
  const line = text === null ? undefined : nonEmptyLines(text)[0];
  return line === undefined
    ? undefined
    : [...line].slice(0, IMPORT_FIRST_LINE_MAX).join('');
}

/**
 * API shape of an import: DB nulls of optional fields become absent, dates ISO strings; of the source text only its
 * first line goes out.
 */
function toRequest(row: RequestWithSuggestion): RecipeImportRequest {
  return {
    id: row.id,
    status: row.status,
    error: row.error ?? undefined,
    source: row.source,
    url: row.url ?? undefined,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? undefined,
    suggestionId: row.suggestionId ?? undefined,
    title: row.title ?? undefined,
    noResults: row.noResults ?? undefined,
    firstLine: firstLineOf(row.text),
  };
}

function selectRequests(db: DbExecutor) {
  return db
    .select(requestColumns)
    .from(recipeImportRequest)
    .leftJoin(
      recipeSuggestion,
      eq(recipeSuggestion.importRequestId, recipeImportRequest.id),
    );
}

/**
 * A new `pending` import; the pasted text, the link and the ids of the stored photos (`source_photo`) are kept with it.
 * The link of pasted text is the source as it stays (`normalizeSourceUrl`); a link to fetch is kept as pasted until its
 * page gives the final URL.
 */
export async function insertImportRequest(
  db: DbExecutor,
  params: RecipeImportParams,
  requestedBy: string,
): Promise<RecipeImportRequest> {
  const [row] = await db
    .insert(recipeImportRequest)
    .values({
      source: params.kind,
      url:
        params.kind === 'url'
          ? params.url
          : params.kind === 'text' && params.url
            ? normalizeSourceUrl(params.url)
            : null,
      text: params.kind === 'text' ? params.text : null,
      photos: params.kind === 'photo' ? params.photos : [],
      requestedBy,
    })
    .returning();
  if (!row) {
    throw new Error('insert into recipe_import_request returned no row');
  }
  return toRequest({ ...row, suggestionId: null, title: null });
}

export async function findImportRequest(
  db: DbExecutor,
  id: string,
): Promise<RecipeImportRequest | undefined> {
  const [row] = await selectRequests(db)
    .where(eq(recipeImportRequest.id, id))
    .limit(1);
  return row && toRequest(row);
}

/** The latest imports, newest first. */
export async function listImportRequests(
  db: DbExecutor,
  limit: number,
): Promise<RecipeImportRequest[]> {
  const rows = await selectRequests(db)
    .orderBy(desc(recipeImportRequest.createdAt))
    .limit(limit);
  return rows.map(toRequest);
}

/** The agent's reason why the source has no recipe. */
export async function setImportNoResults(
  db: DbExecutor,
  id: string,
  reason: string,
): Promise<void> {
  await db
    .update(recipeImportRequest)
    .set({ noResults: reason })
    .where(eq(recipeImportRequest.id, id));
}

/** What an import kept of its source: the pasted text (and its link), the link to fetch, or the ids of its photos. */
export type ImportSource =
  | Extract<RecipeImportParams, { kind: 'text' | 'photo' }>
  | { kind: 'url'; url: string };

export async function findImportSource(
  db: DbExecutor,
  id: string,
): Promise<ImportSource> {
  const [row] = await db
    .select({
      source: recipeImportRequest.source,
      url: recipeImportRequest.url,
      text: recipeImportRequest.text,
      photos: recipeImportRequest.photos,
    })
    .from(recipeImportRequest)
    .where(eq(recipeImportRequest.id, id))
    .limit(1);
  if (row?.source === 'url' && row.url !== null) {
    return { kind: 'url', url: row.url };
  }
  if (row?.source === 'photo') {
    return { kind: 'photo', photos: row.photos };
  }
  if (!row || row.text === null) {
    throw new Error(`recipe_import_request ${id} has no text`);
  }
  return {
    kind: 'text',
    text: row.text,
    ...(row.url === null ? {} : { url: row.url }),
  };
}

/**
 * The page's final URL after redirects, as `normalizeSourceUrl` gives it: the link the import (and its suggestion's
 * review, then the recipe) keeps from now on.
 */
export async function setImportUrl(
  db: DbExecutor,
  id: string,
  url: string,
): Promise<void> {
  await db
    .update(recipeImportRequest)
    .set({ url })
    .where(eq(recipeImportRequest.id, id));
}

/** A recipe of the registry that a new one would repeat. */
export interface SameRecipe {
  id: string;
  title: string;
  sourceUrl: string | null;
  archived: boolean;
}

/**
 * Serializes the creating of recipes by the external chat until the transaction ends, so that {@link findSameRecipes}
 * still holds when the row is inserted. One lock for all: a title and a link can each match another recipe.
 */
export async function lockRecipeCreation(db: DbExecutor): Promise<void> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtext('recipe_creation'))`,
  );
}

/**
 * The recipes, the archived too, with the canonical title of `title` or the source link `sourceUrl` (compared as in
 * {@link findSourceUrlMatches}, so a separated part never matches by its link): the active first, then the oldest.
 */
export async function findSameRecipes(
  db: DbExecutor,
  { title, sourceUrl }: { title: string; sourceUrl?: string | null },
): Promise<SameRecipe[]> {
  const wantedTitle = canonicalTitle(title);
  const wantedUrl = sourceUrl ? normalizeSourceUrl(sourceUrl) : null;
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      sourceUrl: recipe.sourceUrl,
      archivedAt: recipe.archivedAt,
      separatedPart: isSeparatedPart,
    })
    .from(recipe)
    .orderBy(
      sql`${recipe.archivedAt} is not null`,
      asc(recipe.createdAt),
      asc(recipe.id),
    );
  return rows
    .filter(
      (row) =>
        canonicalTitle(row.title) === wantedTitle ||
        (wantedUrl !== null &&
          row.sourceUrl !== null &&
          !row.separatedPart &&
          normalizeSourceUrl(row.sourceUrl) === wantedUrl),
    )
    .map(({ id, title, sourceUrl, archivedAt }) => ({
      id,
      title,
      sourceUrl,
      archived: archivedAt !== null,
    }));
}

/**
 * The recipe (not archived) and the proposed suggestion whose source link is `url`, compared by
 * `normalizeSourceUrl`: the link of an imported suggestion is its import's (the final URL), a suggested one's is in
 * its payload. A recipe made of a separated part has the link of its main one and is never the match, also when the
 * main one is archived. Few rows, so they are compared here rather than in SQL.
 */
export async function findSourceUrlMatches(
  db: DbExecutor,
  url: string,
): Promise<Pick<AlreadyImported, 'recipe' | 'suggestion'>> {
  const wanted = normalizeSourceUrl(url);
  const same = (candidate: string | null) =>
    candidate !== null && normalizeSourceUrl(candidate) === wanted;

  const recipes = await db
    .select({ id: recipe.id, title: recipe.title, url: recipe.sourceUrl })
    .from(recipe)
    .where(
      and(
        isNull(recipe.archivedAt),
        isNotNull(recipe.sourceUrl),
        not(isSeparatedPart),
      ),
    );
  const suggestions = await db
    .select({
      id: recipeSuggestion.id,
      title: sql<string>`${recipeSuggestion.payload} ->> 'title'`,
      requestId: recipeSuggestion.requestId,
      importRequestId: recipeSuggestion.importRequestId,
      url: sql<
        string | null
      >`coalesce(${recipeImportRequest.url}, ${recipeSuggestion.payload} ->> 'sourceUrl')`,
    })
    .from(recipeSuggestion)
    .leftJoin(
      recipeImportRequest,
      eq(recipeSuggestion.importRequestId, recipeImportRequest.id),
    )
    .where(eq(recipeSuggestion.status, 'proposed'));

  const matchedRecipe = recipes.find((row) => same(row.url));
  const matchedSuggestion = suggestions.find((row) => same(row.url));
  return {
    ...(matchedRecipe
      ? { recipe: { id: matchedRecipe.id, title: matchedRecipe.title } }
      : {}),
    ...(matchedSuggestion
      ? {
          suggestion: {
            id: matchedSuggestion.id,
            title: matchedSuggestion.title,
            ...(matchedSuggestion.importRequestId
              ? { importRequestId: matchedSuggestion.importRequestId }
              : matchedSuggestion.requestId
                ? { requestId: matchedSuggestion.requestId }
                : {}),
          },
        }
      : {}),
  };
}

/** Stores the one suggestion of an import. */
export async function insertImportedSuggestion(
  db: DbExecutor,
  importRequestId: string,
  payload: ImportPayload,
): Promise<void> {
  await db
    .insert(recipeSuggestion)
    .values({ importRequestId, position: 0, payload });
}

export async function findImportedSuggestion(
  db: DbExecutor,
  importRequestId: string,
): Promise<ImportedSuggestion | undefined> {
  const [row] = await db
    .select()
    .from(recipeSuggestion)
    .where(eq(recipeSuggestion.importRequestId, importRequestId))
    .limit(1);
  return row && toImportedSuggestion(row);
}
