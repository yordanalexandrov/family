import { z } from 'zod';
import { contractFailureSchema } from '../contracts/failure.js';
import {
  IMPORT_PARTS_MAX,
  normalizedPartSchema,
  normalizedRecipeSchema,
} from '../contracts/recipe-normalize.js';
import { suggestionSchema } from '../contracts/recipe-suggest.js';
import { contractRequestStatusSchema } from '../contracts/request.js';
import { checkComponents } from '../food/component.js';
import { prepTimeRangeSchema } from '../food/prep-time.js';
import { slotSchema, tagSchema } from '../food/tags.js';
import { dateKeySchema } from './dates.js';
import { refusalBody } from './error.js';
import {
  recipeInputFieldsSchema,
  recipeSchema,
  recipeStepSchema,
} from './recipe.js';

/** One run of `recipe.suggest` by a user (GLOSSARY: Заявка за предложения). */
export const suggestionRequestSchema = z.object({
  id: z.uuid(),
  slots: z.array(slotSchema).min(1),
  times: z.array(prepTimeRangeSchema),
  tags: z.array(tagSchema),
  hint: z.string().optional(),
  /** The menu meal the request was asked from; absent for any other request and after the meal is deleted. */
  meal: z
    .object({ id: z.uuid(), date: dateKeySchema, slot: slotSchema })
    .optional(),
  status: contractRequestStatusSchema,
  error: contractFailureSchema.optional(),
  requestedBy: z.uuid(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional(),
});

export type SuggestionRequest = z.infer<typeof suggestionRequestSchema>;

/** `verified` is reserved for a future checking contract and is not accepted yet. */
export const recipeSuggestionStatusSchema = z.enum([
  'proposed',
  'approved',
  'rejected',
]);

export type RecipeSuggestionStatus = z.infer<
  typeof recipeSuggestionStatusSchema
>;

/** What every recipe suggestion has, whichever AI request made it; approval sets `recipeId`. */
const decisionFields = {
  id: z.uuid(),
  status: recipeSuggestionStatusSchema,
  recipeId: z.uuid().optional(),
  decidedBy: z.uuid().optional(),
  decidedAt: z.iso.datetime().optional(),
};

/**
 * A recipe in the registry (not archived) with the suggestion's title, compared canonically (trimmed, lower case,
 * single spaces), as reads of a proposed suggestion give it; the review warns before a second recipe of that title.
 */
export const duplicateOfSchema = z.object({ id: z.uuid(), title: z.string() });

export type DuplicateOf = z.infer<typeof duplicateOfSchema>;

/** Worked out when a proposed suggestion is read, not stored. */
const readFields = {
  duplicateOf: duplicateOfSchema.optional(),
};

/**
 * A `Suggestion` of `recipe.suggest` as a suggestion stores it: its steps are step objects (with a place for a photo),
 * not the contract's text. One stored before the preparation (GLOSSARY: Подготовка, #283/#284) or the components
 * (GLOSSARY: Компонент, #325) reads with none.
 */
export const suggestionPayloadSchema = suggestionSchema.extend({
  steps: z.array(recipeStepSchema).min(2),
  preparation: suggestionSchema.shape.preparation.default([]),
});

export type SuggestionPayload = z.infer<typeof suggestionPayloadSchema>;

/**
 * A part separated from an imported recipe (its sauce, marinade or side) as the suggestion stores it: the contract's
 * `NormalizedPart` with step objects, and an `id` the api gives it when it stores the suggestion. The `id` names the
 * part within its suggestion and never changes; it is not the id of a recipe. `createdRecipeId` is the recipe the
 * approval made of the part: absent before it, and for a part that uses a recipe of the registry or was merged.
 */
export const importPartSchema = normalizedPartSchema.extend({
  id: z.uuid(),
  steps: z.array(recipeStepSchema).min(1),
  createdRecipeId: z.uuid().optional(),
});

export type ImportPart = z.infer<typeof importPartSchema>;

/**
 * A `NormalizedRecipe` of `recipe.normalize` as an import's suggestion stores it: its steps are step objects (with a
 * place for a photo), not the contract's text. One stored before the preparation or the components reads with none, and
 * one stored before the kind, the yield and the tips (#385) as a `dish` without them. One stored before the separated parts
 * (#397) reads with none.
 */
export const importPayloadSchema = normalizedRecipeSchema.extend({
  steps: z.array(recipeStepSchema).min(1),
  preparation: normalizedRecipeSchema.shape.preparation.default([]),
  kind: normalizedRecipeSchema.shape.kind.default('dish'),
  yieldText: normalizedRecipeSchema.shape.yieldText.default(null),
  tips: normalizedRecipeSchema.shape.tips.default(null),
  parts: z.array(importPartSchema).max(IMPORT_PARTS_MAX).default([]),
});

export type ImportPayload = z.infer<typeof importPayloadSchema>;

/** One of the 3–5 recipes returned for a suggestion request (GLOSSARY: Предложение за рецепта). */
export const recipeSuggestionSchema = z.object({
  ...decisionFields,
  ...readFields,
  origin: z.literal('suggest'),
  requestId: z.uuid(),
  payload: suggestionPayloadSchema,
});

export type RecipeSuggestion = z.infer<typeof recipeSuggestionSchema>;

/** The one recipe of an import (GLOSSARY: Внасяне на рецепта, Предложение за рецепта). */
export const importedSuggestionSchema = z.object({
  ...decisionFields,
  ...readFields,
  origin: z.literal('import'),
  importRequestId: z.uuid(),
  payload: importPayloadSchema,
  /**
   * What `duplicateOf` is for the main recipe, for each separated part by its `id`; a part without such a recipe has no
   * key, and the field is absent when none has.
   */
  partDuplicates: z.record(z.uuid(), duplicateOfSchema).optional(),
});

export type ImportedSuggestion = z.infer<typeof importedSuggestionSchema>;

/**
 * A recipe suggestion of either origin, as approval and rejection return it (`/api/recipe-suggestions/:id/…` take both):
 * `payload` is a `SuggestionPayload` (of `recipe.suggest`) or an `ImportPayload` (of `recipe.normalize`).
 */
export const anyRecipeSuggestionSchema = z.discriminatedUnion('origin', [
  recipeSuggestionSchema,
  importedSuggestionSchema,
]);

export type AnyRecipeSuggestion = z.infer<typeof anyRecipeSuggestionSchema>;

/** `POST /api/recipe-suggestions/requests` → 202: the request, still `pending`; the run goes on in the background. */
export const suggestionRequestResponseSchema = z.object({
  request: suggestionRequestSchema,
});

export type SuggestionRequestResponse = z.infer<
  typeof suggestionRequestResponseSchema
>;

/** `GET /api/recipe-suggestions/requests?limit=`: the latest requests, newest first. */
export const suggestionRequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export type SuggestionRequestsQuery = z.infer<
  typeof suggestionRequestsQuerySchema
>;

export const suggestionRequestsResponseSchema = z.object({
  requests: z.array(suggestionRequestSchema),
});

export type SuggestionRequestsResponse = z.infer<
  typeof suggestionRequestsResponseSchema
>;

/** `GET /api/recipe-suggestions/requests/:id`: the request and its suggestions in the agent's order. */
export const suggestionRequestDetailSchema = z.object({
  request: suggestionRequestSchema,
  suggestions: z.array(recipeSuggestionSchema),
});

export type SuggestionRequestDetail = z.infer<
  typeof suggestionRequestDetailSchema
>;

/** `POST /api/recipe-suggestions/:id/reject`, and the body of a 409 when the suggestion was already decided. */
export const recipeSuggestionResponseSchema = z.object({
  suggestion: anyRecipeSuggestionSchema,
});

export type RecipeSuggestionResponse = z.infer<
  typeof recipeSuggestionResponseSchema
>;

/** The source of an approved import is the api's to copy (GLOSSARY: Източник на рецепта), not the client's. */
const reviewedRecipeFieldsSchema = recipeInputFieldsSchema.omit({
  sourceText: true,
  sourcePhotos: true,
});

/**
 * What the approval does with one separated part, named by its `id` in the suggestion:
 * - `new`: a recipe with the reviewed fields. Without `kind`, `yieldText` or `tips` it takes the part's. Its link, as
 *   its whole source, is the main recipe's.
 * - `existing`: the recipe of the registry (not archived) is used as it is.
 * - `merged`: its products and steps are already in the main recipe; nothing is made or linked.
 */
export const partDecisionSchema = z.discriminatedUnion('choice', [
  z.object({
    partId: z.uuid(),
    choice: z.literal('new'),
    recipe: reviewedRecipeFieldsSchema
      .omit({ sourceUrl: true })
      .superRefine(checkComponents),
  }),
  z.object({
    partId: z.uuid(),
    choice: z.literal('existing'),
    recipeId: z.uuid(),
  }),
  z.object({ partId: z.uuid(), choice: z.literal('merged') }),
]);

export type PartDecision = z.infer<typeof partDecisionSchema>;

/**
 * `POST /api/recipe-suggestions/:id/approve`: the (edited) recipe. Without `appliance` the recipe takes the suggestion's,
 * if the household still has one with that name; `null` is none (the user chose „Без уред“). So do `yieldText` and `tips`, and without `kind` the recipe is of the
 * suggestion's, so a client with an older schema (Рецептурникът) keeps what it does not know.
 *
 * `parts` decides on every separated part of an import, each once. Left out (an older client), each part is the recipe
 * of its title in the registry (`partDuplicates`), or else a new one as the agent gave it. The new and the existing
 * recipes join `linkedRecipes`, after the ones chosen there.
 */
export const approveSuggestionInputSchema = reviewedRecipeFieldsSchema
  .extend({
    appliance: recipeInputFieldsSchema.shape.appliance
      .unwrap()
      .nullable()
      .optional(),
    /** The revision the review form holds (GLOSSARY: Поправка на рецепта); the approval marks it `accepted`. */
    revisionId: z.uuid().optional(),
    parts: z
      .array(partDecisionSchema)
      .max(IMPORT_PARTS_MAX)
      .refine(
        (parts) =>
          new Set(parts.map(({ partId }) => partId)).size === parts.length,
        { message: 'За всяка отделена част има само едно решение' },
      )
      .optional(),
  })
  .superRefine(checkComponents);

export type ApproveSuggestionInput = z.infer<
  typeof approveSuggestionInputSchema
>;

/** `POST /api/recipe-suggestions/:id/approve` → 201: the new registry recipe and the approved suggestion. */
export const approvedSuggestionResponseSchema = z.object({
  recipe: recipeSchema,
  suggestion: anyRecipeSuggestionSchema,
});

export type ApprovedSuggestionResponse = z.infer<
  typeof approvedSuggestionResponseSchema
>;

/**
 * 409 of an approval without decisions on the parts: a part that would be a new recipe has new products the registry
 * does not have (by canonical name). `products` are their names; only a person creates or links them, and nothing is saved.
 */
export const partProductsMissingSchema = refusalBody(
  'conflict',
  'part_products_missing',
  {
    parts: z
      .array(
        z.object({
          id: z.uuid(),
          title: z.string(),
          products: z.array(z.string()).min(1),
        }),
      )
      .min(1),
  },
);

/**
 * 409 of an approval whose `linkedRecipes` and parts together are more than `LINKED_RECIPES_MAX`: `count` of `max`;
 * nothing is saved.
 */
export const tooManyLinkedRecipesSchema = refusalBody(
  'conflict',
  'too_many_linked_recipes',
  { count: z.int().positive(), max: z.int().positive() },
);
