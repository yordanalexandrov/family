import {
  type CookingExtra,
  type CookingMeal,
  type CreateMenuProposal,
  dateKeyInSofia,
  daysOfWeek,
  extraServings,
  hasWeekStarted,
  isAiLine,
  isEmptyMeal,
  isPastMeal,
  MEAL_EXTRAS_MAX,
  MENU_PROPOSE_MIN_RECIPES,
  MENU_REWORKING_MESSAGE,
  MENU_SLOTS,
  type Meal,
  type MealComment,
  type MealPlan,
  type MealPlanSummary,
  type MealThreadInput,
  type MenuProposalRequest,
  type MenuProposeInput,
  type MenuProposeOutput,
  type MenuSlot,
  mealTitle,
  oneServingEach,
  type PutMealExtra,
  type Servings,
  systemLine,
  type ThreadEvent,
  totalServings,
  type UpdateMeal,
  type VoteValue,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import {
  addMealExtra,
  copyLinkedRecipes,
  deleteMealExtra,
  replaceMealExtras,
  updateMealExtra,
} from '../db/repositories/meal-extras.js';
import {
  claimMealCook,
  deleteComment,
  deleteMealChange,
  deleteOtherVotes,
  deletePlan,
  deleteVote,
  deleteVotes,
  findComment,
  findMeal,
  findMealChange,
  findMealOn,
  findPlanByWeek,
  findPlanSummary,
  findProposal,
  hasPendingProposal,
  insertComment,
  insertPlan,
  insertProposal,
  listComments,
  listPlans,
  listProposalsOfWeek,
  lockWeek,
  markMealThawed,
  type NewMeal,
  saveMealChange,
  setProposalPlan,
  swapMealDates,
  updateMeal,
  upsertVote,
} from '../db/repositories/menu.js';
import { addMenuActivity } from '../db/repositories/menu-activity.js';
import { hasPendingRework } from '../db/repositories/menu-reworks.js';
import { listUseUp } from '../db/repositories/pantry.js';
import {
  countMenuRecipes,
  isActiveRecipe,
  isMenuRecipe,
  listMenuRecipes,
} from '../db/repositories/recipes.js';
import { deleteShoppingMealsOf } from '../db/repositories/shopping.js';
import { findUser, listPeople, listUsers } from '../db/repositories/users.js';
import { menuProposalRequest } from '../db/schema/menu.js';
import type {
  ContractRequestHandle,
  ContractRequestStore,
} from './contract-requests.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidActionError,
  InvalidReferenceError,
  NotFoundError,
  refuse,
} from './errors.js';
import { type EventBus, menuAndShoppingChanged } from './events.js';
import type { InboxService } from './inbox.js';
import { voteText } from './menu-activity-text.js';
import type { MenuNotifications } from './menu-notifications.js';
import { isPerson } from './users.js';

/** The slot phase 1 plans, and the one „Днес се готви“ shows; typed so it cannot leave `MENU_SLOTS` unnoticed. */
const DINNER: MenuSlot = 'dinner';

const NO_SUCH_PLAN = 'Няма меню за тази седмица';
/** Shared with `meal.replace` (`services/meal-replacements.ts`). */
export const NO_SUCH_MEAL = 'Няма такова ястие';
const NO_SUCH_PROPOSAL = 'Няма такова предложение за меню';
const NO_PROPOSAL_OF_WEEK = 'Няма предложение за меню за тази седмица';
const WEEK_HAS_PLAN = 'Седмицата вече има меню';
const WEEK_HAS_PENDING = 'За седмицата вече се подготвя предложение';
const PAST_MEAL = 'Денят е минал: ястието вече не се гласува и не се сменя';
const NO_SUCH_EXTRA = 'Няма такова допълнение към ястието';
/** The 409 of an extra for a day without a recipe, as `setMealListed` answers for the list. */
const NO_RECIPE_FOR_EXTRAS =
  'Ястието е без рецепта: допълнения има само към рецепта';
/** A side or a dish is made for the servings of the meal: it has no batches (GLOSSARY: Доза). */
const NO_BATCHES = 'Дози има само заготовката';
const EXTRA_OF_ITSELF = 'Рецептата на ястието не може да е допълнение към него';
const NOT_EXTRA_RECIPE = 'Рецептата не е в регистъра или е архивирана';
/** The 409 of „Добави“ for a meal that already has {@link MEAL_EXTRAS_MAX} extras. */
const EXTRAS_FULL = `Към ястието вече има ${MEAL_EXTRAS_MAX} допълнения, повече не се събират. Махни някое.`;
const NO_SUCH_COMMENT = 'Няма такъв коментар';
const EMPTY_MEAL = 'Денят е празен: първо избери ястие, после се гласува';

