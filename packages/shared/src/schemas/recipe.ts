import { z } from 'zod';
import {
  checkComponents,
  lineComponentSchema,
  recipeComponentsSchema,
} from '../food/component.js';
import { prepTimeRangeSchema } from '../food/prep-time.js';
import { preparationSchema } from '../food/preparation.js';
import { recipeKindSchema } from '../food/recipe-kind.js';
import { tagSchema } from '../food/tags.js';
import {
  checkPinchQuantity,
  quantitySchema,
  unitSchema,
} from '../food/units.js';
import { APPLIANCE_NAME_MAX } from './appliance.js';
import { ingredientSchema } from './ingredient.js';

/** Approximate nutrition per 100 g, shown with "≈". */
export const nutritionSchema = z.object({
  kcal: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
});

export type Nutrition = z.infer<typeof nutritionSchema>;

const recipeIngredientFields = {
  ingredientId: z.uuid(),
  quantity: quantitySchema,
  unit: unitSchema,
  note: z.string().optional(),
  /** GLOSSARY: Компонент. The line's component by its index in `components`; `null` for a main line. */
  component: lineComponentSchema,
};

/** One ingredient line of a recipe; a pinch has `quantity: null`. */
export const recipeIngredientSchema = z
  .object(recipeIngredientFields)
  .superRefine(checkPinchQuantity);

export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;

/**
 * A recipe title as it is compared: trimmed, lower case, single spaces. Recipes and suggestions with the same canonical
 * title are the same recipe (an approve or import warns about it); the title itself is kept as written.
 */
export function canonicalTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * One step of a recipe or of a stored suggestion: its text and, optionally, its photo (GLOSSARY: Снимка на стъпка) by
 * id. The AI contracts give no photo ids: `recipe.suggest` gives steps as text (the api turns them into steps with
 * {@link stepsOfText}), `recipe.normalize` gives `{ text, image }` with `image` the reference of a page's photo, which the
 * api downloads and stores as a photo of the step when it stores the suggestion.
 */
export const recipeStepSchema = z.object({
  text: z.string().trim().min(1),
  photoId: z.uuid().optional(),
});

export type RecipeStep = z.infer<typeof recipeStepSchema>;

/** Steps of text (as the AI contracts give them) as steps without photos, in the same order. */
export function stepsOfText(steps: readonly string[]): RecipeStep[] {
  return steps.map((text) => ({ text }));
}

/** Longest yield of a recipe („около 300 мл“). */
export const YIELD_TEXT_MAX = 60;

/** Longest tips of a recipe. */
export const TIPS_MAX = 500;

/** An optional text a client may set or remove: trimmed, blank and `null` mean none (`null`), left out stays left out. */
function removableTextSchema(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((text) => text || null)
    .optional();
}

/** At most this many linked recipes (GLOSSARY: Свързана рецепта) in one recipe. */
export const LINKED_RECIPES_MAX = 5;

/** How many recipes an approval links: those of the registry (`existingIds`), each once, and `created` new ones. */
export function countLinkedRecipes(
  existingIds: readonly string[],
  created: number,
): number {
  return new Set(existingIds).size + created;
}

/** A link to another recipe of the registry as a client sends it; the title and the rest of a read link are ignored. */
export const linkedRecipeInputSchema = z.object({ id: z.uuid() });

/**
 * The fields of {@link recipeInputSchema} without its object-level rules, for schemas that extend it (a refined Zod
 * object cannot be extended); refine them again with `checkComponents`.
 */
