import { dashboardResponseSchema, type MenuProposeInput } from '@family/shared';
import proposeFixture from '@family/shared/fixtures/menu-propose.valid.json' with {
  type: 'json',
};
import { eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { HttpResponse, http } from 'msw';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import type { DbExecutor } from '../db/client.js';
import {
  deleteMealExtra,
  updateMealExtra,
} from '../db/repositories/meal-extras.js';
import { findMeal, lockWeek, swapMealDates } from '../db/repositories/menu.js';
import { recipe } from '../db/schema/food.js';
import { mealChange, mealExtra, meal as mealTable } from '../db/schema/menu.js';
import { menuActivity } from '../db/schema/notifications.js';
import { buildTestApp } from '../test/app.js';
import { testDb } from '../test/db.js';
import {
  addProducts,
  linkRecipes,
  seedFixtureRecipes,
  seedRecipe,
} from '../test/menu.js';
import {
  CHAT_COMPLETIONS_URL,
  completion,
  openclaw,
} from '../test/openclaw.js';
import { DANI, POLI } from '../test/users.js';

// GLOSSARY: Допълнение към ястие (ADR-0019). The path of a rework is in `menu-reworks.spec.ts`.

/** Wednesday 28 October 2026, 10:00 in Sofia: the week of 2 November has not begun. */
const NOW = new Date('2026-10-28T08:00:00Z');
/** Tuesday 3 November 2026, 10:00 in Sofia: Monday of the week is past. */
const TUESDAY = new Date('2026-11-03T08:00:00Z');
/** The week of the recorded `menu.propose` fixture. */
const WEEK = proposeFixture.days[0]?.date ?? '';

let clock = NOW;
let app: FastifyInstance;

beforeAll(async () => {
  openclaw.listen({ onUnhandledFrame: 'error' });
  app = buildTestApp({ now: () => clock });
  await app.ready();
});

beforeEach(async () => {
  clock = NOW;
  await seedFixtureRecipes();
});

afterEach(() => openclaw.resetHandlers());

afterAll(async () => {
  await app.close();
  openclaw.close();
});

/** Ids of dinner dishes of the fixture registry. */
const CHICKEN = 'a0000000-0000-4000-8000-000000000001';
const LENTILS = 'a0000000-0000-4000-8000-000000000002';

function inject(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({
    method,
    url,
    headers: { 'x-acting-user': DANI.id },
    payload,
  });
}

async function readMeals() {
  const response = await inject('GET', `/api/menu/plans?weekStart=${WEEK}`);
  expect(response.statusCode).toBe(200);
  return response.json().plan.meals;
}

/** An empty plan for the week; returns the ids of its meals, Monday first. */
async function emptyWeek(): Promise<string[]> {
  const response = await inject('POST', '/api/menu/plans', { weekStart: WEEK });
  expect(response.statusCode).toBe(201);
  return response.json().plan.meals.map((meal: { id: string }) => meal.id);
}

async function emptyMonday(): Promise<string> {
  return (await emptyWeek())[0] ?? '';
}

async function patchMeal(id: string, payload: object) {
  const response = await inject('PATCH', `/api/menu/meals/${id}`, payload);
  expect(response.statusCode).toBe(200);
  return response.json().meal;
}

async function restore(id: string) {
  const response = await inject('POST', `/api/menu/meals/${id}/restore`);
  expect(response.statusCode).toBe(200);
  return response.json().meal;
}

function titles(meal: { extras: { title: string }[] }): string[] {
  return meal.extras.map((extra) => extra.title);
}

/** What the family decided for one extra of a meal. */
async function decide(
  mealId: string,
  recipeId: string,
  values: { batches?: number; ready?: boolean },
) {
  await testDb()
    .update(mealExtra)
    .set(values)
    .where(
      sql`${mealExtra.mealId} = ${mealId} and ${mealExtra.recipeId} = ${recipeId}`,
    );
}

/** The chicken with rice and chimichurri for 6, linked in this order. */
async function chickenWithSides() {
  const rice = await seedRecipe('Ориз', 'side', 4);
  const chimichurri = await seedRecipe('Чимичури', 'sauce', 6);
  await linkRecipes(CHICKEN, [rice, chimichurri]);
  return { rice, chimichurri };
}

describe('extras of a meal: a recipe picked for it', () => {
  it('brings its linked recipes, in their order', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const monday = await emptyMonday();

    const meal = await patchMeal(monday, { recipeId: CHICKEN });

    expect(meal.extras).toEqual([
      {
        recipeId: rice,
        title: 'Ориз',
        kind: 'side',
        archivedAt: null,
        servings: 4,
        batches: null,
        ready: false,
      },
      {
        recipeId: chimichurri,
        title: 'Чимичури',
        kind: 'sauce',
        archivedAt: null,
        servings: 6,
        batches: { count: 1, chosen: false },
        ready: false,
      },
    ]);
    const meals = await readMeals();
    expect(meals[0].extras).toEqual(meal.extras);
    expect(meals[1].extras).toEqual([]);
  });

  it('a picked candidate of „Предложи друго“ brings them too', async () => {
    await chickenWithSides();
    const monday = await emptyMonday();

    const meal = await patchMeal(monday, {
      recipeId: CHICKEN,
      why: 'Бързо и познато.',
    });

    expect(titles(meal)).toEqual(['Ориз', 'Чимичури']);
  });

  it('brings the links of the linked recipes in breadth: the nearer first', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const rice = await seedRecipe('Ориз', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce');
    const broth = await seedRecipe('Бульон', 'other');
    const herbs = await seedRecipe('Билкова смес', 'spice_mix');
    await linkRecipes(CHICKEN, [salad, rice]);
    await linkRecipes(salad, [dressing]);
    await linkRecipes(dressing, [herbs]);
    await linkRecipes(rice, [broth]);

    const meal = await patchMeal(await emptyMonday(), { recipeId: CHICKEN });

    expect(titles(meal)).toEqual([
      'Салата',
      'Ориз',
      'Дресинг',
      'Бульон',
      'Билкова смес',
    ]);
  });

  it('takes each recipe once and never the main one, also when the links make a circle', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    await linkRecipes(rice, [chimichurri, CHICKEN]);
    await linkRecipes(chimichurri, [rice, CHICKEN]);

    const meal = await patchMeal(await emptyMonday(), { recipeId: CHICKEN });

    expect(titles(meal)).toEqual(['Ориз', 'Чимичури']);
  });

  it('leaves an archived linked recipe out, with what only it brings', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce');
    const rice = await seedRecipe('Ориз', 'side');
    await linkRecipes(CHICKEN, [salad, rice]);
    await linkRecipes(salad, [dressing]);
    await inject('POST', `/api/recipes/${salad}/archive`);

    const meal = await patchMeal(await emptyMonday(), { recipeId: CHICKEN });

    expect(titles(meal)).toEqual(['Ориз']);
  });

  it('takes at most 10, the nearest ones', async () => {
    const near: string[] = [];
    for (let n = 1; n <= 3; n += 1) {
      near.push(await seedRecipe(`Гарнитура ${n}`, 'side'));
    }
    await linkRecipes(CHICKEN, near);
    for (const [index, id] of near.entries()) {
      const far: string[] = [];
      for (let n = 1; n <= 4; n += 1) {
        far.push(await seedRecipe(`Сос ${index + 1}.${n}`, 'sauce'));
      }
      await linkRecipes(id, far);
    }

    const meal = await patchMeal(await emptyMonday(), { recipeId: CHICKEN });

    expect(titles(meal)).toEqual([
      'Гарнитура 1',
      'Гарнитура 2',
      'Гарнитура 3',
      'Сос 1.1',
      'Сос 1.2',
      'Сос 1.3',
      'Сос 1.4',
      'Сос 2.1',
      'Сос 2.2',
      'Сос 2.3',
    ]);
  });

  it('a link added after the recipe was picked does not change the meal', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    const salad = await seedRecipe('Салата', 'side');
    await linkRecipes(CHICKEN, [salad, rice, chimichurri]);

    const meal = await patchMeal(monday, { recipeId: CHICKEN });

    expect(titles(meal)).toEqual(['Ориз', 'Чимичури']);
  });

  it('keeps showing an extra that was archived after it was copied', async () => {
    const { rice } = await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });

    await inject('POST', `/api/recipes/${rice}/archive`);

    expect((await readMeals())[0].extras[0]).toMatchObject({
      title: 'Ориз',
      archivedAt: expect.any(String),
    });
  });
});