const PAST_MEAL_THREAD = 'Денят е минал: в разговора вече не се пише';
const NOT_YOUR_COMMENT = 'Можеш да изтриеш само свой коментар';
const SYSTEM_LINE = 'Редовете за промените не се трият';
const NOT_SWAPPABLE = 'Разменят се само ястия от едно меню и едно хранене';
/** The 409 of „Върни“ when the day got a recipe after the removal. */
const DAY_TAKEN = 'Денят вече има друго ястие';
/** The 409 of „Върни“ when the meal got another recipe after the change. */
const CHANGED_AGAIN = 'Ястието е сменено отново';
/** The 409 of „Върни“ when the meal has no change kept for it. */
const NOTHING_TO_RESTORE = 'Няма смяна на ястието за връщане';
/** The 409 of „Върни“ when the last change of the meal is someone else's. */
const NOT_YOUR_CHANGE = 'Последната смяна на ястието е на друг';
/** A recipe for a slot of the menu must be in the registry, not archived and tagged with the slot. */
const NOT_MENU_RECIPE =
  'Рецептата не е в регистъра, архивирана е, не е ястие или не е за това хранене';
/** The 409 of „Аз“ when someone else answered first or the cook was picked in the menu. */
const COOK_TAKEN = 'Някой вече готви';
/** „Аз“ from a service user (ADR-0014): Рецептурко does not cook. */
const APP_USER_COOK = 'Служебният потребител не готви';

/**
 * While a rework of the week is pending, every change of the content, the votes or the thread of its meals, and
 * deleting its plan, answers 409 `menu_reworking` (`refuseReworkingWeek`); the cook, the servings, „Аз“ and „Извадих“
 * do not.
 */
export interface MenuService {
  /** The plan of the week with its meals. */
  getPlan(weekStart: string): Promise<MealPlan>;
  listPlans(from: string, to: string): Promise<MealPlanSummary[]>;
  /** A plan of empty meals: no recipe, no cook, one serving for each user. */
  createEmptyPlan(weekStart: string, actingUserId: string): Promise<MealPlan>;
  /** Only until the week has begun (Monday 00:00 in Sofia); after that the plan is edited live. */
  deletePlan(id: string): Promise<void>;
  /**
   * A changed recipe must be in the registry, not archived, tagged `dinner`; its `why` is the one of the picked
   * `meal.replace` candidate, or none when it was picked by hand. A changed recipe, or the changed note of a meal
   * without one (GLOSSARY: Глас), drops the others' votes, makes `actingUserId` up and writes a `replaced` line; a note
   * beside a kept recipe changes nothing else. Both are refused for a past meal.
   */
  updateMeal(
    id: string,
    patch: UpdateMeal,
    actingUserId: string,
  ): Promise<Meal>;
  /**
   * „Върни“ after the last change of the meal's recipe by `actingUserId` (GLOSSARY: Глас), „Махни ястието от деня“ and
   * a recipe picked for an empty day included: the meal gets back the recipe (or none: the day is empty again), its
   * `why`, the votes and the extras the change took, as the api kept them, and the line that recorded the change leaves the
   * thread, without a new one, so the meal is as it was. The note, the cook and the servings stay; the shopping list
   * and „Извадих“ do not come back. 409 when no change is kept (a rework drops it), when the last change is someone
   * else's (so another person changing the meal since refuses it too), when the meal has another recipe than the
   * change put, for a past day (`past_meal`) and during a rework (`menu_reworking`); 400 for a recipe that is not a
   * menu one any more.
   */
  restoreMeal(id: string, actingUserId: string): Promise<Meal>;
  /**
   * What the day says about an extra of the meal (GLOSSARY: Допълнение към ястие): its batches and „Вече е направено“;
   * what `values` leaves out stays. Not a change of the meal: the votes, the thread, the notifications and „Върни“ for
   * the last change are left alone. 400 for batches of one that is not a preparation, 409 `meal_without_recipe`,
   * `past_meal` and `menu_reworking`.
   *
   * Empty `values` add a recipe that is not an extra yet („Добави“), with the linked recipes it brings, up to
   * {@link MEAL_EXTRAS_MAX} in all; one that is stays as it is. 400 for the recipe of the meal, an unknown and an
   * archived one, 409 when there is no room. With something to change, such a recipe is 404: the other person may have
   * just removed it, and a late „Вече е направено“ must not bring it back.
   */
  putExtra(id: string, recipeId: string, values: PutMealExtra): Promise<Meal>;
  /**
   * „Махни“ for an extra, for this meal only; one it does not have is already removed. Refused as
   * {@link MenuService.putExtra}, and no more a change of the meal.
   */
  removeExtra(id: string, recipeId: string): Promise<Meal>;
  /** Puts (`value`) or takes back (`null`) the vote of `actingUserId`; refused for a past meal. Signals only `menu.changed`. */
  vote(
    id: string,
    actingUserId: string,
    value: VoteValue | null,
  ): Promise<Meal>;
  /**
   * Swaps the days of two meals of one plan and slot (400 otherwise; 409 `past_meal` if either is past). Votes and
   * threads go with the meals; each gets a `moved` line by `actingUserId`. Returns the plan.
   */
  swapMeals(
    id: string,
    withMealId: string,
    actingUserId: string,
  ): Promise<MealPlan>;
  /**
   * „Извадих“ for a meal (GLOSSARY), from either person: the morning „Извади месото“ is not sent to anyone. Pressed
   * again, nothing changes; 404 for an unknown meal. A new recipe for the meal undoes it. Signals `menu.changed` (not
   * `shopping.changed`) and `inbox.changed` to whoever has the meal's reminder with buttons.
   */
  markThawed(id: string, actingUserId: string): Promise<void>;
  /**
   * „Аз“ on „Кой готви довечера“: `actingUserId` becomes the cook unless the meal has one, so the first to answer
   * wins; signalled as a cook picked in the menu. 409 `cook_taken` with `cookUserId` and `cookName` once the meal has a cook (the one
   * answering included); 404 for an unknown meal. Returns the meal.
   */
  claimCook(id: string, actingUserId: string): Promise<Meal>;
  /** The meal's thread (GLOSSARY: Разговор), oldest first; readable for a past meal too. */
  listComments(mealId: string): Promise<MealComment[]>;
  /** A comment of `actingUserId`; refused for a past meal. Signals only `menu.changed`. */
  addComment(
    mealId: string,
    actingUserId: string,
    body: string,
  ): Promise<MealComment>;
  /** Only the author's own `comment`: 403 for someone else's, 409 for a system line or a past meal. Signals only `menu.changed`. */
  deleteComment(id: string, actingUserId: string): Promise<void>;
  /** Stores a `pending` proposal and starts `menu.propose` in the background; the proposal is returned at once. */
  requestProposal(
    params: CreateMenuProposal,
    actingUserId: string,
  ): Promise<MenuProposalRequest>;
  getProposal(id: string): Promise<MenuProposalRequest>;
  /** The newest proposal of the week, by a user or the cron; 404 without one. */
  getLatestProposal(weekStart: string): Promise<MenuProposalRequest>;
}

