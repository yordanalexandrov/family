import { z } from 'zod';
import { contractFailureSchema } from '../contracts/failure.js';
import { hintSchema } from '../contracts/hint.js';
import { contractRequestStatusSchema } from '../contracts/request.js';
import { slotSchema } from '../food/tags.js';
import { EXTRA_BATCHES_MAX, extraBatchesSchema } from '../menu/extras.js';
import { voteSchema, voteValueSchema } from '../menu/votes.js';
import { isWeekStart } from '../menu/week.js';
import { dateKeySchema, instantSchema } from './dates.js';
import { refusalBody } from './error.js';
import { linkedRecipeSchema, ratingSchema } from './recipe.js';

/** The Monday that identifies a weekly menu, as `YYYY-MM-DD`. */
export const weekStartSchema = dateKeySchema.refine(isWeekStart, {
  message: 'Седмицата започва в понеделник.',
});

/** Longest note of a meal ("ядем навън", "остатъци"). */
export const MEAL_NOTE_MAX = 80;

/** Servings of a meal per user id (GLOSSARY: Порции): a whole number, 0 for someone who is away. */
export const servingsSchema = z.record(z.uuid(), z.int().min(0));

export type Servings = z.infer<typeof servingsSchema>;

/** Longest comment in a meal's thread. */
export const MEAL_COMMENT_MAX = 500;

/** A line someone wrote, or one the API wrote for a change (`systemLine`); only system lines cannot be deleted. */
export const mealCommentKindSchema = z.enum(['comment', 'system']);

export type MealCommentKind = z.infer<typeof mealCommentKindSchema>;

/**
 * One line of a meal's thread (GLOSSARY: Разговор). A system line's `authorUserId` is who made the change and its
 * `body` is the text after the author's name.
 */
export const mealCommentSchema = z.object({
  id: z.uuid(),
  mealId: z.uuid(),
  kind: mealCommentKindSchema,
  authorUserId: z.uuid(),
  body: z.string(),
  createdAt: instantSchema,
});

export type MealComment = z.infer<typeof mealCommentSchema>;

/** `POST /api/menu/meals/:id/comments`: what the acting user writes. */
export const createMealCommentSchema = z.object({
  body: z.string().trim().min(1).max(MEAL_COMMENT_MAX),
});

export type CreateMealComment = z.infer<typeof createMealCommentSchema>;

/** `GET /api/menu/meals/:id/comments`: the whole thread, oldest first. */
export const mealCommentsResponseSchema = z.object({
  comments: z.array(mealCommentSchema),
});

export const mealCommentResponseSchema = z.object({
  comment: mealCommentSchema,
});

/**
 * GLOSSARY: Допълнение към ястие (ADR-0019). A recipe attached to a meal with a recipe, as the meal carries it: the
 * recipe's title, kind, `archivedAt` and the servings it is written for, with what the day says about it.
 */
export const mealExtraSchema = linkedRecipeSchema.omit({ id: true }).extend({
  recipeId: z.uuid(),
  servings: z.int().min(1),
  /** GLOSSARY: Доза. Only of a preparation, chosen or computed for the meal's servings; `null` for a side or a dish. */
  batches: extraBatchesSchema.nullable(),
  /** „Вече е направено“: its products do not go into the shopping list. */
  ready: z.boolean(),
});

export type MealExtra = z.infer<typeof mealExtraSchema>;

/**
 * One line of a weekly menu (GLOSSARY: Ястие): a recipe from the registry, a note instead of (or next to) it, or
 * empty. `why` is the agent's one sentence; the API clears it when the recipe is changed by hand.
 */
export const mealSchema = z.object({
  id: z.uuid(),
  planId: z.uuid(),
  date: dateKeySchema,
  slot: slotSchema,
  recipeId: z.uuid().nullable(),
  note: z.string().max(MEAL_NOTE_MAX).nullable(),
  cookUserId: z.uuid().nullable(),
  servings: servingsSchema,
  why: z.string().nullable(),
  /**
   * The recipe as the menu shows it; an archived recipe stays visible in an old plan. `null` without a recipe. The
   * rating (GLOSSARY: Оценка) lets a past meal ask “Как беше?” while its recipe is unrated.
   */
  recipe: z
    .object({
      title: z.string(),
      archivedAt: instantSchema.nullable(),
      rating: ratingSchema.nullable(),
    })
    .nullable(),
  /**
   * GLOSSARY: Допълнение към ястие. In order, each recipe once; `[]` without any. They come with the recipe and are kept
   * by the meal: a link added to the recipe later does not change them.
   */
  extras: z.array(mealExtraSchema),
  /**
   * GLOSSARY: Глас. The users' votes for the current recipe and note, by user id; the outcome is not sent, the client
   * computes it with `mealOutcome`.
   */
  votes: z.array(voteSchema),
  /** The newest line of the meal's thread (a comment or a system line), for the row; absent without one. */
  lastComment: mealCommentSchema.optional(),
  /** All lines of the thread, system lines included. */
  commentCount: z.int().min(0),
});