/** Asks for a menu of the week and waits for it; returns what `menu.propose` sent to the agent. */
async function propose(): Promise<MenuProposeInput> {
  const sent: string[] = [];
  openclaw.use(
    http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
      const body = (await request.json()) as {
        messages: { content: string }[];
      };
      sent.push(body.messages[0]?.content ?? '');
      return HttpResponse.json(completion(JSON.stringify(proposeFixture)));
    }),
  );
  const asked = await inject('POST', '/api/menu/proposals', {
    weekStart: WEEK,
  });
  expect(asked.statusCode).toBe(202);
  const { id } = asked.json().proposal;
  await expect
    .poll(
      async () =>
        (await inject('GET', `/api/menu/proposals/${id}`)).json().proposal
          .status,
      { timeout: 5_000 },
    )
    .toBe('done');
  expect(sent).toHaveLength(1);
  return JSON.parse(sent[0] ?? '');
}

describe('extras of a meal: a proposed menu', () => {
  it('each day gets the extras of its recipe', async () => {
    await chickenWithSides();
    await propose();

    const meals = await readMeals();

    const withChicken = meals.filter(
      (meal: { recipeId: string }) => meal.recipeId === CHICKEN,
    );
    expect(withChicken).toHaveLength(1);
    for (const meal of meals) {
      expect(titles(meal)).toEqual(
        meal.recipeId === CHICKEN ? ['Ориз', 'Чимичури'] : [],
      );
    }
  });
});