/** `menu.propose` as AI requests (GLOSSARY: Предложение за меню), registered in `buildApp()`. */
export type MenuProposals = ContractRequestHandle<
  CreateMenuProposal,
  MenuProposalRequest,
  string | null
>;

/** Run it in a transaction: holds the week's lock until the plan or the proposal is inserted. */
async function refuseTakenWeek(
  tx: DbExecutor,
  weekStart: string,
): Promise<void> {
  await lockWeek(tx, weekStart);
  if (await findPlanByWeek(tx, weekStart)) {
    throw new ConflictError(WEEK_HAS_PLAN);
  }
  if (await hasPendingProposal(tx, weekStart)) {
    throw new ConflictError(WEEK_HAS_PENDING);
  }
}

/** Signals a change to the plan of the week, or to the content of one of its meals, once it has committed. */
function signalWeek(events: EventBus, weekStart: string): void {
  for (const event of menuAndShoppingChanged(weekStart)) {
    events.publish(event);
  }
}

/** Signals a vote, a thread line or „Извадих“ once it has committed: the shopping list is not computed from them. */
function signalAgreement(events: EventBus, weekStart: string): void {
  events.publish({ type: 'menu.changed', weekStart });
}

/** Signals that the newest proposal of the week was asked for or has ended, once that has committed. */
function signalProposal(events: EventBus, weekStart: string): void {
  events.publish({ type: 'menu.proposal.changed', weekStart });
}

/**
 * How `menu.propose` requests are stored: refused without enough dinner recipes or for a taken week; the input is the
 * dinner registry (with ratings and the last serving before the week) and the use-up products; a valid answer becomes
 * the week's plan, signalled on `events` (and the proposal itself when it is asked for and when it ends).
 * A request without a user (`null`) is the cron's (`services/menu-schedule.ts`), and so is the plan it makes.
 */
export function createMenuProposalStore(
  events: EventBus,
  notifications: Pick<MenuNotifications, 'proposed'>,
): ContractRequestStore<
  CreateMenuProposal,
  MenuProposalRequest,
  MenuProposeInput,
  MenuProposeOutput,
  string | null
> {
  return {
    table: menuProposalRequest,

    async insert(tx, params, requestedBy) {
      const have = await countMenuRecipes(tx, DINNER);
      if (have < MENU_PROPOSE_MIN_RECIPES) {
        throw refuse(
          'not_enough_recipes',
          `За предложение трябват поне ${MENU_PROPOSE_MIN_RECIPES} вечерни рецепти`,
          { have, need: MENU_PROPOSE_MIN_RECIPES },
        );
      }
      await refuseTakenWeek(tx, params.weekStart);
      return insertProposal(tx, params, requestedBy);
    },

    find: findProposal,

    async buildInput(db, proposal) {
      return {
        weekStart: proposal.weekStart,
        slots: [...MENU_SLOTS],
        recipes: await listMenuRecipes(db, DINNER, proposal.weekStart),
        useUp: await listUseUp(db),
        hint: proposal.hint,
      };
    },

    async onDone(tx, proposal, output) {
      const servings = await defaultServings(tx);
      const plan = await insertPlan(
        tx,
        {
          weekStart: proposal.weekStart,
          summary: output.summary,
          createdBy: proposal.requestedBy,
        },
        output.days.map((day) => ({
          date: day.date,
          slot: day.slot,
          recipeId: day.recipeId,
          why: day.why,
          servings,
        })),
      );
      await setProposalPlan(tx, proposal.id, plan.id);
    },

    afterRequest(proposal) {
      signalProposal(events, proposal.weekStart);
    },

    afterFailed(proposal) {
      signalProposal(events, proposal.weekStart);
    },

    afterDone(proposal) {
      signalProposal(events, proposal.weekStart);
      signalWeek(events, proposal.weekStart);
      void notifications.proposed(proposal);
    },
  };
}