export type Meal = z.infer<typeof mealSchema>;

/** `PUT /api/menu/meals/:id/vote`: the acting user's vote; `DELETE` on the same path takes it back. */
export const putVoteSchema = z.object({ value: voteValueSchema });

export type PutVote = z.infer<typeof putVoteSchema>;

/** The plan for one week, Monday to Sunday (GLOSSARY: Седмично меню); at most one per `weekStart`. */
export const mealPlanSchema = z.object({
  id: z.uuid(),
  weekStart: weekStartSchema,
  summary: z.string().nullable(),
  meals: z.array(mealSchema),
  /** `null` for a plan the cron proposed (`menuProposalTriggerSchema`: `schedule`). */
  createdBy: z.uuid().nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});

export type MealPlan = z.infer<typeof mealPlanSchema>;

/** A plan without its meals, for going back through past weeks. */
export const mealPlanSummarySchema = mealPlanSchema.omit({ meals: true });

export type MealPlanSummary = z.infer<typeof mealPlanSummarySchema>;

/**
 * `GET /api/menu/plans`: `?weekStart=` asks for the plan of one week (404 without one), `?from=&to=` for the plans
 * whose week starts between the two dates, both included.
 */
export const mealPlansQuerySchema = z.union([
  z.object({ weekStart: weekStartSchema }),
  z.object({ from: dateKeySchema, to: dateKeySchema }),
]);

export type MealPlansQuery = z.infer<typeof mealPlansQuerySchema>;

export const mealPlanResponseSchema = z.object({ plan: mealPlanSchema });

export const mealPlansResponseSchema = z.object({
  plans: z.array(mealPlanSummarySchema),
});

/** `POST /api/menu/plans`: an empty plan for the week. */
export const createMealPlanSchema = z.object({ weekStart: weekStartSchema });

export type CreateMealPlan = z.infer<typeof createMealPlanSchema>;

export const mealResponseSchema = z.object({ meal: mealSchema });

/**
 * `PATCH /api/menu/meals/:id`: any of recipe, note, cook and servings; a blank note means no note. `why` only comes
 * with a recipe: the sentence of the `meal.replace` candidate that was picked; a recipe without it clears the why.
 */
export const updateMealSchema = z
  .object({
    recipeId: z.uuid().nullable(),
    why: z.string().trim().min(1),
    note: z
      .string()
      .trim()
      .max(MEAL_NOTE_MAX)
      .nullable()
      .transform((note) => note || null),
    cookUserId: z.uuid().nullable(),
    servings: servingsSchema,
  })
  .partial()
  .refine(
    (patch) => patch.why === undefined || typeof patch.recipeId === 'string',
    {
      message: 'why идва само заедно с рецепта',
      path: ['why'],
    },
  );

export type UpdateMeal = z.infer<typeof updateMealSchema>;

/** `PUT|DELETE /api/menu/meals/:id/extras/:recipeId`: one extra of the meal (GLOSSARY: Допълнение към ястие). */
export const mealExtraParamsSchema = z.object({
  id: z.uuid(),
  recipeId: z.uuid(),
});

/**
 * `PUT /api/menu/meals/:id/extras/:recipeId`: what the day says about the extra; a field left out stays as it is.
 * `batches` (GLOSSARY: Доза) is only for a preparation, `null` goes back to the computed ones. `{}` adds the recipe when
 * it is not an extra yet, with the linked recipes it brings. Answers the meal.
 */
export const putMealExtraSchema = z
  .object({
    batches: z.int().min(1).max(EXTRA_BATCHES_MAX).nullable(),
    ready: z.boolean(),
  })
  .partial();