// The same list goes to `meal.replace` and `menu.rework`; their specs check that it does.
describe('extras of a meal: the products the AI sees before it picks', () => {
  /** The product names of a recipe to choose from. */
  function productsOf(input: MenuProposeInput, recipeId: string) {
    return input.recipes.find((recipe) => recipe.id === recipeId)
      ?.ingredientNames;
  }

  it('are its own, in their order, then those of the recipes that would come with it, each once', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const oil = await seedRecipe('Чесново олио', 'sauce');
    await linkRecipes(chimichurri, [oil, CHICKEN]);
    await addProducts(rice, ['ориз', 'масло']);
    await addProducts(chimichurri, ['магданоз', 'чесън', 'лук']);
    await addProducts(oil, ['чесън', 'зехтин']);

    const input = await propose();

    expect(productsOf(input, CHICKEN)).toEqual([
      'пилешко бутче',
      'ориз',
      'лук',
      'морков',
      'масло',
      'магданоз',
      'чесън',
      'зехтин',
    ]);
    expect(productsOf(input, LENTILS)).toEqual([
      'леща',
      'лук',
      'морков',
      'домат',
    ]);
  });

  it('are without those of an archived linked recipe and of what only it brings', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce');
    await linkRecipes(CHICKEN, [salad]);
    await linkRecipes(salad, [dressing]);
    await addProducts(salad, ['маруля']);
    await addProducts(dressing, ['горчица']);
    await inject('POST', `/api/recipes/${salad}/archive`);

    const input = await propose();

    expect(productsOf(input, CHICKEN)).toEqual([
      'пилешко бутче',
      'ориз',
      'лук',
      'морков',
    ]);
  });

  it('stop where the extras do: the 11th recipe brings none', async () => {
    const near: string[] = [];
    for (let n = 1; n <= 5; n += 1) {
      near.push(await seedRecipe(`Гарнитура ${n}`, 'side'));
    }
    const far: string[] = [];
    for (let n = 1; n <= 6; n += 1) {
      far.push(await seedRecipe(`Сос ${n}`, 'sauce'));
    }
    await linkRecipes(CHICKEN, near);
    await linkRecipes(near[0] ?? '', far.slice(0, 5));
    await linkRecipes(near[1] ?? '', far.slice(5));
    await addProducts(far[4] ?? '', ['магданоз']);
    await addProducts(far[5] ?? '', ['горчица']);

    const input = await propose();

    expect(productsOf(input, CHICKEN)).toEqual([
      'пилешко бутче',
      'ориз',
      'лук',
      'морков',
      'магданоз',
    ]);
  });

  it('do not make a side or a preparation one to choose, also when it has the dinner tag', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    await testDb()
      .update(recipe)
      .set({ tags: ['dinner'] })
      .where(inArray(recipe.id, [rice, chimichurri]));

    const ids = (await propose()).recipes.map(({ id }) => id);

    expect(ids).toContain(CHICKEN);
    expect(ids).not.toContain(rice);
    expect(ids).not.toContain(chimichurri);
  });
});