/**
 * The weekly menu (GLOSSARY: Седмично меню, Ястие, Предложение за меню); created once in `buildApp()` as `app.menu`.
 * Proposals go through `proposals`, the `menu.propose` requests registered with {@link createMenuProposalStore}. Every
 * committed change to a plan or a meal signals `menu.changed` and `shopping.changed` for its week on `events`; a vote or
 * a thread line only `menu.changed`. A change that may answer or undo the buttons of a meal's reminders (its cook, its
 * recipe, „Извадих“) also goes to `inbox.answered` once committed.
 */
export function createMenuService({
  db,
  proposals,
  now,
  events,
  inbox,
}: {
  db: Db;
  proposals: MenuProposals;
  now: () => Date;
  events: EventBus;
  /** Told after a change that may answer or undo the buttons of a meal's reminders (cook, „Извадих“, recipe). */
  inbox: Pick<InboxService, 'answered'>;
}): MenuService {
  /** One change of the extras of a meal: what every such change refuses, `write`, and the signals once committed. */
  async function changeExtras(
    id: string,
    write: (tx: DbExecutor, meal: Meal) => Promise<void>,
  ): Promise<Meal> {
    const { meal, weekStart } = await db.transaction(async (tx) => {
      const found = await findMeal(tx, id);
      if (!found) {
        throw new NotFoundError(NO_SUCH_MEAL);
      }
      await refuseReworkingWeek(tx, found.planId);
      // Read again under the week's lock: a new recipe or another change of the extras may have just committed.
      const { meal: current } = await reread(tx, id, found.planId);
      refusePastMeal(current, now());
      if (current.recipeId === null) {
        throw refuse('meal_without_recipe', NO_RECIPE_FOR_EXTRAS);
      }
      await write(tx, current);
      await updateMeal(tx, id, current.planId, {}, now());
      return reread(tx, id, current.planId);
    });
    signalWeek(events, weekStart);
    return meal;
  }

  return {
    async getPlan(weekStart) {
      const plan = await findPlanByWeek(db, weekStart);
      if (!plan) {
        throw refuse('no_plan', NO_SUCH_PLAN);
      }
      return plan;
    },

    listPlans(from, to) {
      return listPlans(db, from, to);
    },

    async createEmptyPlan(weekStart, actingUserId) {
      const servings = await defaultServings(db);
      const meals: NewMeal[] = daysOfWeek(weekStart).flatMap((date) =>
        MENU_SLOTS.map((slot) => ({
          date,
          slot,
          recipeId: null,
          why: null,
          servings,
        })),
      );
      const plan = await db.transaction(async (tx) => {
        await refuseTakenWeek(tx, weekStart);
        return insertPlan(
          tx,
          { weekStart, summary: null, createdBy: actingUserId },
          meals,
        );
      });
      signalWeek(events, weekStart);
      return plan;
    },

    async deletePlan(id) {
      const plan = await findPlanSummary(db, id);
      if (!plan) {
        throw new NotFoundError(NO_SUCH_PLAN);
      }
      if (hasWeekStarted(plan.weekStart, now())) {
        throw new ConflictError(
          'Седмицата вече е започнала: менюто не може да се изтрие',
        );
      }
      await db.transaction(async (tx) => {
        await refuseReworkingWeek(tx, id);
        await deletePlan(tx, id);
      });
      signalWeek(events, plan.weekStart);
    },

    async updateMeal(id, patch, actingUserId) {
      const { meal, weekStart } = await db.transaction(async (tx) => {
        const current = await findMeal(tx, id);
        if (!current) {
          throw new NotFoundError(NO_SUCH_MEAL);
        }
        // A patch that carries content is refused whole, even with a cook or servings beside it.
        if (patch.recipeId !== undefined || patch.note !== undefined) {
          await refuseReworkingWeek(tx, current.planId);
        }
        const recipeChanged =
          patch.recipeId !== undefined && patch.recipeId !== current.recipeId;
        const noteChanged =
          patch.note !== undefined && patch.note !== current.note;
        if (recipeChanged || noteChanged) {
          refusePastMeal(current, now());
        }
        // The note of a day that keeps its recipe is a remark on the dish, not another dish: the votes and the thread
        // stay as they are (GLOSSARY: Глас, Разговор).
        const contentChanged =
          recipeChanged || (noteChanged && current.recipeId === null);
        if (
          recipeChanged &&
          patch.recipeId !== null &&
          patch.recipeId !== undefined &&
          !(await isMenuRecipe(tx, patch.recipeId, current.slot))
        ) {
          throw new InvalidReferenceError(NOT_MENU_RECIPE);
        }
        await refuseUnknownUsers(tx, patch);
        // The why of a picked `meal.replace` candidate comes with its recipe; a recipe picked by hand has none.
        const { why, ...values } = patch;
        if (recipeChanged) {
          await changeRecipe(
            tx,
            current,
            { ...values, recipeId: patch.recipeId ?? null, why: why ?? null },
            { by: 'person', actingUserId },
            now(),
          );
        } else {
          await updateMeal(tx, id, current.planId, values, now());
          if (contentChanged) {
            await recordContentChange(tx, current, actingUserId, now());
          }
        }
        const changed = await reread(tx, id, current.planId);
        if (contentChanged) {
          await addMenuActivity(
            tx,
            changed.weekStart,
            actingUserId,
            {
              kind: 'swaps',
              mealId: id,
              date: current.date,
              text: systemLine({
                type: 'replaced',
                from: mealTitle(current),
                to: mealTitle(changed.meal),
              }),
            },
            now(),
          );
        }
        return changed;
      });
      signalWeek(events, weekStart);
      // A cook picked or a new recipe answers or undoes the buttons of the meal's reminders.
      await inbox.answered([meal.id]);
      return meal;
    },

    async restoreMeal(id, actingUserId) {
      const { meal, weekStart } = await db.transaction(async (tx) => {
        const current = await findMeal(tx, id);
        if (!current) {
          throw new NotFoundError(NO_SUCH_MEAL);
        }
        await refuseReworkingWeek(tx, current.planId);
        refusePastMeal(current, now());
        const change = await findMealChange(tx, id);
        if (!change) {
          throw new ConflictError(NOTHING_TO_RESTORE);
        }
        if (change.changedBy !== actingUserId) {
          throw new ConflictError(NOT_YOUR_CHANGE);
        }
        if (current.recipeId !== change.toRecipeId) {
          throw new ConflictError(
            change.toRecipeId === null ? DAY_TAKEN : CHANGED_AGAIN,
          );
        }
        if (
          change.recipeId !== null &&
          !(await isMenuRecipe(tx, change.recipeId, current.slot))
        ) {
          throw new InvalidReferenceError(NOT_MENU_RECIPE);
        }
        await updateMeal(
          tx,
          id,
          current.planId,
          { recipeId: change.recipeId, why: change.why },
          now(),
        );
        await replaceMealExtras(tx, id, change.extras);
        if (change.commentId) {
          await deleteComment(tx, change.commentId);
        }
        await deleteMealChange(tx, id);
        for (const vote of current.votes) {
          await deleteVote(tx, id, vote.userId);
        }
        for (const vote of change.votes) {
          await upsertVote(tx, id, vote.userId, vote.value, now());
        }
        return reread(tx, id, current.planId);
      });
      signalWeek(events, weekStart);
      await inbox.answered([meal.id]);
      return meal;
    },

    putExtra(id, recipeId, values) {
      return changeExtras(id, async (tx, meal) => {
        const extra = meal.extras.find((one) => one.recipeId === recipeId);
        if (!extra) {
          if (Object.keys(values).length > 0) {
            throw new NotFoundError(NO_SUCH_EXTRA);
          }
          await refuseAsExtra(tx, meal, recipeId);
          await addMealExtra(tx, meal, recipeId);
          return;
        }
        if (typeof values.batches === 'number' && extra.batches === null) {
          throw new InvalidActionError(NO_BATCHES);
        }
        await updateMealExtra(tx, id, recipeId, values);
      });
    },

    removeExtra(id, recipeId) {
      return changeExtras(id, (tx) => deleteMealExtra(tx, id, recipeId));
    },

    async vote(id, actingUserId, value) {
      const { meal, weekStart } = await db.transaction(async (tx) => {
        const current = await findMeal(tx, id);
        if (!current) {
          throw new NotFoundError(NO_SUCH_MEAL);
        }
        await refuseReworkingWeek(tx, current.planId);
        refusePastMeal(current, now());
        if (value !== null && isEmptyMeal(current)) {
          throw refuse('empty_meal', EMPTY_MEAL);
        }
        if (value === null) {
          await deleteVote(tx, id, actingUserId);
        } else {
          await upsertVote(tx, id, actingUserId, value, now());
        }
        const voted = await reread(tx, id, current.planId);
        if (value !== null) {
          await addMenuActivity(
            tx,
            voted.weekStart,
            actingUserId,
            {
              kind: 'votes',
              mealId: id,
              date: current.date,
              text: voteText(value, mealTitle(current)),
            },
            now(),
          );
        }
        return voted;
      });
      signalAgreement(events, weekStart);
      return meal;
    },

    async swapMeals(id, withMealId, actingUserId) {
      const plan = await db.transaction(async (tx) => {
        const a = await findMeal(tx, id);
        const b = await findMeal(tx, withMealId);
        if (!a || !b) {
          throw new NotFoundError(NO_SUCH_MEAL);
        }
        if (a.id === b.id || a.planId !== b.planId || a.slot !== b.slot) {
          throw new InvalidActionError(NOT_SWAPPABLE);
        }
        await refuseReworkingWeek(tx, a.planId);
        refusePastMeal(a, now());
        refusePastMeal(b, now());
        const at = now();
        await swapMealDates(tx, a, b, at);
        const swapped = (meal: Meal, other: Meal) =>
          writeSystemLine(
            tx,
            meal.id,
            actingUserId,
            { type: 'swapped', date: meal.date, otherDate: other.date },
            at,
          );
        await swapped(a, b);
        await swapped(b, a);
        const weekStart = await weekOf(tx, a.planId);
        // One action, under the earlier day, with the meal that is there now.
        const [earlier, later] = a.date < b.date ? [a, b] : [b, a];
        await addMenuActivity(
          tx,
          weekStart,
          actingUserId,
          {
            kind: 'swaps',
            mealId: later.id,
            date: earlier.date,
            text: systemLine({
              type: 'swapped',
              date: earlier.date,
              otherDate: later.date,
            }),
          },
          at,
        );
        const plan = await findPlanByWeek(tx, weekStart);
        if (!plan) {
          throw new Error('plan of a meal vanished');
        }
        return plan;
      });
      signalWeek(events, plan.weekStart);
      return plan;
    },

    async markThawed(id, actingUserId) {
      const thawed = await markMealThawed(db, id, actingUserId, now());
      if (!thawed) {
        throw new NotFoundError(NO_SUCH_MEAL);
      }
      const plan = await findPlanSummary(db, thawed.planId);
      if (plan) {
        // „Извади месото“ is on the dashboard of every phone: the other one drops „Извадих“ at once.
        signalAgreement(events, plan.weekStart);
      }
      await inbox.answered([id]);
    },

    async claimCook(id, actingUserId) {
      const actor = await findUser(db, actingUserId);
      if (actor && !isPerson(actor)) {
        throw new InvalidReferenceError(APP_USER_COOK);
      }
      const { meal, weekStart } = await db.transaction(async (tx) => {
        const claimed = await claimMealCook(tx, id, actingUserId);
        if (!claimed) {
          const current = await findMeal(tx, id);
          if (!current) {
            throw new NotFoundError(NO_SUCH_MEAL);
          }
          if (current.cookUserId === null) {
            // Unclaimed a moment ago, cleared since: the claim did not clash with anyone.
            throw new Error('cook of a taken meal vanished');
          }
          const cook = await findUser(tx, current.cookUserId);
          if (!cook) {
            // `cook_user_id` references the user (`on delete set null`).
            throw new Error('cook of a meal is no user');
          }
          throw refuse('cook_taken', COOK_TAKEN, {
            cookUserId: current.cookUserId,
            cookName: cook.name,
          });
        }
        // As a cook picked in the menu: the plan changed now.
        await updateMeal(tx, id, claimed.planId, {}, now());
        return reread(tx, id, claimed.planId);
      });
      signalWeek(events, weekStart);
      await inbox.answered([meal.id]);
      return meal;
    },

    async listComments(mealId) {
      if (!(await findMeal(db, mealId))) {
        throw new NotFoundError(NO_SUCH_MEAL);
      }
      return listComments(db, mealId);
    },

    async addComment(mealId, actingUserId, body) {
      const { comment, weekStart } = await db.transaction(async (tx) => {
        const meal = await findMeal(tx, mealId);
        if (!meal) {
          throw new NotFoundError(NO_SUCH_MEAL);
        }
        await refuseReworkingWeek(tx, meal.planId);
        refusePastThread(meal, now());
        const comment = await insertComment(
          tx,
          { mealId, kind: 'comment', authorUserId: actingUserId, body },
          now(),
        );
        const weekStart = await weekOf(tx, meal.planId);
        await addMenuActivity(
          tx,
          weekStart,
          actingUserId,
          {
            kind: 'comments',
            mealId,
            date: meal.date,
            text: `коментира „${body}“`,
          },
          now(),
        );
        return { comment, weekStart };
      });
      signalAgreement(events, weekStart);
      return comment;
    },

    async deleteComment(id, actingUserId) {
      const weekStart = await db.transaction(async (tx) => {
        const comment = await findComment(tx, id);
        if (!comment) {
          throw new NotFoundError(NO_SUCH_COMMENT);
        }
        if (comment.kind === 'system') {
          throw refuse('system_line', SYSTEM_LINE);
        }
        if (comment.authorUserId !== actingUserId) {
          throw new ForbiddenError(NOT_YOUR_COMMENT);
        }
        const meal = await findMeal(tx, comment.mealId);
        if (!meal) {
          throw new Error('meal of a comment vanished');
        }
        await refuseReworkingWeek(tx, meal.planId);
        refusePastThread(meal, now());
        await deleteComment(tx, id);
        return weekOf(tx, meal.planId);
      });
      signalAgreement(events, weekStart);
    },

    requestProposal(params, actingUserId) {
      return proposals.request(params, actingUserId);
    },

    async getProposal(id) {
      const proposal = await proposals.get(id);
      if (!proposal) {
        throw new NotFoundError(NO_SUCH_PROPOSAL);
      }
      return proposal;
    },

    async getLatestProposal(weekStart) {
      const [latest] = await listProposalsOfWeek(db, weekStart);
      if (!latest) {
        throw refuse('no_proposal', NO_PROPOSAL_OF_WEEK);
      }
      return latest;
    },
  };
}

