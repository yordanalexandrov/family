import type { ServerEvent } from '@family/shared';
import proposeInput from '@family/shared/fixtures/menu-propose.input.json' with {
  type: 'json',
};
import proposeFixture from '@family/shared/fixtures/menu-propose.valid.json' with {
  type: 'json',
};
import { eq } from 'drizzle-orm';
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
  vi,
} from 'vitest';
import { recipe } from '../db/schema/food.js';
import { meal, mealComment, mealVote } from '../db/schema/menu.js';
import { buildTestApp } from '../test/app.js';
import { testDb } from '../test/db.js';
import { seedDinnerTaggedSauce, seedFixtureRecipes } from '../test/menu.js';
import {
  CHAT_COMPLETIONS_URL,
  completion,
  openclaw,
} from '../test/openclaw.js';
import { stockPantry } from '../test/pantry.js';
import { DANI, POLI, RECEPTURKO } from '../test/users.js';

/** Wednesday 28 October 2026, 10:00 in Sofia: the week of 2 November has not begun. */
const NOW = new Date('2026-10-28T08:00:00Z');
/** The week of the recorded `menu.propose` fixture. */
const WEEK = proposeInput.weekStart;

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
  answerInTurn(JSON.stringify(proposeFixture));
});

afterEach(() => openclaw.resetHandlers());

afterAll(async () => {
  await app.close();
  openclaw.close();
});

const headers = { 'x-acting-user': DANI.id };

function inject(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
  target = app,
) {
  return target.inject({ method, url, headers, payload });
}

/** The recorded `menu.propose` answer, cloned so a spec can break it. */
function fixture(): typeof proposeFixture {
  return structuredClone(proposeFixture);
}

/** Answers the chat completions in turn with `contents` (the last one from then on); returns the request bodies. */
function answerInTurn(...contents: string[]) {
  const bodies: {
    model: string;
    messages: { role: string; content: string }[];
    response_format: { json_schema: { name: string } };
  }[] = [];
  openclaw.use(
    http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
      bodies.push((await request.json()) as (typeof bodies)[number]);
      const content = contents[bodies.length - 1] ?? contents.at(-1) ?? '';
      return HttpResponse.json(completion(content));
    }),
  );
  return bodies;
}

async function createPlan(weekStart: string) {
  const response = await inject('POST', '/api/menu/plans', { weekStart });
  expect(response.statusCode).toBe(201);
  return response.json().plan;
}

function getPlan(weekStart: string) {
  return inject('GET', `/api/menu/plans?weekStart=${weekStart}`);
}

function patchMeal(id: string, payload: object, as = DANI.id) {
  return app.inject({
    method: 'PATCH',
    url: `/api/menu/meals/${id}`,
    headers: { 'x-acting-user': as },
    payload,
  });
}

/** `PUT` the vote of `as` for a meal, or `DELETE` it with `value` null. */
function vote(id: string, value: 'up' | 'down' | null, as = DANI.id) {
  return app.inject({
    method: value === null ? 'DELETE' : 'PUT',
    url: `/api/menu/meals/${id}/vote`,
    headers: { 'x-acting-user': as },
    ...(value === null ? {} : { payload: { value } }),
  });
}

/** The week of `NOW` (Wednesday 28 October): Monday 26 and Tuesday 27 are past days. */
const THIS_WEEK = '2026-10-26';

async function propose(payload: object, target = app) {
  const response = await inject('POST', '/api/menu/proposals', payload, target);
  expect(response.statusCode).toBe(202);
  return response.json().proposal;
}

/** Polls `GET /api/menu/proposals/:id` until the background run has finished. */
async function finished(id: string, target = app, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const response = await inject(
      'GET',
      `/api/menu/proposals/${id}`,
      undefined,
      target,
    );
    expect(response.statusCode).toBe(200);
    const { proposal } = response.json();
    if (proposal.status !== 'pending') {
      return proposal;
    }
    if (Date.now() > deadline) {
      throw new Error(`proposal ${id} still pending`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A plan for the fixture's week the way the agent made it. */
/**
 * Gives `meal` a note, so it is not an empty day (GLOSSARY: Ястие) and can be voted on, and takes back the up vote of
 * the one who wrote it, so the meal starts without votes.
 */
async function withNote(meal: { id: string }, note = 'остатъци') {
  expect((await patchMeal(meal.id, { note })).statusCode).toBe(200);
  expect((await vote(meal.id, null)).statusCode).toBe(200);
}

async function proposedPlan() {
  const proposal = await propose({ weekStart: WEEK });
  expect(await finished(proposal.id)).toMatchObject({ status: 'done' });
  return (await getPlan(WEEK)).json().plan;
}

/** One proposed dinner of an answer. */
function day(date: string, recipe: string) {
  return { date, slot: 'dinner', recipeId: recipe, why: 'Защото.' };
}

/** Id of recipe `n` of the fixture registry. */
function recipeId(n: number) {
  return `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

describe('POST /api/menu/plans', () => {
  it('creates an empty plan: 7 dinners without a recipe, one serving for each person and none for Рецептурко', async () => {
    const created = await inject('POST', '/api/menu/plans', {
      weekStart: WEEK,
    });

    expect(created.statusCode).toBe(201);
    const { plan } = created.json();
    expect(plan).toMatchObject({
      weekStart: WEEK,
      summary: null,
      createdBy: DANI.id,
    });
    expect(plan.meals.map((m: { date: string }) => m.date)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ]);
    for (const meal of plan.meals) {
      expect(meal).toMatchObject({
        planId: plan.id,
        slot: 'dinner',
        recipeId: null,
        recipe: null,
        note: null,
        cookUserId: null,
        why: null,
        servings: { [DANI.id]: 1, [POLI.id]: 1 },
      });
    }

    const read = await inject('GET', `/api/menu/plans?weekStart=${WEEK}`);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ plan });
  });
});

describe('POST /api/menu/plans refusals', () => {
  it('answers 409 when the week already has a plan', async () => {
    await createPlan(WEEK);

    const again = await inject('POST', '/api/menu/plans', { weekStart: WEEK });

    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: 'conflict' });
  });

  it('answers 409 while a proposal for the week is pending', async () => {
    let release = () => {};
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(completion(JSON.stringify(fixture())));
      }),
    );
    const proposal = await propose({ weekStart: WEEK });

    const created = await inject('POST', '/api/menu/plans', {
      weekStart: WEEK,
    });

    expect(created.statusCode).toBe(409);
    release();
    await finished(proposal.id);
  });

  it('takes the week once when an empty plan and a proposal are asked for at the same time', async () => {
    for (let round = 0; round < 5; round++) {
      const [plan, proposal] = await Promise.all([
        inject('POST', '/api/menu/plans', { weekStart: WEEK }),
        inject('POST', '/api/menu/proposals', { weekStart: WEEK }),
      ]);

      const statuses = [plan.statusCode, proposal.statusCode];
      expect(statuses).toContain(409);
      if (proposal.statusCode === 202) {
        expect(plan.statusCode).toBe(409);
        // The run makes the plan; no empty plan slipped in before it.
        expect(await finished(proposal.json().proposal.id)).toMatchObject({
          status: 'done',
        });
      } else {
        expect(plan.statusCode).toBe(201);
      }
      const { plan: taken } = (await getPlan(WEEK)).json();
      expect(
        (await inject('DELETE', `/api/menu/plans/${taken.id}`)).statusCode,
      ).toBe(204);
    }
  });

  it('answers 400 for a week that does not start on Monday', async () => {
    const response = await inject('POST', '/api/menu/plans', {
      weekStart: '2026-11-03',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error' });
  });
});

describe('GET /api/menu/plans', () => {
  it('answers 404 no_plan for a week without a plan', async () => {
    const response = await getPlan(WEEK);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: 'not_found',
      code: 'no_plan',
    });
  });

  it('lists the plans whose week starts between from and to, without meals, oldest first', async () => {
    await createPlan('2026-10-12');
    const first = await createPlan('2026-10-19');
    const second = await createPlan('2026-10-26');
    await createPlan(WEEK);

    const response = await inject(
      'GET',
      '/api/menu/plans?from=2026-10-19&to=2026-10-26',
    );

    expect(response.statusCode).toBe(200);
    const { meals: _first, ...firstSummary } = first;
    const { meals: _second, ...secondSummary } = second;
    expect(response.json()).toEqual({ plans: [firstSummary, secondSummary] });
  });
});

describe('menu without an acting user (kiosk)', () => {
  it('reads the plan, but refuses to change it', async () => {
    const plan = await createPlan(WEEK);

    const read = await app.inject({
      method: 'GET',
      url: `/api/menu/plans?weekStart=${WEEK}`,
    });
    const meal = plan.meals[0];
    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/menu/meals/${meal.id}`,
      payload: { note: 'ядем навън' },
    });

    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ plan });
    expect(patch.statusCode).toBe(400);
    expect(patch.json()).toMatchObject({ error: 'missing_acting_user' });
  });

  it('reads the week’s proposal, by week and by id, but refuses to ask for one', async () => {
    const proposal = await propose({ weekStart: WEEK });

    const byWeek = await app.inject({
      method: 'GET',
      url: `/api/menu/proposals?weekStart=${WEEK}`,
    });
    const byId = await app.inject({
      method: 'GET',
      url: `/api/menu/proposals/${proposal.id}`,
    });
    const ask = await app.inject({
      method: 'POST',
      url: '/api/menu/proposals',
      payload: { weekStart: WEEK },
    });

    expect(byWeek.statusCode).toBe(200);
    expect(byWeek.json()).toMatchObject({
      proposal: { id: proposal.id, requestedBy: DANI.id },
    });
    expect(byId.statusCode).toBe(200);
    expect(byId.json()).toMatchObject({ proposal: { id: proposal.id } });
    expect(ask.statusCode).toBe(400);
    expect(ask.json()).toMatchObject({ error: 'missing_acting_user' });
  });
});