export const recipeInputFieldsSchema = z.object({
  title: z.string().trim().min(1),
  /**
   * GLOSSARY: Вид на рецептата. Left out (an older client), a new recipe is a `dish` and a replaced one keeps its kind.
   * The api drops the slot tags of any other kind.
   */
  kind: recipeKindSchema.optional(),
  servings: z.int().min(1),
  /**
   * GLOSSARY: Добив. In words and only shown, never part of a calculation. `null` removes it; left out, a replaced
   * recipe keeps its own.
   */
  yieldText: removableTextSchema(YIELD_TEXT_MAX),
  /** GLOSSARY: Съвети. `null` removes them; left out, a replaced recipe keeps its own. */
  tips: removableTextSchema(TIPS_MAX),
  steps: z.array(recipeStepSchema).min(1),
  sourceUrl: z.url().optional(),
  /**
   * GLOSSARY: Източник на рецепта. Only its removal: `null` drops the pasted text. The api writes the text itself when an
   * import is approved; a client never sends one. Left out, the recipe keeps its text.
   */
  sourceText: z.null().optional(),
  /** GLOSSARY: Източник на рецепта. Only its removal: `[]` drops the photos. Left out, the recipe keeps them. */
  sourcePhotos: z.tuple([]).optional(),
  prepMinutes: z.int().positive().optional(),
  tags: z.array(tagSchema),
  nutritionPer100g: nutritionSchema.optional(),
  /**
   * The household appliance (GLOSSARY: Уред) the recipe is for, by its name as in „Настройки“; absent for the oven or
   * the hob. The api keeps a link to the appliance: a new name shows here, a removed appliance leaves the recipe
   * without one, and a name the household does not have is refused.
   */
  appliance: z.string().trim().min(1).max(APPLIANCE_NAME_MAX).optional(),
  /** GLOSSARY: Подготовка. A client that does not send it (and a recipe from before it) has none. */
  preparation: preparationSchema.default([]),
  /**
   * GLOSSARY: Компонент. Parts with their own servings, in order; their lines are the `ingredients` that point at them.
   * A client that does not send it (and a recipe from before it) has none.
   */
  components: recipeComponentsSchema,
  /**
   * GLOSSARY: Свързана рецепта (ADR-0019). Other recipes of any kind that go with this one, in order, each once. The
   * links are not followed: a linked recipe may link back. `[]` removes them; left out (an older client), a replaced
   * recipe keeps its own.
   */
  linkedRecipes: z
    .array(linkedRecipeInputSchema)
    .max(LINKED_RECIPES_MAX)
    .refine(
      (links) => new Set(links.map(({ id }) => id)).size === links.length,
      {
        message: 'Една рецепта е свързана най-много веднъж',
      },
    )
    .optional(),
  ingredients: z.array(recipeIngredientSchema),
});

/** What the client sends to create or replace a recipe (GLOSSARY: Рецепта). Titles are not unique. */
export const recipeInputSchema =
  recipeInputFieldsSchema.superRefine(checkComponents);

export type RecipeInput = z.infer<typeof recipeInputSchema>;

/** A body of `POST /api/recipes` as a client may write it: the fields with a default (`components`, `component`) may be left out. */
export type RecipeInputBody = z.input<typeof recipeInputSchema>;

/**
 * `PUT /api/recipes/:id`: the recipe and, when the form holds an accepted revision (GLOSSARY: Поправка на рецепта),
 * its id; the save marks it `accepted`. 409 `revision_stale` (`revisionStaleSchema`) when the recipe was saved after
 * the revision was asked for: nothing is saved.
 */
export const replaceRecipeInputSchema = recipeInputFieldsSchema
  .extend({
    revisionId: z.uuid().optional(),
  })
  .superRefine(checkComponents);

export type ReplaceRecipeInput = z.infer<typeof replaceRecipeInputSchema>;

/**
 * A stored ingredient line with its ingredient (name, base unit, aisle) joined in. It is a superset of
 * `RecipeIngredient`, so the lines of a fetched recipe can be sent back as input unchanged.
 */
export const recipeLineSchema = z.object({
  ...recipeIngredientFields,
  ingredient: ingredientSchema,
});

export type RecipeLine = z.infer<typeof recipeLineSchema>;

/** GLOSSARY: Оценка. The family's 1–5 stars for a recipe; one per recipe, anyone changes it. */
export const ratingSchema = z.int().min(1).max(5);

export type Rating = z.infer<typeof ratingSchema>;

/** `PUT /api/recipes/:id/rating`; `DELETE` on the same path makes the recipe unrated again. */
export const putRatingSchema = z.object({ rating: ratingSchema });

export type PutRating = z.infer<typeof putRatingSchema>;

/**
 * The open revision of a recipe (GLOSSARY: Поправка на рецепта, „Поправка чака преглед“): `pending`, or `done` with a
 * revised recipe and no decision yet. A recipe has at most one.
 */
export const openRevisionSchema = z.object({
  id: z.uuid(),
  status: z.enum(['pending', 'done']),
});

export type OpenRevision = z.infer<typeof openRevisionSchema>;