/**
 * „Днес се готви“ for `date` (a day in Sofia): the recipe title and id, or else the note, of that day's dinner, with its cook
 * and its extras. `null` without a plan for the day or for an empty meal. Lunch is not planned in phase 1.
 */
export async function readCooking(
  db: DbExecutor,
  date: string,
): Promise<{ lunch: CookingMeal | null; dinner: CookingMeal | null }> {
  const dinner = await findMealOn(db, date, DINNER);
  const title = dinner && mealTitle(dinner);
  return {
    lunch: null,
    dinner:
      dinner && title
        ? {
            mealId: dinner.id,
            title,
            recipeId: dinner.recipeId,
            cookUserId: dinner.cookUserId,
            servings: dinner.servings,
            extras: cookingExtras(dinner),
          }
        : null,
  };
}

/** The extras of a meal with the servings they are made for; nothing is made for a meal for nobody, also with chosen batches. */
function cookingExtras(meal: Meal): CookingExtra[] {
  const servings = totalServings(meal.servings);
  return meal.extras.map((extra) => ({
    recipeId: extra.recipeId,
    title: extra.title,
    servings: servings === 0 ? 0 : extraServings(extra, servings),
    ready: extra.ready,
  }));
}

/**
 * 409 `past_meal` for a meal before today in Sofia: its votes, recipe and note are history. Shared with `meal.replace`
 * (`services/meal-replacements.ts`), so both answer with one message.
 */