describe('PATCH /api/menu/meals/:id', () => {
  it('sets the recipe, the cook, the servings and a note, and returns the meal with its recipe', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;

    const response = await patchMeal(monday.id, {
      recipeId: recipeId(5),
      cookUserId: POLI.id,
      servings: { [DANI.id]: 2, [POLI.id]: 0 },
      note: '  с двойна порция  ',
    });

    expect(response.statusCode).toBe(200);
    const expected = {
      ...monday,
      recipeId: recipeId(5),
      recipe: { title: 'Мусака', archivedAt: null, rating: null },
      cookUserId: POLI.id,
      servings: { [DANI.id]: 2, [POLI.id]: 0 },
      note: 'с двойна порция',
      votes: [{ userId: DANI.id, value: 'up' }],
      lastComment: expect.objectContaining({
        kind: 'system',
        body: 'избра „Мусака“',
      }),
      commentCount: 1,
    };
    expect(response.json()).toEqual({ meal: expected });
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(expected);
  });

  it('clears the agent’s why when the recipe is changed by hand, and keeps it otherwise', async () => {
    const plan = await proposedPlan();
    const [monday, tuesday] = plan.meals;
    expect(monday.why).toEqual(expect.any(String));

    const changed = await patchMeal(monday.id, { recipeId: recipeId(9) });
    const cookOnly = await patchMeal(tuesday.id, {
      recipeId: tuesday.recipeId,
      cookUserId: DANI.id,
    });

    expect(changed.json().meal).toMatchObject({
      recipeId: recipeId(9),
      why: null,
    });
    expect(cookOnly.json().meal).toMatchObject({
      recipeId: tuesday.recipeId,
      cookUserId: DANI.id,
      why: tuesday.why,
    });
  });

  it('empties a meal: no recipe and a blank note', async () => {
    const plan = await proposedPlan();

    const response = await patchMeal(plan.meals[0].id, {
      recipeId: null,
      note: '   ',
    });

    expect(response.json().meal).toMatchObject({
      recipeId: null,
      recipe: null,
      note: null,
      why: null,
    });
  });

  it('answers 400 for an archived or unknown recipe, and leaves the meal as it was', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await inject('POST', `/api/recipes/${recipeId(5)}/archive`);

    const archived = await patchMeal(monday.id, { recipeId: recipeId(5) });
    const unknown = await patchMeal(monday.id, {
      recipeId: '99999999-9999-4999-8999-999999999999',
    });

    expect(archived.statusCode).toBe(400);
    expect(archived.json()).toMatchObject({ error: 'invalid_reference' });
    expect(unknown.statusCode).toBe(400);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(monday);
  });

  it('answers 400 for a recipe without the dinner tag, unless the meal keeps the recipe it has', async () => {
    const plan = await proposedPlan();
    const [monday, tuesday] = plan.meals;
    const db = testDb();
    const [lunchOnly] = await db
      .insert(recipe)
      .values({
        title: 'Супа',
        servings: 4,
        steps: [{ text: 'Свари.' }],
        tags: ['lunch'],
      })
      .returning({ id: recipe.id });
    // A recipe of the plan that lost its dinner tag later.
    await db
      .update(recipe)
      .set({ tags: [] })
      .where(eq(recipe.id, tuesday.recipeId));

    const notDinner = await patchMeal(monday.id, { recipeId: lunchOnly?.id });
    const kept = await patchMeal(tuesday.id, {
      recipeId: tuesday.recipeId,
      cookUserId: POLI.id,
    });

    expect(notDinner.statusCode).toBe(400);
    expect(notDinner.json()).toMatchObject({ error: 'invalid_reference' });
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(monday);
    expect(kept.statusCode).toBe(200);
    expect(kept.json().meal).toMatchObject({
      recipeId: tuesday.recipeId,
      cookUserId: POLI.id,
    });
  });

  it('answers 400 for a recipe that is not a dish, whatever its tags, and leaves the meal as it was', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;

    const sauce = await patchMeal(monday.id, {
      recipeId: await seedDinnerTaggedSauce(),
    });

    expect(sauce.statusCode).toBe(400);
    expect(sauce.json()).toMatchObject({ error: 'invalid_reference' });
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(monday);
  });

  it('a recipe whose kind changed stays in the meals it is in', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    const { recipe: dish } = (
      await inject('GET', `/api/recipes/${recipeId(1)}`)
    ).json();
    const changed = await inject('PUT', `/api/recipes/${recipeId(1)}`, {
      title: dish.title,
      kind: 'side',
      servings: dish.servings,
      steps: dish.steps,
      tags: dish.tags,
      ingredients: [],
    });
    expect(changed.json().recipe).toMatchObject({ kind: 'side' });

    const kept = await patchMeal(monday.id, {
      recipeId: recipeId(1),
      cookUserId: POLI.id,
    });

    expect(kept.statusCode).toBe(200);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toMatchObject({
      recipeId: recipeId(1),
      recipe: { title: dish.title },
      cookUserId: POLI.id,
    });
  });

  it('bumps the plan’s updatedAt to the time of the change', async () => {
    const plan = await createPlan(WEEK);
    clock = new Date('2026-10-29T15:30:00Z');

    await patchMeal(plan.meals[0].id, { note: 'навън' });

    expect((await getPlan(WEEK)).json().plan.updatedAt).toBe(
      '2026-10-29T15:30:00.000Z',
    );
  });

  it('keeps showing a recipe that was archived after it was planned', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await inject('POST', `/api/recipes/${monday.recipeId}/archive`);

    const meal = (await getPlan(WEEK)).json().plan.meals[0];

    expect(meal.recipeId).toBe(monday.recipeId);
    expect(meal.recipe).toEqual({
      title: monday.recipe.title,
      archivedAt: expect.any(String),
      rating: monday.recipe.rating,
    });
  });

  it('shows the rating of the meal’s recipe, for “Как беше?”', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await inject('PUT', `/api/recipes/${monday.recipeId}/rating`, {
      rating: 4,
    });

    const meal = (await getPlan(WEEK)).json().plan.meals[0];

    expect(meal.recipe).toMatchObject({
      title: monday.recipe.title,
      rating: 4,
    });
  });

  it('answers 400 for a cook or servings of an unknown user', async () => {
    const plan = await createPlan(WEEK);
    const stranger = '99999999-9999-4999-8999-999999999999';

    const cook = await patchMeal(plan.meals[0].id, { cookUserId: stranger });
    const servings = await patchMeal(plan.meals[0].id, {
      servings: { [stranger]: 1 },
    });

    expect(cook.statusCode).toBe(400);
    expect(cook.json()).toMatchObject({ error: 'invalid_reference' });
    expect(servings.statusCode).toBe(400);
  });

  it('answers 400 for Рецептурко as a cook or with servings (ADR-0014)', async () => {
    const plan = await createPlan(WEEK);

    const cook = await patchMeal(plan.meals[0].id, {
      cookUserId: RECEPTURKO.id,
    });
    const servings = await patchMeal(plan.meals[0].id, {
      servings: { [DANI.id]: 1, [RECEPTURKO.id]: 1 },
    });

    expect(cook.statusCode).toBe(400);
    expect(cook.json()).toMatchObject({ error: 'invalid_reference' });
    expect(servings.statusCode).toBe(400);
  });

  it('answers 404 for an unknown meal', async () => {
    const response = await patchMeal('99999999-9999-4999-8999-999999999999', {
      note: 'навън',
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('votes', () => {
  it('puts, changes and takes back the acting user’s vote, and returns the meal with all votes', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await withNote(monday);

    const up = await vote(monday.id, 'up');
    const poli = await vote(monday.id, 'down', POLI.id);
    const changed = await vote(monday.id, 'down');
    const back = await vote(monday.id, null, POLI.id);

    expect(up.statusCode).toBe(200);
    expect(up.json().meal).toMatchObject({
      id: monday.id,
      votes: [{ userId: DANI.id, value: 'up' }],
    });
    expect(poli.json().meal.votes).toEqual([
      { userId: DANI.id, value: 'up' },
      { userId: POLI.id, value: 'down' },
    ]);
    expect(changed.json().meal.votes).toEqual([
      { userId: DANI.id, value: 'down' },
      { userId: POLI.id, value: 'down' },
    ]);
    expect(back.statusCode).toBe(200);
    expect(back.json().meal.votes).toEqual([
      { userId: DANI.id, value: 'down' },
    ]);
    expect((await getPlan(WEEK)).json().plan.meals[0].votes).toEqual([
      { userId: DANI.id, value: 'down' },
    ]);
  });

  it('taking back a vote that is not there leaves the meal as it is', async () => {
    const plan = await createPlan(WEEK);

    const response = await vote(plan.meals[0].id, null);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal.votes).toEqual([]);
  });

  it('answers 400 for a value that is neither up nor down, and 404 for an unknown meal', async () => {
    const plan = await createPlan(WEEK);

    const bad = await inject(
      'PUT',
      `/api/menu/meals/${plan.meals[0].id}/vote`,
      { value: 'maybe' },
    );
    const unknown = await vote('99999999-9999-4999-8999-999999999999', 'up');

    expect(bad.statusCode).toBe(400);
    expect(unknown.statusCode).toBe(404);
  });

  it('refuses a vote without an acting user (kiosk)', async () => {
    const plan = await createPlan(WEEK);

    const response = await app.inject({
      method: 'PUT',
      url: `/api/menu/meals/${plan.meals[0].id}/vote`,
      payload: { value: 'up' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'missing_acting_user' });
  });

  it('answers 409 past_meal for a vote on a day before today (Sofia), and keeps the votes', async () => {
    // Tuesday 27 October, 10:00 in Sofia.
    clock = new Date('2026-10-27T08:00:00Z');
    const plan = await createPlan(THIS_WEEK);
    const [monday, tuesday, wednesday] = plan.meals;
    await withNote(tuesday);
    await withNote(wednesday);
    await vote(tuesday.id, 'up');
    // Wednesday 28 October, 00:30 in Sofia: Tuesday is now past.
    clock = new Date('2026-10-27T22:30:00Z');

    const put = await vote(monday.id, 'up');
    const taken = await vote(tuesday.id, null);
    const today = await vote(wednesday.id, 'up');

    expect(put.statusCode).toBe(409);
    expect(put.json()).toMatchObject({ error: 'conflict', code: 'past_meal' });
    expect(taken.statusCode).toBe(409);
    expect(today.statusCode).toBe(200);
    expect((await getPlan(THIS_WEEK)).json().plan.meals[1].votes).toEqual([
      { userId: DANI.id, value: 'up' },
    ]);
  });

  it('signals only menu.changed for the week of the meal: a vote does not change the shopping list', async () => {
    const plan = await createPlan(WEEK);
    await withNote(plan.meals[0]);
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    await vote(plan.meals[0].id, 'up');
    await vote(plan.meals[0].id, null);
    unsubscribe();

    expect(signals).toEqual([
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'menu.changed', weekStart: WEEK },
    ]);
  });

  it('a new recipe or the note of a day without a recipe drops the other’s vote and makes the one who changed it up', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    const tuesday = (
      await patchMeal(plan.meals[1].id, { recipeId: null, note: 'навън' })
    ).json().meal;
    for (const meal of [monday, tuesday]) {
      await vote(meal.id, 'down');
      await vote(meal.id, 'up', POLI.id);
    }

    const recipe = await patchMeal(
      monday.id,
      { recipeId: recipeId(9) },
      POLI.id,
    );
    const note = await patchMeal(tuesday.id, { note: 'двойна порция' });

    expect(recipe.json().meal.votes).toEqual([
      { userId: POLI.id, value: 'up' },
    ]);
    expect(note.json().meal.votes).toEqual([{ userId: DANI.id, value: 'up' }]);
  });

  it('a note of a day that keeps its recipe leaves the votes as they are', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await vote(monday.id, 'down');
    await vote(monday.id, 'up', POLI.id);

    const response = await patchMeal(monday.id, { note: 'двойна порция' });

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: monday.recipeId,
      note: 'двойна порция',
      votes: [
        { userId: DANI.id, value: 'down' },
        { userId: POLI.id, value: 'up' },
      ],
    });
  });

  it('the cook, the servings and an unchanged recipe leave the votes as they are', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await vote(monday.id, 'down');
    await vote(monday.id, 'down', POLI.id);

    const response = await patchMeal(
      monday.id,
      {
        recipeId: monday.recipeId,
        note: monday.note,
        cookUserId: POLI.id,
        servings: { [DANI.id]: 2, [POLI.id]: 1 },
      },
      POLI.id,
    );

    expect(response.json().meal.votes).toEqual([
      { userId: DANI.id, value: 'down' },
      { userId: POLI.id, value: 'down' },
    ]);
  });

  it('a past meal keeps its recipe and note (409 past_meal), but its cook and servings can still change', async () => {
    const plan = await createPlan(THIS_WEEK);
    const [monday] = plan.meals;

    const recipe = await patchMeal(monday.id, { recipeId: recipeId(5) });
    const note = await patchMeal(monday.id, { note: 'навън' });
    const cook = await patchMeal(monday.id, {
      cookUserId: POLI.id,
      servings: { [DANI.id]: 0, [POLI.id]: 1 },
    });

    expect(recipe.statusCode).toBe(409);
    expect(recipe.json()).toMatchObject({ code: 'past_meal' });
    expect(note.statusCode).toBe(409);
    expect(cook.statusCode).toBe(200);
    expect(cook.json().meal).toMatchObject({
      recipeId: null,
      note: null,
      cookUserId: POLI.id,
      votes: [],
    });
  });

  it('answers 409 empty_meal for a vote on a day without a recipe and a note, and stores no vote', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;

    const put = await vote(monday.id, 'up');
    const back = await vote(monday.id, null);

    expect(put.statusCode).toBe(409);
    expect(put.json()).toMatchObject({ error: 'conflict', code: 'empty_meal' });
    expect(back.statusCode).toBe(200);
    expect(await testDb().select().from(mealVote)).toEqual([]);
  });

  it('a meal made empty drops all its votes, the remover’s too', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await vote(monday.id, 'up');
    await vote(monday.id, 'up', POLI.id);

    const removed = await patchMeal(monday.id, { recipeId: null }, POLI.id);

    expect(removed.statusCode).toBe(200);
    expect(removed.json().meal).toMatchObject({
      recipeId: null,
      note: null,
      votes: [],
    });
    expect((await getPlan(WEEK)).json().plan.meals[0].votes).toEqual([]);
  });

  it('go with the plan when it is deleted', async () => {
    const plan = await createPlan(WEEK);
    await withNote(plan.meals[0]);
    await withNote(plan.meals[1]);
    await vote(plan.meals[0].id, 'up');
    await vote(plan.meals[1].id, 'down', POLI.id);
    expect(await testDb().select().from(mealVote)).toHaveLength(2);

    const response = await inject('DELETE', `/api/menu/plans/${plan.id}`);

    expect(response.statusCode).toBe(204);
    expect(await testDb().select().from(mealVote)).toEqual([]);
  });
});