describe('extras of a meal: a later change', () => {
  it('another recipe brings its own instead, and a removed one takes them away', async () => {
    const { chimichurri } = await chickenWithSides();
    const bread = await seedRecipe('Питка', 'side');
    await linkRecipes(LENTILS, [bread, chimichurri]);
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    await decide(monday, chimichurri, { batches: 3, ready: true });

    const changed = await patchMeal(monday, { recipeId: LENTILS });

    expect(titles(changed)).toEqual(['Питка', 'Чимичури']);
    expect(changed.extras[1]).toMatchObject({
      batches: { count: 1, chosen: false },
      ready: false,
    });
    const removed = await patchMeal(monday, { recipeId: null });
    expect(removed.extras).toEqual([]);
  });

  it('„Върни“ brings back exactly the ones before, with their order, batches and readiness', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const bread = await seedRecipe('Питка', 'side');
    await linkRecipes(LENTILS, [bread, chimichurri]);
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    await decide(monday, rice, { ready: true });
    await decide(monday, chimichurri, { batches: 3 });
    const before = (await readMeals())[0];
    // The links as they are now do not matter: the meal’s own extras come back.
    await linkRecipes(CHICKEN, []);

    await patchMeal(monday, { recipeId: LENTILS });
    expect((await restore(monday)).extras).toEqual(before.extras);

    await patchMeal(monday, { recipeId: null });
    expect((await restore(monday)).extras).toEqual(before.extras);
    expect(before.extras).toMatchObject([
      { title: 'Ориз', batches: null, ready: true },
      { title: 'Чимичури', batches: { count: 3, chosen: true }, ready: false },
    ]);
  });

  it('„Върни“ of a recipe picked for an empty day leaves no extras', async () => {
    await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });

    expect((await restore(monday)).extras).toEqual([]);
  });

  it('„Върни“ of a change kept from before the extras brings the recipe back without any', async () => {
    await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    await patchMeal(monday, { recipeId: LENTILS });
    // What the migration left in a row written before it.
    await testDb()
      .update(mealChange)
      .set({ extras: sql`default` })
      .where(eq(mealChange.mealId, monday));

    const meal = await restore(monday);

    expect(meal).toMatchObject({ recipeId: CHICKEN, extras: [] });
  });

  it('a swap of days moves them with their meal', async () => {
    const { chimichurri } = await chickenWithSides();
    const [monday = '', tuesday = ''] = await emptyWeek();
    await patchMeal(monday, { recipeId: CHICKEN });
    await decide(monday, chimichurri, { batches: 2, ready: true });
    const before = (await readMeals())[0];

    const response = await inject('POST', `/api/menu/meals/${monday}/swap`, {
      withMealId: tuesday,
    });

    expect(response.statusCode).toBe(200);
    const [first, second] = response.json().plan.meals;
    expect(first).toMatchObject({ id: tuesday, extras: [] });
    expect(second).toMatchObject({ id: monday, extras: before.extras });
  });

  it('the servings, the cook and the note leave them; computed batches follow the servings, chosen ones do not', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const pesto = await seedRecipe('Песто', 'sauce', 2);
    await linkRecipes(CHICKEN, [rice, chimichurri, pesto]);
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    await decide(monday, rice, { ready: true });
    await decide(monday, pesto, { batches: 1 });

    const meal = await patchMeal(monday, {
      servings: { [DANI.id]: 4, [POLI.id]: 3 },
      cookUserId: POLI.id,
      note: 'с гости',
    });

    expect(meal.extras).toMatchObject([
      { title: 'Ориз', batches: null, ready: true },
      { title: 'Чимичури', batches: { count: 2, chosen: false } },
      { title: 'Песто', batches: { count: 1, chosen: true } },
    ]);
  });
});

function putExtra(mealId: string, recipeId: string, payload: object) {
  return inject('PUT', `/api/menu/meals/${mealId}/extras/${recipeId}`, payload);
}

function removeExtra(mealId: string, recipeId: string) {
  return inject('DELETE', `/api/menu/meals/${mealId}/extras/${recipeId}`);
}