export function refusePastMeal(meal: Meal, at: Date): void {
  if (isPastMeal(meal, dateKeyInSofia(at))) {
    throw refuse('past_meal', PAST_MEAL);
  }
}

/**
 * 409 `menu_reworking` while a rework of the plan is pending (GLOSSARY: Преработка на менюто): the week is locked for
 * the content, the votes and the threads of its meals, so the agent's answer overwrites nothing done meanwhile. Run it
 * in the transaction of the change: it holds the week's lock (`lockWeek`), which the rework takes when it is asked for,
 * until the change commits. Shared with `menu.rework` and `meal.replace`.
 */
export async function refuseReworkingWeek(
  tx: DbExecutor,
  planId: string,
): Promise<void> {
  await lockWeek(tx, await weekOf(tx, planId));
  if (await hasPendingRework(tx, planId)) {
    throw refuse('menu_reworking', MENU_REWORKING_MESSAGE);
  }
}

/** What cannot be added as an extra of `meal`: its own recipe, one that cannot be picked, or an 11th. */
async function refuseAsExtra(
  tx: DbExecutor,
  meal: Meal,
  recipeId: string,
): Promise<void> {
  if (recipeId === meal.recipeId) {
    throw new InvalidActionError(EXTRA_OF_ITSELF);
  }
  if (!(await isActiveRecipe(tx, recipeId))) {
    throw new InvalidReferenceError(NOT_EXTRA_RECIPE);
  }
  if (meal.extras.length >= MEAL_EXTRAS_MAX) {
    throw new ConflictError(EXTRAS_FULL);
  }
}