/** `POST` a comment of `as` to a meal's thread. */
function comment(mealId: string, body: string, as = DANI.id) {
  return app.inject({
    method: 'POST',
    url: `/api/menu/meals/${mealId}/comments`,
    headers: { 'x-acting-user': as },
    payload: { body },
  });
}

function thread(mealId: string) {
  return inject('GET', `/api/menu/meals/${mealId}/comments`);
}

function deleteComment(id: string, as = DANI.id) {
  return app.inject({
    method: 'DELETE',
    url: `/api/menu/comments/${id}`,
    headers: { 'x-acting-user': as },
  });
}

describe('thread of a meal', () => {
  it('writes comments of the acting user and reads them in the order they were written', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;

    const first = await comment(monday.id, '  пак пиле?  ', POLI.id);
    clock = new Date(NOW.getTime() + 60_000);
    await comment(monday.id, 'последно беше миналия месец');

    expect(first.statusCode).toBe(201);
    expect(first.json().comment).toMatchObject({
      mealId: monday.id,
      kind: 'comment',
      authorUserId: POLI.id,
      body: 'пак пиле?',
      createdAt: NOW.toISOString(),
    });
    const response = await thread(monday.id);
    expect(response.statusCode).toBe(200);
    expect(
      response
        .json()
        .comments.map((line: { authorUserId: string; body: string }) => [
          line.authorUserId,
          line.body,
        ]),
    ).toEqual([
      [POLI.id, 'пак пиле?'],
      [DANI.id, 'последно беше миналия месец'],
    ]);
  });

  it('shows the newest line and the number of lines on the meal in the plan', async () => {
    const plan = await createPlan(WEEK);
    const [monday, tuesday] = plan.meals;
    await comment(monday.id, 'пак пиле?', POLI.id);
    clock = new Date(NOW.getTime() + 60_000);
    await comment(monday.id, 'добре, сменям');

    const meals = (await getPlan(WEEK)).json().plan.meals;

    expect(meals[0]).toMatchObject({
      commentCount: 2,
      lastComment: { authorUserId: DANI.id, body: 'добре, сменям' },
    });
    expect(meals[1]).toMatchObject({ id: tuesday.id, commentCount: 0 });
    expect(meals[1].lastComment).toBeUndefined();
  });

  it('a new recipe or note adds a system line by the one who changed it, after the comments', async () => {
    const plan = await proposedPlan();
    const [monday, tuesday] = plan.meals;
    await comment(monday.id, 'пак пиле?', DANI.id);

    await patchMeal(monday.id, { recipeId: recipeId(5) }, POLI.id);
    await patchMeal(tuesday.id, { recipeId: null, note: 'ядем навън' });
    await patchMeal(tuesday.id, { cookUserId: POLI.id });

    const lines = (await thread(monday.id)).json().comments;
    expect(lines).toEqual([
      expect.objectContaining({ kind: 'comment', body: 'пак пиле?' }),
      expect.objectContaining({
        kind: 'system',
        authorUserId: POLI.id,
        body: `смени „${monday.recipe.title}“ → „Мусака“`,
      }),
    ]);
    expect((await thread(tuesday.id)).json().comments).toEqual([
      expect.objectContaining({
        kind: 'system',
        authorUserId: DANI.id,
        body: `смени „${tuesday.recipe.title}“ → „ядем навън“`,
      }),
    ]);
  });

  it('a note of a day that keeps its recipe adds no line to the thread', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await comment(monday.id, 'пак пиле?', POLI.id);

    await patchMeal(monday.id, { note: 'двойна порция' });
    await patchMeal(monday.id, { recipeId: monday.recipeId, note: 'тройна' });

    expect((await thread(monday.id)).json().comments).toEqual([
      expect.objectContaining({ kind: 'comment', body: 'пак пиле?' }),
    ]);
  });

  it('deletes the acting user’s own comment', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    const mine = (await comment(monday.id, 'пак пиле?')).json().comment;
    await comment(monday.id, 'да', POLI.id);

    const response = await deleteComment(mine.id);

    expect(response.statusCode).toBe(204);
    expect(
      (await thread(monday.id))
        .json()
        .comments.map((line: { body: string }) => line.body),
    ).toEqual(['да']);
  });

  it('answers 403 for someone else’s comment and 409 for a system line, and deletes neither', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    const poli = (await comment(monday.id, 'пак пиле?', POLI.id)).json()
      .comment;
    await patchMeal(monday.id, { note: 'навън' }, POLI.id);
    const system = (await thread(monday.id)).json().comments[1];

    const foreign = await deleteComment(poli.id);
    const line = await deleteComment(system.id, POLI.id);
    const unknown = await deleteComment('99999999-9999-4999-8999-999999999999');

    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toMatchObject({ error: 'forbidden' });
    expect(line.statusCode).toBe(409);
    expect(line.json()).toMatchObject({ error: 'conflict' });
    expect(unknown.statusCode).toBe(404);
    expect((await thread(monday.id)).json().comments).toHaveLength(2);
  });

  it('answers 409 past_meal for a comment on a day before today, but reads its thread', async () => {
    // Monday 26 October, 10:00 in Sofia.
    clock = new Date('2026-10-26T08:00:00Z');
    const plan = await createPlan(THIS_WEEK);
    const [monday] = plan.meals;
    await comment(monday.id, 'пак пиле?');
    clock = NOW;

    const response = await comment(monday.id, 'вече е късно');

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      error: 'conflict',
      code: 'past_meal',
    });
    const read = await thread(monday.id);
    expect(read.statusCode).toBe(200);
    expect(read.json().comments).toHaveLength(1);
  });

  it('answers 400 for a blank comment and 404 for an unknown meal', async () => {
    const plan = await createPlan(WEEK);
    const unknown = '99999999-9999-4999-8999-999999999999';

    expect((await comment(plan.meals[0].id, '   ')).statusCode).toBe(400);
    expect((await comment(unknown, 'пак пиле?')).statusCode).toBe(404);
    expect((await thread(unknown)).statusCode).toBe(404);
  });

  it('signals only menu.changed when a comment is written or deleted: the thread does not change the shopping list', async () => {
    const plan = await createPlan(WEEK);
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    const written = (await comment(plan.meals[0].id, 'пак пиле?')).json()
      .comment;
    await deleteComment(written.id);
    unsubscribe();

    expect(signals).toEqual([
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'menu.changed', weekStart: WEEK },
    ]);
  });

  it('answers 409 past_meal for deleting an own comment on a day before today, and keeps it', async () => {
    // Monday 26 October, 10:00 in Sofia.
    clock = new Date('2026-10-26T08:00:00Z');
    const plan = await createPlan(THIS_WEEK);
    const [monday] = plan.meals;
    const mine = (await comment(monday.id, 'пак пиле?')).json().comment;
    clock = NOW;

    const response = await deleteComment(mine.id);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      error: 'conflict',
      code: 'past_meal',
    });
    expect((await thread(monday.id)).json().comments).toHaveLength(1);
  });

  it('goes with the plan when it is deleted', async () => {
    const plan = await createPlan(WEEK);
    await comment(plan.meals[0].id, 'пак пиле?');
    await patchMeal(plan.meals[1].id, { note: 'навън' });

    const response = await inject('DELETE', `/api/menu/plans/${plan.id}`);

    expect(response.statusCode).toBe(204);
    expect(await testDb().select().from(mealComment)).toEqual([]);
  });
});