describe('extras of a meal: changed and removed for the day', () => {
  let monday: string;
  let rice: string;
  let chimichurri: string;

  /** Monday with the chicken, its rice and its chimichurri (for 6; the meal is for 2). */
  beforeEach(async () => {
    ({ rice, chimichurri } = await chickenWithSides());
    monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
  });

  it('PUT sets the batches of a preparation, again with the same answer; null goes back to the computed ones', async () => {
    const response = await putExtra(monday, chimichurri, { batches: 3 });

    expect(response.statusCode).toBe(200);
    const { meal } = response.json();
    expect(meal.extras).toMatchObject([
      { title: 'Ориз', batches: null, ready: false },
      { title: 'Чимичури', batches: { count: 3, chosen: true }, ready: false },
    ]);
    const again = await putExtra(monday, chimichurri, { batches: 3 });
    expect(again.json()).toEqual(response.json());
    expect((await readMeals())[0].extras).toEqual(meal.extras);

    const computed = await putExtra(monday, chimichurri, { batches: null });
    expect(computed.json().meal.extras[1]).toMatchObject({
      batches: { count: 1, chosen: false },
    });
  });

  it('PUT marks an extra of any kind ready and back, and leaves what the body does not carry', async () => {
    await putExtra(monday, chimichurri, { batches: 2 });

    await putExtra(monday, rice, { ready: true });
    const response = await putExtra(monday, chimichurri, { ready: true });

    expect(response.json().meal.extras).toMatchObject([
      { title: 'Ориз', ready: true },
      { title: 'Чимичури', batches: { count: 2, chosen: true }, ready: true },
    ]);
    const back = await putExtra(monday, chimichurri, { ready: false });
    expect(back.json().meal.extras[1]).toMatchObject({
      batches: { count: 2, chosen: true },
      ready: false,
    });
  });

  it('DELETE removes the extra from this meal only, and again changes nothing', async () => {
    const response = await removeExtra(monday, rice);

    expect(response.statusCode).toBe(200);
    expect(titles(response.json().meal)).toEqual(['Чимичури']);
    const again = await removeExtra(monday, rice);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(response.json());
    const recipe = (await inject('GET', `/api/recipes/${CHICKEN}`)).json()
      .recipe;
    expect(
      recipe.linkedRecipes.map((linked: { title: string }) => linked.title),
    ).toEqual(['Ориз', 'Чимичури']);
  });

  it.each([0, 10, 1.5, '2'])('answers 400 for %j batches', async (batches) => {
    const response = await putExtra(monday, chimichurri, { batches });

    expect(response.statusCode).toBe(400);
  });

  it('answers 400 for batches of a side, with nothing stored', async () => {
    const response = await putExtra(monday, rice, { batches: 2, ready: true });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_action' });
    expect((await readMeals())[0].extras[0]).toMatchObject({
      batches: null,
      ready: false,
    });
  });

  it('answers 404 for an unknown meal and for a recipe that is not an extra of it', async () => {
    const unknown = 'd0000000-0000-4000-8000-000000000001';

    expect((await putExtra(unknown, rice, { ready: true })).statusCode).toBe(
      404,
    );
    expect((await removeExtra(unknown, rice)).statusCode).toBe(404);
    expect((await putExtra(monday, LENTILS, { ready: true })).statusCode).toBe(
      404,
    );
  });

  it('answers 409 for a meal without a recipe', async () => {
    await patchMeal(monday, { recipeId: null });

    for (const response of [
      await putExtra(monday, rice, { ready: true }),
      await removeExtra(monday, rice),
    ]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'meal_without_recipe' });
    }
  });

  it('needs an acting user', async () => {
    const url = `/api/menu/meals/${monday}/extras/${rice}`;

    const put = await app.inject({
      method: 'PUT',
      url,
      payload: { ready: true },
    });
    const remove = await app.inject({ method: 'DELETE', url });

    expect([put.statusCode, remove.statusCode]).toEqual([400, 400]);
    expect((await readMeals())[0].extras[0]).toMatchObject({ ready: false });
  });

  it('answers 409 past_meal for a past day', async () => {
    clock = TUESDAY;

    for (const response of [
      await putExtra(monday, rice, { ready: true }),
      await removeExtra(monday, rice),
    ]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'past_meal' });
    }
    expect((await readMeals())[0].extras).toHaveLength(2);
  });

  it('answers 409 menu_reworking while the week is being reworked', async () => {
    await testDb().execute(
      sql`insert into menu_rework_request (week_start, plan_id, requested_by)
          select week_start, id, ${DANI.id} from meal_plan`,
    );

    for (const response of [
      await putExtra(monday, rice, { ready: true }),
      await removeExtra(monday, rice),
    ]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'menu_reworking' });
    }
    expect((await readMeals())[0].extras).toHaveLength(2);
  });

  it('is not a change of the meal: the votes, the thread and the other’s news stay, and „Върни“ still works', async () => {
    const vote = await app.inject({
      method: 'PUT',
      url: `/api/menu/meals/${monday}/vote`,
      headers: { 'x-acting-user': POLI.id },
      payload: { value: 'down' },
    });
    const before = vote.json().meal;
    const news = await testDb().select().from(menuActivity);

    await putExtra(monday, chimichurri, { batches: 3 });
    await putExtra(monday, rice, { ready: true });
    const after = (await removeExtra(monday, rice)).json().meal;

    const { extras: _before, ...mealBefore } = before;
    const { extras: _after, ...mealAfter } = after;
    expect(mealAfter).toEqual(mealBefore);
    expect(await testDb().select().from(menuActivity)).toEqual(news);
    expect(await restore(monday)).toMatchObject({ recipeId: null, extras: [] });
  });

  it('„Върни“ after a later change brings back what was chosen and not what was removed', async () => {
    await putExtra(monday, chimichurri, { batches: 3, ready: true });
    await removeExtra(monday, rice);

    await patchMeal(monday, { recipeId: LENTILS });

    expect((await restore(monday)).extras).toMatchObject([
      { title: 'Чимичури', batches: { count: 3, chosen: true }, ready: true },
    ]);
  });

  it('every change signals menu.changed and shopping.changed for the week, a refused one nothing', async () => {
    const signals: unknown[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));
    const both = [
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'shopping.changed', weekStart: WEEK },
    ];

    await putExtra(monday, chimichurri, { batches: 3 });
    expect(signals.splice(0)).toEqual(both);
    await putExtra(monday, rice, { ready: true });
    expect(signals.splice(0)).toEqual(both);
    await removeExtra(monday, rice);
    expect(signals.splice(0)).toEqual(both);
    await putExtra(monday, rice, { ready: true });
    expect(signals).toEqual([]);
    unsubscribe();
  });
});