/** Who wrote a line of the AI (`isAiLine`) in the thread an agent gets. */
const AI_AUTHOR = 'AI';

/**
 * The thread of a meal as `meal.replace`, `menu.rework` and a `recipe.suggest` asked from the meal get it, oldest first,
 * each line by its author's name; a line of the AI is the AI's, though it is stored on behalf of whoever asked for it.
 */
export async function agentThread(
  db: DbExecutor,
  mealId: string,
): Promise<MealThreadInput> {
  const names = new Map(
    (await listUsers(db)).map((user) => [user.id, user.name]),
  );
  return (await listComments(db, mealId)).map((line) => ({
    author: isAiLine(line.body)
      ? AI_AUTHOR
      : (names.get(line.authorUserId) ?? ''),
    body: line.body,
    kind: line.kind,
  }));
}

/** 409 `past_meal` for writing to or deleting from the thread of a past meal: it is read, but not written. */
function refusePastThread(meal: Meal, at: Date): void {
  if (isPastMeal(meal, dateKeyInSofia(at))) {
    throw refuse('past_meal', PAST_MEAL_THREAD);
  }
}

/**
 * Writes a system line (GLOSSARY: Разговор) for a change `actingUserId` made to a meal, in the transaction of the
 * change and at its time: `replaced` for its recipe or note, `moved` for a swap of days.
 */
export function writeSystemLine(
  tx: DbExecutor,
  mealId: string,
  actingUserId: string,
  event: ThreadEvent,
  at: Date,
): Promise<MealComment> {
  return insertComment(
    tx,
    {
      mealId,
      kind: 'system',
      authorUserId: actingUserId,
      body: systemLine(event),
    },
    at,
  );
}

/**
 * What follows a new recipe or note of a meal, in the transaction that wrote it (GLOSSARY: Глас, Разговор): the
 * others' votes are dropped, `actingUserId` votes up, and the thread gets a `replaced` line from `before`'s title to
 * the meal's title now. A meal made empty keeps no vote at all, not even the remover's: there is nothing to vote on.
 * The caller has refused a past meal and written the new content.
 */