/** `POST` a swap of the days of a meal and `withMealId`, as `as`. */
function swap(id: string, withMealId: string, as = DANI.id) {
  return app.inject({
    method: 'POST',
    url: `/api/menu/meals/${id}/swap`,
    headers: { 'x-acting-user': as },
    payload: { withMealId },
  });
}

describe('POST /api/menu/meals/:id/swap', () => {
  it('swaps the days of two meals; each keeps its votes and its thread, and gets a moved line', async () => {
    const plan = await proposedPlan();
    const [monday, tuesday] = plan.meals;
    await vote(monday.id, 'down', POLI.id);
    await vote(tuesday.id, 'up');
    await comment(monday.id, 'пак пиле?', POLI.id);

    const response = await swap(monday.id, tuesday.id, POLI.id);

    expect(response.statusCode).toBe(200);
    const meals = response.json().plan.meals;
    expect(
      meals.map((meal: { id: string; date: string }) => [meal.id, meal.date]),
    ).toEqual([
      [tuesday.id, monday.date],
      [monday.id, tuesday.date],
      ...plan.meals
        .slice(2)
        .map((meal: { id: string; date: string }) => [meal.id, meal.date]),
    ]);
    expect(meals[1]).toMatchObject({
      recipeId: monday.recipeId,
      votes: [{ userId: POLI.id, value: 'down' }],
    });
    expect(meals[0]).toMatchObject({
      recipeId: tuesday.recipeId,
      votes: [{ userId: DANI.id, value: 'up' }],
    });
    expect((await getPlan(WEEK)).json().plan).toEqual(response.json().plan);
    expect((await thread(monday.id)).json().comments).toEqual([
      expect.objectContaining({ kind: 'comment', body: 'пак пиле?' }),
      expect.objectContaining({
        kind: 'system',
        authorUserId: POLI.id,
        body: 'размени понеделник и вторник',
      }),
    ]);
    expect((await thread(tuesday.id)).json().comments).toEqual([
      expect.objectContaining({
        kind: 'system',
        authorUserId: POLI.id,
        body: 'размени понеделник и вторник',
      }),
    ]);
  });

  it('answers 400 for meals of different plans or slots, or the meal itself, and moves nothing', async () => {
    const plan = await createPlan(WEEK);
    const next = await createPlan('2026-11-09');
    const [monday, tuesday] = plan.meals;
    const [lunch] = await testDb()
      .insert(meal)
      .values({
        planId: plan.id,
        date: tuesday.date,
        slot: 'lunch',
        servings: monday.servings,
      })
      .returning();

    const otherPlan = await swap(monday.id, next.meals[0].id);
    const otherSlot = await swap(monday.id, lunch?.id ?? '');
    const itself = await swap(monday.id, monday.id);

    for (const response of [otherPlan, otherSlot, itself]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'invalid_action' });
    }
    expect((await getPlan(WEEK)).json().plan.meals[0]).toMatchObject({
      id: monday.id,
      date: monday.date,
      commentCount: 0,
    });
  });

  it('answers 409 past_meal when either meal is before today (Sofia)', async () => {
    const plan = await createPlan(THIS_WEEK);
    const [, tuesday, wednesday, thursday] = plan.meals;

    const from = await swap(tuesday.id, thursday.id);
    const to = await swap(thursday.id, tuesday.id);
    const today = await swap(wednesday.id, thursday.id);

    for (const response of [from, to]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'past_meal' });
    }
    expect(today.statusCode).toBe(200);
    expect(
      today.json().plan.meals.map((meal: { id: string }) => meal.id),
    ).toEqual([
      plan.meals[0].id,
      tuesday.id,
      thursday.id,
      wednesday.id,
      ...plan.meals.slice(4).map((meal: { id: string }) => meal.id),
    ]);
  });

  it('answers 404 for an unknown meal and 400 without withMealId', async () => {
    const plan = await createPlan(WEEK);
    const unknown = '99999999-9999-4999-8999-999999999999';

    expect((await swap(plan.meals[0].id, unknown)).statusCode).toBe(404);
    expect((await swap(unknown, plan.meals[0].id)).statusCode).toBe(404);
    expect(
      (await inject('POST', `/api/menu/meals/${plan.meals[0].id}/swap`, {}))
        .statusCode,
    ).toBe(400);
  });

  it('signals menu.changed and shopping.changed for the week once', async () => {
    const plan = await createPlan(WEEK);
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    await swap(plan.meals[0].id, plan.meals[6].id);
    unsubscribe();

    expect(signals).toEqual([
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'shopping.changed', weekStart: WEEK },
    ]);
  });
});