/**
 * GLOSSARY: Свързана рецепта. A linked recipe as the recipe that links it carries it. An archived one stays linked, with
 * its `archivedAt`.
 */
export const linkedRecipeSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  kind: recipeKindSchema,
  archivedAt: z.iso.datetime().nullable(),
});

export type LinkedRecipe = z.infer<typeof linkedRecipeSchema>;

/**
 * A recipe in the registry; archived ones keep `archivedAt` and are hidden by default. `rating` is `null` while the
 * recipe is unrated; it is not part of `RecipeInput`, so replacing a recipe keeps it.
 */
export const recipeSchema = recipeInputFieldsSchema.extend({
  kind: recipeKindSchema,
  ingredients: z.array(recipeLineSchema),
  /** GLOSSARY: Свързана рецепта. In order; `[]` without any. */
  linkedRecipes: z.array(linkedRecipeSchema),
  /** GLOSSARY: Добив. `null` without one. */
  yieldText: z.string().nullable(),
  /** GLOSSARY: Съвети. `null` without them. */
  tips: z.string().nullable(),
  /** GLOSSARY: Източник на рецепта. The pasted text of the import the recipe came from; `null` without one. */
  sourceText: z.string().nullable(),
  /** GLOSSARY: Източник на рецепта. The ids of its photos, in order; `[]` without them. */
  sourcePhotos: z.array(z.uuid()),
  id: z.uuid(),
  archivedAt: z.iso.datetime().nullable(),
  rating: ratingSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  openRevision: openRevisionSchema.nullable(),
});

export type Recipe = z.infer<typeof recipeSchema>;

export const recipeResponseSchema = z.object({ recipe: recipeSchema });

export type RecipeResponse = z.infer<typeof recipeResponseSchema>;

/** One row of the registry list, without ingredients and steps. */
export const recipeSummarySchema = recipeSchema.pick({
  id: true,
  title: true,
  kind: true,
  servings: true,
  prepMinutes: true,
  tags: true,
  archivedAt: true,
  rating: true,
  openRevision: true,
});

export type RecipeSummary = z.infer<typeof recipeSummarySchema>;

/** A query parameter that may repeat (`?tag=lunch&tag=dinner`): one value arrives as a string, several as an array. */
function repeated<T extends z.ZodType>(item: T) {
  return z.preprocess(
    (value) => (value === undefined || Array.isArray(value) ? value : [value]),
    z.array(item).default([]),
  );
}

/** Order of `GET /api/recipes`: by title, or best rated first with the unrated last (by title within a rating). */
export const recipesSortSchema = z.enum(['title', 'rating']);

export type RecipesSort = z.infer<typeof recipesSortSchema>;

/** The items of `item` in an array; anything else (not an array, a value no longer known) drops out. */
function knownItems<T extends z.ZodType>(item: T) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.filter(
        (value): value is z.output<T> => item.safeParse(value).success,
      ),
    );
}

/**
 * The filters of the recipe registry a screen keeps between visits (web: `family.recipeFilters`). Lenient by field: a
 * value an older version wrote or someone edited drops out, the rest stays.
 */
export const recipeFiltersSchema = z.object({
  kinds: knownItems(recipeKindSchema),
  tags: knownItems(tagSchema),
  times: knownItems(prepTimeRangeSchema),
  includeArchived: z.boolean().catch(false),
  sort: recipesSortSchema.catch('title'),
});

/**
 * `GET /api/recipes`: `q` matches anywhere in the title ignoring case. `kind` repeats: recipes of any of the
 * kinds, every kind without it. `tag` repeats: slot tags match any of them
 * (обяд или вечеря), the other tags all of them. `time` repeats: recipes whose prep time is in any of the intervals
 * (a recipe without a time does not match).
 */
export const recipesQuerySchema = z.object({
  q: z.string().trim().optional(),
  kind: repeated(recipeKindSchema),
  tag: repeated(tagSchema),
  time: repeated(prepTimeRangeSchema),
  includeArchived: z.stringbool().default(false),
  sort: recipesSortSchema.default('title'),
});

export type RecipesQuery = z.infer<typeof recipesQuerySchema>;

export const recipesResponseSchema = z.object({
  recipes: z.array(recipeSummarySchema),
});

export type RecipesResponse = z.infer<typeof recipesResponseSchema>;