export async function recordContentChange(
  tx: DbExecutor,
  before: Meal,
  actingUserId: string,
  at: Date,
): Promise<MealComment> {
  const after = await findMeal(tx, before.id);
  if (!after) {
    throw new Error('meal vanished in its own transaction');
  }
  await deleteOtherVotes(tx, before.id, actingUserId);
  if (isEmptyMeal(after)) {
    await deleteVote(tx, before.id, actingUserId);
  } else {
    await upsertVote(tx, before.id, actingUserId, 'up', at);
  }
  return writeSystemLine(
    tx,
    before.id,
    actingUserId,
    { type: 'replaced', from: mealTitle(before), to: mealTitle(after) },
    at,
  );
}

/**
 * A new recipe (or none) for a meal and what follows it, in the transaction of the change: its `why` (of a picked
 * candidate or of the AI, `null` when picked by hand), „Извадих“ no longer holds (other products to take out), a line
 * in its thread, the extras are those of the new recipe (ADR-0019), and the meal leaves the shopping list, which was
 * for the old recipe (it is added again by hand, also after „Върни“, ADR-0011). The note, the cook and the servings
 * stay unless `values` carries them. Who changed it decides the rest:
 * - a person (`recordContentChange`): the others' votes go and they vote up, the line is theirs (`replaced`), and the
 *   change („Махни ястието от деня“ and a recipe for an empty day included) is kept for its „Върни“ with what it took
 *   and the line, over any earlier one;
 * - the AI of a rework (GLOSSARY: Преработка на менюто): every vote goes (the AI does not vote), the line says the AI
 *   did it (`reworked`) on behalf of who asked, and a kept change goes.
 * The caller has refused what it must (a past meal, a recipe outside the registry, a locked week).
 */
export async function changeRecipe(
  tx: DbExecutor,
  before: Meal,
  values: Omit<UpdateMeal, 'recipeId' | 'why'> & {
    recipeId: string | null;
    why: string | null;
  },
  actor: { by: 'person' | 'rework'; actingUserId: string },
  at: Date,
): Promise<void> {
  await updateMeal(
    tx,
    before.id,
    before.planId,
    { ...values, thawedAt: null, thawedByUserId: null },
    at,
  );
  await copyLinkedRecipes(tx, [{ id: before.id, recipeId: values.recipeId }]);
  if (actor.by === 'person') {
    const line = await recordContentChange(tx, before, actor.actingUserId, at);
    await keepChange(tx, before, values.recipeId, actor.actingUserId, line, at);
  } else {
    await deleteVotes(tx, before.id);
    const after = await findMeal(tx, before.id);
    await writeSystemLine(
      tx,
      before.id,
      actor.actingUserId,
      {
        type: 'reworked',
        from: mealTitle(before),
        to: after?.recipe?.title ?? '',
      },
      at,
    );
    await deleteMealChange(tx, before.id);
  }
  await deleteShoppingMealsOf(tx, before.id);
}

/**
 * After a person changed the recipe of `before` to `recipeId`: the change is kept for its „Върни“ with what it took and
 * the `line` it wrote, over any earlier one of the meal.
 */
async function keepChange(
  tx: DbExecutor,
  before: Meal,
  recipeId: string | null,
  actingUserId: string,
  line: MealComment,
  at: Date,
): Promise<void> {
  await saveMealChange(tx, {
    mealId: before.id,
    changedBy: actingUserId,
    recipeId: before.recipeId,
    why: before.why,
    votes: before.votes.map(({ userId, value }) => ({ userId, value })),
    extras: before.extras.map(({ recipeId, batches, ready }) => ({
      recipeId,
      batches: batches?.chosen ? batches.count : null,
      ready,
    })),
    toRecipeId: recipeId,
    commentId: line.id,
    changedAt: at,
  });
}

async function weekOf(tx: DbExecutor, planId: string): Promise<string> {
  const plan = await findPlanSummary(tx, planId);
  if (!plan) {
    throw new Error('plan of a meal vanished');
  }
  return plan.weekStart;
}

/** The meal as its own transaction left it, with the week to signal. */
async function reread(
  tx: DbExecutor,
  id: string,
  planId: string,
): Promise<{ meal: Meal; weekStart: string }> {
  const meal = await findMeal(tx, id);
  const plan = await findPlanSummary(tx, planId);
  if (!meal || !plan) {
    throw new Error('meal vanished in its own transaction');
  }
  return { meal, weekStart: plan.weekStart };
}

/** Default servings of a new meal: 1 for each person (not Рецептурко, ADR-0014). */
async function defaultServings(db: DbExecutor): Promise<Servings> {
  return oneServingEach((await listPeople(db)).map((user) => user.id));
}

/** The cook and the servings must name people, not a service user (ADR-0014); a 400 instead of a foreign key error. */
async function refuseUnknownUsers(
  db: DbExecutor,
  patch: UpdateMeal,
): Promise<void> {
  const named = [
    ...(patch.cookUserId ? [patch.cookUserId] : []),
    ...Object.keys(patch.servings ?? {}),
  ];
  if (named.length === 0) {
    return;
  }
  const known = new Set((await listPeople(db)).map((user) => user.id));
  if (named.some((id) => !known.has(id))) {
    throw new InvalidReferenceError('Няма такъв потребител');
  }
}