/** `POST` „Върни“ for a meal whose recipe `as` has just removed; a `payload` is what a client may try to slip in. */
function restore(id: string, as = DANI.id, payload?: object) {
  return app.inject({
    method: 'POST',
    url: `/api/menu/meals/${id}/restore`,
    headers: { 'x-acting-user': as },
    ...(payload ? { payload } : {}),
  });
}

function lines(mealId: string) {
  return testDb()
    .select({ body: mealComment.body })
    .from(mealComment)
    .where(eq(mealComment.mealId, mealId))
    .orderBy(mealComment.seq)
    .then((rows) => rows.map((row) => row.body));
}

describe('POST /api/menu/meals/:id/restore', () => {
  it('„Върни“ after „Махни ястието от деня“ brings back the recipe, its why and the votes, without new lines in the thread', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await vote(monday.id, 'up');
    await vote(monday.id, 'up', POLI.id);
    const before = (await getPlan(WEEK)).json().plan.meals[0];
    const threadBefore = await lines(monday.id);
    await patchMeal(monday.id, { recipeId: null }, POLI.id);

    const response = await restore(monday.id, POLI.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: before.recipeId,
      why: before.why,
      votes: [
        { userId: DANI.id, value: 'up' },
        { userId: POLI.id, value: 'up' },
      ],
      commentCount: threadBefore.length,
    });
    expect(await lines(monday.id)).toEqual(threadBefore);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(before);
  });

  it('„Върни“ after a change of the recipe brings back the recipe, its why and the other one’s vote, and takes the line of the change out', async () => {
    const plan = await proposedPlan();
    const [monday] = plan.meals;
    await vote(monday.id, 'down');
    await vote(monday.id, 'up', POLI.id);
    const before = (await getPlan(WEEK)).json().plan.meals[0];
    const threadBefore = await lines(monday.id);
    const other = before.recipeId === recipeId(1) ? recipeId(2) : recipeId(1);
    expect((await patchMeal(monday.id, { recipeId: other })).statusCode).toBe(
      200,
    );

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: before.recipeId,
      why: before.why,
      votes: [
        { userId: DANI.id, value: 'down' },
        { userId: POLI.id, value: 'up' },
      ],
    });
    expect(await lines(monday.id)).toEqual(threadBefore);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(before);
  });

  it('„Върни“ after a candidate of „Предложи друго“ brings back the earlier why, not the candidate’s', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(
      monday.id,
      { recipeId: recipeId(2), why: 'По-леко.' },
      POLI.id,
    );

    const response = await restore(monday.id, POLI.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: recipeId(1),
      why: null,
      votes: [{ userId: DANI.id, value: 'up' }],
    });
    expect(await lines(monday.id)).toEqual([expect.stringMatching(/^избра /)]);
  });

  it('„Върни“ after a recipe picked for an empty day leaves the day empty, without votes and without the line', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    const before = (await getPlan(WEEK)).json().plan.meals[0];
    await patchMeal(monday.id, { recipeId: recipeId(1), why: 'Защото.' });

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: null,
      why: null,
      votes: [],
      commentCount: 0,
    });
    expect(await lines(monday.id)).toEqual([]);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toEqual(before);
  });

  it('answers 409 when the other one changed the meal since, and to the other one, and leaves the meal as it is', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: recipeId(2) });
    await patchMeal(monday.id, { recipeId: recipeId(3) }, POLI.id);
    const before = (await getPlan(WEEK)).json().plan.meals[0];

    const changedSince = await restore(monday.id);
    await patchMeal(monday.id, { recipeId: recipeId(4) });
    const byTheOther = await restore(monday.id, POLI.id);

    for (const response of [changedSince, byTheOther]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: 'conflict',
        message: 'Последната смяна на ястието е на друг',
      });
    }
    expect(before).toMatchObject({ recipeId: recipeId(3) });
    expect((await getPlan(WEEK)).json().plan.meals[0]).toMatchObject({
      recipeId: recipeId(4),
      votes: [{ userId: DANI.id, value: 'up' }],
    });
  });

  it('answers „Върни“ of a removal with whose change it is once the other one picked a recipe for the day', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: null });
    await patchMeal(monday.id, { recipeId: recipeId(2) }, POLI.id);

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      message: 'Последната смяна на ястието е на друг',
    });
  });

  it('answers 409 to „Върни“ after a note, a swap, the cook or the servings: they keep no change for it', async () => {
    const plan = await createPlan(WEEK);
    const [monday, tuesday, wednesday] = plan.meals;
    await patchMeal(monday.id, { note: 'пица' });
    await patchMeal(tuesday.id, { cookUserId: POLI.id });
    await patchMeal(tuesday.id, { servings: { [DANI.id]: 2, [POLI.id]: 1 } });
    await inject('POST', `/api/menu/meals/${wednesday.id}/swap`, {
      withMealId: monday.id,
    });

    for (const id of [monday.id, tuesday.id, wednesday.id]) {
      const response = await restore(id);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        message: 'Няма смяна на ястието за връщане',
      });
    }
  });

  it('keeps the change of the recipe through a later note, and brings the recipe back beside the note', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: recipeId(2) });
    await patchMeal(monday.id, { note: 'двойна' });

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: recipeId(1),
      note: 'двойна',
    });
  });

  it('answers 409 past_meal once the day of the change has passed', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    // Tuesday 3 November, 10:00 in Sofia.
    clock = new Date('2026-11-03T08:00:00Z');

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'past_meal' });
  });

  it('answers 400 when the recipe before the change is no dinner recipe any more', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: recipeId(2) });
    expect(
      (await inject('POST', `/api/recipes/${recipeId(1)}/archive`)).statusCode,
    ).toBe(200);

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(400);
    expect((await getPlan(WEEK)).json().plan.meals[0].recipeId).toBe(
      recipeId(2),
    );
  });

  it('answers 400 when the recipe before the change is no dish any more, whatever its tags', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: recipeId(2) });
    await testDb()
      .update(recipe)
      .set({ kind: 'sauce' })
      .where(eq(recipe.id, recipeId(1)));

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(400);
    expect((await getPlan(WEEK)).json().plan.meals[0].recipeId).toBe(
      recipeId(2),
    );
  });

  it('brings back the votes the removal took, whatever the client sends', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: null }, POLI.id);

    const response = await restore(monday.id, POLI.id, {
      recipeId: recipeId(2),
      why: 'подхвърлено',
      votes: [
        { userId: DANI.id, value: 'down' },
        { userId: POLI.id, value: 'up' },
      ],
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: recipeId(1),
      why: null,
      votes: [{ userId: DANI.id, value: 'up' }],
    });
  });

  it('keeps the note of the day and the lines written after the removal', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1), note: 'двойна' });
    await vote(monday.id, 'down', POLI.id);
    await patchMeal(monday.id, { recipeId: null });
    await comment(monday.id, 'защо?', POLI.id);

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(200);
    expect(response.json().meal).toMatchObject({
      recipeId: recipeId(1),
      note: 'двойна',
      why: null,
      votes: [
        { userId: DANI.id, value: 'up' },
        { userId: POLI.id, value: 'down' },
      ],
    });
    expect(await lines(monday.id)).toEqual([
      expect.stringMatching(/^избра /),
      'защо?',
    ]);
  });

  it('takes the removal line out even when the recipe was renamed or the note changed since', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1), note: 'двойна' });
    await patchMeal(monday.id, { recipeId: null });
    await testDb()
      .update(recipe)
      .set({ title: 'Преименувана' })
      .where(eq(recipe.id, recipeId(1)));
    await patchMeal(monday.id, { note: 'тройна' });

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(200);
    expect(await lines(monday.id)).toEqual([
      expect.stringMatching(/^избра /),
      'смени „двойна“ → „тройна“',
    ]);
  });

  it('answers 409 when the day has a recipe again, and leaves it as it is', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: null });
    await patchMeal(monday.id, { recipeId: recipeId(2) }, POLI.id);

    const response = await restore(monday.id);

    expect(response.statusCode).toBe(409);
    expect((await getPlan(WEEK)).json().plan.meals[0]).toMatchObject({
      recipeId: recipeId(2),
      votes: [{ userId: POLI.id, value: 'up' }],
    });
  });

  it('answers 409 when the user removed nothing from the day: „Върни“ is only for the one who removed', async () => {
    const plan = await createPlan(WEEK);
    const [monday, tuesday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: null });

    expect((await restore(monday.id, POLI.id)).statusCode).toBe(409);
    expect((await restore(tuesday.id)).statusCode).toBe(409);
    expect((await getPlan(WEEK)).json().plan.meals[0].recipeId).toBeNull();
  });

  it('answers 409 past_meal for a day before today and 404 for an unknown meal', async () => {
    const past = (await createPlan(THIS_WEEK)).meals[0];
    const unknown = '99999999-9999-4999-8999-999999999999';

    const pastResponse = await restore(past.id);
    expect(pastResponse.statusCode).toBe(409);
    expect(pastResponse.json()).toMatchObject({ code: 'past_meal' });
    expect((await restore(unknown)).statusCode).toBe(404);
  });

  it('signals menu.changed and shopping.changed for the week', async () => {
    const plan = await createPlan(WEEK);
    const [monday] = plan.meals;
    await patchMeal(monday.id, { recipeId: recipeId(1) });
    await patchMeal(monday.id, { recipeId: null });
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    await restore(monday.id);
    unsubscribe();

    expect(signals).toEqual([
      { type: 'menu.changed', weekStart: WEEK },
      { type: 'shopping.changed', weekStart: WEEK },
    ]);
  });
});