/**
 * Sends `request` while another change of the week is under way: `write` is done but not committed when the request
 * comes, and commits once the request waits for the week.
 */
async function behind<T>(
  write: (tx: DbExecutor) => Promise<unknown>,
  request: () => Promise<T>,
): Promise<T> {
  const { waiting } = await testDb().transaction(async (tx) => {
    await lockWeek(tx, WEEK);
    await write(tx);
    const sent = request();
    await expect
      .poll(async () => {
        const { rows } = await testDb().execute(
          sql`select 1 from pg_locks
              where locktype = 'advisory' and not granted
                and database = (select oid from pg_database where datname = current_database())`,
        );
        return rows.length;
      })
      .toBe(1);
    return { waiting: sent };
  });
  return waiting;
}

describe('extras of a meal: a change that waits behind an uncommitted one of the same week', () => {
  let monday: string;
  let rice: string;
  let chimichurri: string;

  beforeEach(async () => {
    ({ rice, chimichurri } = await chickenWithSides());
    monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
  });

  it('another recipe keeps for „Върни“ the extras as the first change left them', async () => {
    await behind(
      async (tx) => {
        await updateMealExtra(tx, monday, chimichurri, { batches: 3 });
        await deleteMealExtra(tx, monday, rice);
      },
      () => patchMeal(monday, { recipeId: LENTILS }),
    );

    expect((await restore(monday)).extras).toMatchObject([
      { title: 'Чимичури', batches: { count: 3, chosen: true } },
    ]);
  });

  it('„Върни“ is refused when the recipe was changed again meanwhile', async () => {
    await patchMeal(monday, { recipeId: LENTILS });

    const response = await behind(
      (tx) =>
        tx
          .update(mealTable)
          .set({ recipeId: null })
          .where(eq(mealTable.id, monday)),
      () => inject('POST', `/api/menu/meals/${monday}/restore`),
    );

    expect(response.statusCode).toBe(409);
    expect((await readMeals())[0].recipeId).toBeNull();
  });

  it('a swap starts from the days as they are by then', async () => {
    const meals = await readMeals();
    const [tuesday, wednesday] = [meals[1].id, meals[2].id];

    const response = await behind(
      async (tx) => {
        const [a, b] = [
          await findMeal(tx, monday),
          await findMeal(tx, wednesday),
        ];
        if (!a || !b) {
          throw new Error('no such meals');
        }
        await swapMealDates(tx, a, b, NOW);
      },
      () =>
        inject('POST', `/api/menu/meals/${monday}/swap`, {
          withMealId: tuesday,
        }),
    );

    expect(response.statusCode).toBe(200);
    expect(
      response.json().plan.meals.map((meal: { id: string }) => meal.id),
    ).toEqual([
      wednesday,
      monday,
      tuesday,
      ...meals.slice(3).map((meal: { id: string }) => meal.id),
    ]);
  });
});