export type PutMealExtra = z.infer<typeof putMealExtraSchema>;

/**
 * `POST /api/menu/meals/:id/swap`: the meal and `withMealId` swap days (GLOSSARY: Ястие); both of one plan and slot,
 * neither past. Each keeps its votes and thread. Answers the plan.
 */
export const swapMealsSchema = z.object({ withMealId: z.uuid() });

export type SwapMeals = z.infer<typeof swapMealsSchema>;

/**
 * Who started a proposal: a user with „Предложи меню“, or the api's cron on Wednesday at 09:00 in Sofia for the next
 * week („Предложено автоматично в сряда“), which has no user.
 */
export const menuProposalTriggerSchema = z.enum(['user', 'schedule']);

export type MenuProposalTrigger = z.infer<typeof menuProposalTriggerSchema>;

/**
 * One run of `menu.propose` for a week (GLOSSARY: Предложение за меню). The plan is created only when it is `done`
 * (`planId`); `error` uses the same failure codes as `recipe.suggest`. `requestedBy` is `null` exactly when the
 * `trigger` is `schedule`.
 */
export const menuProposalRequestSchema = z.object({
  id: z.uuid(),
  weekStart: weekStartSchema,
  hint: z.string().optional(),
  status: contractRequestStatusSchema,
  error: contractFailureSchema.optional(),
  trigger: menuProposalTriggerSchema,
  requestedBy: z.uuid().nullable(),
  planId: z.uuid().optional(),
  createdAt: instantSchema,
  finishedAt: instantSchema.optional(),
});

export type MenuProposalRequest = z.infer<typeof menuProposalRequestSchema>;

/** `GET /api/menu/proposals?weekStart=`: the newest proposal of the week (404 without one), e.g. the cron's. */
export const menuProposalsQuerySchema = z.object({
  weekStart: weekStartSchema,
});

export type MenuProposalsQuery = z.infer<typeof menuProposalsQuerySchema>;

/** `POST /api/menu/proposals`. */
export const createMenuProposalSchema = z.object({
  weekStart: weekStartSchema,
  hint: hintSchema.optional(),
});

export type CreateMenuProposal = z.infer<typeof createMenuProposalSchema>;

export const menuProposalResponseSchema = z.object({
  proposal: menuProposalRequestSchema,
});

/** Fewest dinner recipes in the registry (not archived) that a proposal can choose 7 different dinners from. */
export const MENU_PROPOSE_MIN_RECIPES = 7;

/**
 * 409 of `POST /api/menu/proposals` when the registry is too small: `have` dinner recipes, `need` at least; the UI
 * asks for `need - have` more.
 */
export const notEnoughRecipesSchema = refusalBody(
  'conflict',
  'not_enough_recipes',
  {
    have: z.int().min(0),
    need: z.int().positive(),
  },
);

export type NotEnoughRecipes = z.infer<typeof notEnoughRecipesSchema>;

/** 404 of `GET /api/menu/plans?weekStart=` (and the week's shopping list) when the week has no menu: „Няма меню“. */
export const noPlanSchema = refusalBody('not_found', 'no_plan');

export type NoPlan = z.infer<typeof noPlanSchema>;

/** 404 of `GET /api/menu/proposals?weekStart=` when nobody, the cron included, has asked for a proposal for the week. */
export const noProposalSchema = refusalBody('not_found', 'no_proposal');

export type NoProposal = z.infer<typeof noProposalSchema>;

/** 409 of `DELETE /api/menu/comments/:id` for a system line of the conversation: only a person's own comment goes. */
export const systemLineSchema = refusalBody('conflict', 'system_line');

export type SystemLine = z.infer<typeof systemLineSchema>;

/**
 * 409 of the meal's writes (votes, recipe, note, `meal.replace`, its conversation) for a meal before today in Sofia:
 * it is history, read but not written.
 */
export const pastMealSchema = refusalBody('conflict', 'past_meal');

export type PastMeal = z.infer<typeof pastMealSchema>;

/**
 * 409 of `PUT /api/menu/meals/:id/vote` for an empty day (GLOSSARY: Ястие, without a recipe and a note): there is
 * nothing to keep or replace, so the day waits for a meal, not for a vote.
 */
export const emptyMealSchema = refusalBody('conflict', 'empty_meal');

export type EmptyMeal = z.infer<typeof emptyMealSchema>;