describe('DELETE /api/menu/plans/:id', () => {
  it('deletes a plan whose week has not begun', async () => {
    const plan = await createPlan(WEEK);
    // Sunday 1 November, 23:59 in Sofia.
    clock = new Date('2026-11-01T21:59:00Z');

    const response = await inject('DELETE', `/api/menu/plans/${plan.id}`);

    expect(response.statusCode).toBe(204);
    expect((await getPlan(WEEK)).statusCode).toBe(404);
  });

  it('answers 409 once the week has begun (Monday 00:00 in Sofia)', async () => {
    const plan = await createPlan(WEEK);
    // Monday 2 November, 00:00 in Sofia.
    clock = new Date('2026-11-01T22:00:00Z');

    const response = await inject('DELETE', `/api/menu/plans/${plan.id}`);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: 'conflict' });
    expect((await getPlan(WEEK)).statusCode).toBe(200);
  });

  it('answers 404 for an unknown plan', async () => {
    const response = await inject(
      'DELETE',
      '/api/menu/plans/99999999-9999-4999-8999-999999999999',
    );

    expect(response.statusCode).toBe(404);
  });
});

describe('POST /api/menu/proposals', () => {
  it('answers 202 with a pending proposal, then makes the plan from the agent’s answer', async () => {
    const proposal = await propose({ weekStart: WEEK, hint: 'повече риба' });
    expect(proposal).toMatchObject({
      weekStart: WEEK,
      hint: 'повече риба',
      status: 'pending',
      requestedBy: DANI.id,
    });

    const done = await finished(proposal.id);

    expect(done).toMatchObject({ status: 'done', planId: expect.any(String) });
    expect(done.finishedAt).toEqual(expect.any(String));
    const { plan } = (await getPlan(WEEK)).json();
    expect(plan).toMatchObject({
      id: done.planId,
      summary: proposeFixture.summary,
      createdBy: DANI.id,
    });
    expect(
      plan.meals.map((m: { date: string; recipeId: string; why: string }) => ({
        date: m.date,
        slot: 'dinner',
        recipeId: m.recipeId,
        why: m.why,
      })),
    ).toEqual(proposeFixture.days);
    for (const meal of plan.meals) {
      expect(meal).toMatchObject({
        cookUserId: null,
        note: null,
        servings: { [DANI.id]: 1, [POLI.id]: 1 },
        recipe: expect.objectContaining({
          title: expect.any(String),
          archivedAt: null,
        }),
      });
    }
  });

  it('signals the proposal of the week when it is asked for, and the plan with it once it is made', async () => {
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    const proposal = await propose({ weekStart: WEEK });
    expect(signals).toEqual([
      { type: 'menu.proposal.changed', weekStart: WEEK },
    ]);
    await finished(proposal.id);

    await vi.waitFor(() =>
      expect(signals).toEqual([
        { type: 'menu.proposal.changed', weekStart: WEEK },
        { type: 'menu.proposal.changed', weekStart: WEEK },
        { type: 'menu.changed', weekStart: WEEK },
        { type: 'shopping.changed', weekStart: WEEK },
        // „Ново меню“ in the other's inbox.
        { type: 'inbox.changed', userId: POLI.id },
      ]),
    );
    unsubscribe();
  });

  it('signals only the proposal of the week when it fails: there is no plan', async () => {
    answerInTurn('not json', 'not json');
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    const proposal = await propose({ weekStart: WEEK });
    expect(await finished(proposal.id)).toMatchObject({ status: 'failed' });

    await vi.waitFor(() =>
      expect(signals).toEqual([
        { type: 'menu.proposal.changed', weekStart: WEEK },
        { type: 'menu.proposal.changed', weekStart: WEEK },
      ]),
    );
    unsubscribe();
  });

  it('signals nothing when the proposal is refused', async () => {
    await createPlan(WEEK);
    const signals: ServerEvent[] = [];
    const unsubscribe = app.events.subscribe((event) => signals.push(event));

    const response = await inject('POST', '/api/menu/proposals', {
      weekStart: WEEK,
    });
    unsubscribe();

    expect(response.statusCode).toBe(409);
    expect(signals).toEqual([]);
  });

  it('sends the agent the dinner registry with ratings and last served dates, and the use-up products', async () => {
    const bodies = answerInTurn(JSON.stringify(fixture()));
    // A sauce, lunch only and archived: not to choose from.
    await seedDinnerTaggedSauce();
    await testDb()
      .insert(recipe)
      .values([
        {
          title: 'Таратор',
          servings: 2,
          steps: [{ text: 'Смеси.' }],
          tags: ['lunch'],
        },
        {
          title: 'Стара вечеря',
          servings: 2,
          steps: [{ text: 'Сготви.' }],
          tags: ['dinner'],
          archivedAt: new Date(),
        },
      ]);
    // The past weeks were planned before they began: their recipes cannot change once the days are past.
    clock = new Date('2026-10-01T08:00:00Z');
    const threeWeeksBack = await createPlan('2026-10-12');
    await patchMeal(threeWeeksBack.meals[0].id, { recipeId: recipeId(1) });
    const twoWeeksBack = await createPlan('2026-10-19');
    await patchMeal(twoWeeksBack.meals[2].id, { recipeId: recipeId(7) });
    const lastWeek = await createPlan('2026-10-26');
    await patchMeal(lastWeek.meals[0].id, { recipeId: recipeId(4) });
    await patchMeal(lastWeek.meals[1].id, { note: 'ядем навън' });
    // The current week counts as served, also its days still to come: Saturday 31 October is recipe 1's latest.
    await patchMeal(lastWeek.meals[5].id, { recipeId: recipeId(1) });
    // A meal after the proposed week is not a serving before it.
    const later = await createPlan('2026-11-09');
    await patchMeal(later.meals[0].id, { recipeId: recipeId(2) });
    await patchMeal(later.meals[1].id, { recipeId: recipeId(1) });
    clock = NOW;
    // Staples stay out of the input; use-up products go in, the oldest first.
    await stockPantry(app, [
      { name: 'ориз', kind: 'staple' },
      ...proposeInput.useUp.map((item) => ({
        ...item,
        kind: 'use_up' as const,
      })),
    ]);

    const proposal = await propose({
      weekStart: WEEK,
      hint: proposeInput.hint,
    });
    await finished(proposal.id);

    expect(bodies).toHaveLength(1);
    const [body] = bodies;
    expect(body?.model).toBe('openclaw/family-menu');
    expect(body?.response_format.json_schema.name).toBe('menu_propose');
    const input = JSON.parse(body?.messages[0]?.content ?? '');
    const byId = (a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id);
    expect({ ...input, recipes: input.recipes.sort(byId) }).toEqual({
      ...proposeInput,
      recipes: [...proposeInput.recipes].sort(byId),
    });
  });

  it('fails as invalid_output when the retry is invalid too, and makes no plan', async () => {
    const sixDays = fixture();
    sixDays.days.pop();
    const outside = fixture();
    outside.days[6] = day('2026-11-09', recipeId(9));
    const bodies = answerInTurn(
      JSON.stringify(sixDays),
      JSON.stringify(outside),
    );

    const proposal = await propose({ weekStart: WEEK });

    expect(await finished(proposal.id)).toMatchObject({
      status: 'failed',
      error: 'invalid_output',
    });
    expect(bodies).toHaveLength(2);
    expect((await getPlan(WEEK)).statusCode).toBe(404);
    // The week is free again: a new proposal or an empty plan can be made.
    await createPlan(WEEK);
  });

  it('answers 409 not_enough_recipes with fewer than 7 dinner dishes that are not archived', async () => {
    await seedDinnerTaggedSauce();
    for (const n of [1, 2, 3, 4]) {
      await inject('POST', `/api/recipes/${recipeId(n)}/archive`);
    }

    const response = await inject('POST', '/api/menu/proposals', {
      weekStart: WEEK,
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      error: 'conflict',
      code: 'not_enough_recipes',
      have: 6,
      need: 7,
    });
  });

  it('answers 409 when the week has a plan or a pending proposal', async () => {
    await createPlan('2026-11-09');
    let release = () => {};
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(completion('{}'));
      }),
    );
    const pending = await propose({ weekStart: WEEK });

    const withPlan = await inject('POST', '/api/menu/proposals', {
      weekStart: '2026-11-09',
    });
    const twice = await inject('POST', '/api/menu/proposals', {
      weekStart: WEEK,
    });

    expect(withPlan.statusCode).toBe(409);
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ error: 'conflict' });
    release();
    await finished(pending.id);
  });
});