/** „Добави“: `PUT` without anything to change. */
function addExtra(mealId: string, recipeId: string) {
  return putExtra(mealId, recipeId, {});
}

describe('extras of a meal: added for the day', () => {
  let monday: string;
  let rice: string;
  let chimichurri: string;

  /** Monday with the chicken, its rice and its chimichurri (for 6; the meal is for 2). */
  beforeEach(async () => {
    ({ rice, chimichurri } = await chickenWithSides());
    monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
  });

  it('a salad comes after the others and brings its dressing, to this meal only', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce', 2);
    await linkRecipes(salad, [dressing]);
    // The removed one leaves a hole in the positions.
    await removeExtra(monday, rice);

    const response = await addExtra(monday, salad);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal.extras).toMatchObject([
      { title: 'Чимичури' },
      { title: 'Салата', batches: null, ready: false },
      { title: 'Дресинг', batches: { count: 1, chosen: false }, ready: false },
    ]);
    expect((await readMeals())[0].extras).toEqual(response.json().meal.extras);
    const recipe = (await inject('GET', `/api/recipes/${CHICKEN}`)).json()
      .recipe;
    expect(
      recipe.linkedRecipes.map((linked: { title: string }) => linked.title),
    ).toEqual(['Ориз', 'Чимичури']);
  });

  it('a dish can be one too', async () => {
    const response = await addExtra(monday, LENTILS);

    expect(response.json().meal.extras[2]).toMatchObject({
      recipeId: LENTILS,
      kind: 'dish',
      batches: null,
    });
  });

  it('added again changes nothing: not its batches and readiness, nor what was removed after it', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce');
    await linkRecipes(salad, [dressing, chimichurri]);
    await putExtra(monday, chimichurri, { batches: 3, ready: true });
    await addExtra(monday, salad);
    await removeExtra(monday, dressing);
    const before = (await readMeals())[0].extras;

    const again = await addExtra(monday, salad);
    const sauce = await addExtra(monday, chimichurri);

    expect([again.statusCode, sauce.statusCode]).toEqual([200, 200]);
    expect(sauce.json().meal.extras).toEqual(before);
    expect(before).toMatchObject([
      { title: 'Ориз' },
      { title: 'Чимичури', batches: { count: 3, chosen: true }, ready: true },
      { title: 'Салата' },
    ]);
  });

  it('brings neither the main recipe, nor an archived one, nor what the main one lost for the day', async () => {
    const salad = await seedRecipe('Салата', 'side');
    const dressing = await seedRecipe('Дресинг', 'sauce');
    const herbs = await seedRecipe('Билкова смес', 'spice_mix');
    await linkRecipes(salad, [CHICKEN, dressing, herbs]);
    await inject('POST', `/api/recipes/${dressing}/archive`);
    await removeExtra(monday, rice);

    const response = await addExtra(monday, salad);

    expect(titles(response.json().meal)).toEqual([
      'Чимичури',
      'Салата',
      'Билкова смес',
    ]);
  });

  it('brings as many as fit in 10, then refuses another one with nothing stored', async () => {
    for (let n = 1; n <= 5; n += 1) {
      await addExtra(monday, await seedRecipe(`Гарнитура ${n}`, 'side'));
    }
    const salad = await seedRecipe('Салата', 'side');
    const sauces: string[] = [];
    for (let n = 1; n <= 4; n += 1) {
      sauces.push(await seedRecipe(`Сос ${n}`, 'sauce'));
    }
    await linkRecipes(salad, [chimichurri, ...sauces]);

    const full = (await addExtra(monday, salad)).json().meal;

    expect(titles(full)).toHaveLength(10);
    expect(titles(full).slice(7)).toEqual(['Салата', 'Сос 1', 'Сос 2']);
    const refused = await addExtra(monday, sauces[2] ?? '');
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      error: 'conflict',
      message:
        'Към ястието вече има 10 допълнения, повече не се събират. Махни някое.',
    });
    expect((await addExtra(monday, salad)).statusCode).toBe(200);
    expect((await readMeals())[0].extras).toEqual(full.extras);
  });

  it('answers 400 for the main recipe, an unknown one and an archived one', async () => {
    const salad = await seedRecipe('Салата', 'side');
    await inject('POST', `/api/recipes/${salad}/archive`);

    const main = await addExtra(monday, CHICKEN);
    const unknown = await addExtra(
      monday,
      'd0000000-0000-4000-8000-000000000001',
    );
    const archived = await addExtra(monday, salad);

    expect(main.statusCode).toBe(400);
    expect(main.json()).toMatchObject({ error: 'invalid_action' });
    for (const response of [unknown, archived]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    }
    expect((await readMeals())[0].extras).toHaveLength(2);
  });

  it('is refused as the other changes: no acting user, no recipe, a rework, a past day', async () => {
    const salad = await seedRecipe('Салата', 'side');

    const nobody = await app.inject({
      method: 'PUT',
      url: `/api/menu/meals/${monday}/extras/${salad}`,
      payload: {},
    });
    expect(nobody.statusCode).toBe(400);

    const empty = (await readMeals())[1].id;
    expect((await addExtra(empty, salad)).json()).toMatchObject({
      code: 'meal_without_recipe',
    });

    await testDb().execute(
      sql`insert into menu_rework_request (week_start, plan_id, requested_by)
          select week_start, id, ${DANI.id} from meal_plan`,
    );
    expect((await addExtra(monday, salad)).json()).toMatchObject({
      code: 'menu_reworking',
    });
    await testDb().execute(sql`delete from menu_rework_request`);

    clock = TUESDAY;
    expect((await addExtra(monday, salad)).json()).toMatchObject({
      code: 'past_meal',
    });
    expect((await readMeals())[0].extras).toHaveLength(2);
  });

  it('keeps the votes and the thread, writes no news and signals both screens', async () => {
    const vote = await app.inject({
      method: 'PUT',
      url: `/api/menu/meals/${monday}/vote`,
      headers: { 'x-acting-user': POLI.id },
      payload: { value: 'down' },
    });
    const { extras: _before, ...before } = vote.json().meal;
    const news = await testDb().select().from(menuActivity);
    const salad = await seedRecipe('Салата', 'side');
    const signals: unknown[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    const { extras, ...after } = (await addExtra(monday, salad)).json().meal;
    unsubscribe();

    expect(extras).toHaveLength(3);
    expect(after).toEqual(before);
    expect(await testDb().select().from(menuActivity)).toEqual(news);
    expect(signals).toEqual([
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'shopping.changed', weekStart: WEEK },
    ]);
  });
});