describe('menu proposal of the cron (Wednesday 09:00)', () => {
  let cron: FastifyInstance | undefined;

  afterEach(async () => {
    await cron?.close();
    cron = undefined;
  });

  /** An app whose scheduler runs its jobs at once, as after a start or a deploy. */
  async function startCron() {
    cron = buildTestApp({
      now: () => clock,
      scheduler: { firstRunDelayMs: 0 },
    });
    await cron.ready();
    return cron;
  }

  /** The app's cron job; a test app without one fails here instead of passing silently. */
  function scheduleOf(instance: FastifyInstance) {
    const { menuSchedule } = instance;
    expect(menuSchedule).not.toBeNull();
    if (!menuSchedule) {
      throw new Error('the test app has no menu schedule');
    }
    return menuSchedule;
  }

  /** The latest proposal of the week, once there is one. */
  async function latestProposal(weekStart: string) {
    let proposal: { id: string } | undefined;
    await vi.waitFor(async () => {
      const response = await inject(
        'GET',
        `/api/menu/proposals?weekStart=${weekStart}`,
      );
      expect(response.statusCode).toBe(200);
      proposal = response.json().proposal;
    });
    return proposal as { id: string };
  }

  it('proposes the next week by itself, without a user, and signals the plan', async () => {
    const signals: ServerEvent[] = [];
    const started = await startCron();
    const unsubscribe = started.events.subscribe((event) =>
      signals.push(event),
    );

    const proposal = await latestProposal(WEEK);

    expect(proposal).toMatchObject({
      weekStart: WEEK,
      trigger: 'schedule',
      requestedBy: null,
    });
    expect(await finished(proposal.id)).toMatchObject({ status: 'done' });
    const { plan } = (await getPlan(WEEK)).json();
    expect(plan).toMatchObject({
      summary: proposeFixture.summary,
      createdBy: null,
    });
    await vi.waitFor(() =>
      expect(signals).toContainEqual({ type: 'menu.changed', weekStart: WEEK }),
    );
    unsubscribe();
  });

  it('does not try again after a failure, while a user still can', async () => {
    answerInTurn('not json');
    const app2 = await startCron();
    const failed = await latestProposal(WEEK);
    expect(await finished(failed.id)).toMatchObject({
      status: 'failed',
      trigger: 'schedule',
    });

    // The next cycle, or a restart, leaves the week to the users.
    await scheduleOf(app2).run();
    await app2.close();
    const restarted = await startCron();
    await scheduleOf(restarted).run();

    expect(await latestProposal(WEEK)).toMatchObject({ id: failed.id });
    answerInTurn(JSON.stringify(proposeFixture));
    const manual = await propose({ weekStart: WEEK });
    expect(manual).toMatchObject({ trigger: 'user', requestedBy: DANI.id });
    expect(await finished(manual.id)).toMatchObject({ status: 'done' });
  });

  it('waits until Wednesday 09:00 in Sofia', async () => {
    clock = new Date('2026-10-28T06:59:00Z');
    const early = await startCron();
    await scheduleOf(early).run();

    const response = await inject(
      'GET',
      `/api/menu/proposals?weekStart=${WEEK}`,
    );
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'no_proposal' });
  });

  it('still needs a user for a proposal by hand', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/menu/proposals',
      payload: { weekStart: WEEK },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'missing_acting_user' });
  });
});

describe('GET /api/menu/proposals/:id', () => {
  it('answers 404 for an unknown proposal', async () => {
    const response = await inject(
      'GET',
      '/api/menu/proposals/99999999-9999-4999-8999-999999999999',
    );

    expect(response.statusCode).toBe(404);
  });
});

describe('cooking.dinner in GET /api/dashboard', () => {
  /** Tuesday 3 November 2026, 21:30 in Sofia: today's dinner shows all day. */
  const TUESDAY_EVENING = new Date('2026-11-03T19:30:00Z');

  async function cooking() {
    clock = TUESDAY_EVENING;
    const response = await app.inject({ method: 'GET', url: '/api/dashboard' });
    expect(response.statusCode).toBe(200);
    return response.json().cooking;
  }

  it('is today’s recipe, its id and its cook', async () => {
    const plan = await createPlan(WEEK);
    await patchMeal(plan.meals[1].id, {
      recipeId: recipeId(2),
      cookUserId: POLI.id,
    });

    expect(await cooking()).toEqual({
      lunch: null,
      dinner: {
        mealId: plan.meals[1].id,
        title: 'Леща яхния',
        recipeId: recipeId(2),
        cookUserId: POLI.id,
        servings: { [DANI.id]: 1, [POLI.id]: 1 },
        extras: [],
      },
    });
  });

  it('carries the servings of today’s dinner (guests)', async () => {
    const plan = await createPlan(WEEK);
    await patchMeal(plan.meals[1].id, {
      recipeId: recipeId(2),
      servings: { [DANI.id]: 2, [POLI.id]: 2 },
    });

    expect((await cooking()).dinner.servings).toEqual({
      [DANI.id]: 2,
      [POLI.id]: 2,
    });
  });

  it('is the note of a meal without a recipe, with no cook', async () => {
    const plan = await createPlan(WEEK);
    await patchMeal(plan.meals[1].id, { note: 'ядем навън' });

    expect(await cooking()).toEqual({
      lunch: null,
      dinner: {
        mealId: plan.meals[1].id,
        title: 'ядем навън',
        recipeId: null,
        cookUserId: null,
        servings: { [DANI.id]: 1, [POLI.id]: 1 },
        extras: [],
      },
    });
  });

  it('is null without a plan for today or for an empty meal', async () => {
    expect(await cooking()).toEqual({ lunch: null, dinner: null });

    await createPlan(WEEK);

    expect(await cooking()).toEqual({ lunch: null, dinner: null });
  });
});