describe('extras of cooking.dinner in GET /api/dashboard', () => {
  /** Monday 2 November 2026, 18:00 in Sofia: the first meal of the week is today's dinner. */
  const MONDAY = new Date('2026-11-02T16:00:00Z');

  async function dinnerToday() {
    const today = buildTestApp({ now: () => MONDAY });
    try {
      const response = await today.inject({
        method: 'GET',
        url: '/api/dashboard',
      });
      expect(response.statusCode).toBe(200);
      return dashboardResponseSchema.parse(response.json()).cooking.dinner;
    } finally {
      await today.close();
    }
  }

  it('are the extras of today’s dinner with the servings they are made for: a side for the meal’s, a preparation in whole batches', async () => {
    const { rice, chimichurri } = await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, {
      recipeId: CHICKEN,
      servings: { [DANI.id]: 4, [POLI.id]: 3 },
    });

    expect((await dinnerToday())?.extras).toEqual([
      { recipeId: rice, title: 'Ориз', servings: 7, ready: false },
      { recipeId: chimichurri, title: 'Чимичури', servings: 12, ready: false },
    ]);
  });

  it('follow the chosen batches and say what is ready', async () => {
    const { chimichurri } = await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, { recipeId: CHICKEN });
    await decide(monday, chimichurri, { batches: 3, ready: true });

    expect((await dinnerToday())?.extras?.[1]).toEqual({
      recipeId: chimichurri,
      title: 'Чимичури',
      servings: 18,
      ready: true,
    });
  });

  it('are made for 0 servings when nobody eats, also with chosen batches', async () => {
    const { chimichurri } = await chickenWithSides();
    const monday = await emptyMonday();
    await patchMeal(monday, {
      recipeId: CHICKEN,
      servings: { [DANI.id]: 0, [POLI.id]: 0 },
    });
    await decide(monday, chimichurri, { batches: 2 });

    expect(
      (await dinnerToday())?.extras?.map((extra) => extra.servings),
    ).toEqual([0, 0]);
  });
});
