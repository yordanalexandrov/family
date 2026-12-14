import {
  approvedSuggestionResponseSchema,
  ingredientsResponseSchema,
  type RecipeInputBody,
  type RecipeSuggestion,
  recipeSuggestionSchema,
  type SuggestionRequest,
  suggestionRequestSchema,
} from '@family/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { HttpResponse, http } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { recipe } from '../db/schema/food.js';
import type { CloudflareAccessOptions } from '../plugins/cloudflare-access.js';
import { changeAppliance, removeAppliance } from '../services/appliances.js';
import { buildTestApp } from '../test/app.js';
import { overlapping, rerunMigration, testDb } from '../test/db.js';
import {
  CHAT_COMPLETIONS_URL,
  completion,
  openclaw,
  suggestFixture,
  TEST_OPENCLAW,
} from '../test/openclaw.js';
import { storedStepPhoto } from '../test/photos.js';
import { DANI, POLI, RECEPTURKO } from '../test/users.js';

let app: FastifyInstance;

beforeAll(async () => {
  openclaw.listen({ onUnhandledFrame: 'error' });
  app = buildTestApp();
  await app.ready();
});

afterEach(() => openclaw.resetHandlers());

afterAll(async () => {
  await app.close();
  openclaw.close();
});

const headers = { 'x-acting-user': DANI.id };

function postRequest(payload: object, target = app) {
  return target.inject({
    method: 'POST',
    url: '/api/recipe-suggestions/requests',
    headers,
    payload,
  });
}

function getRequest(id: string, target = app) {
  return target.inject({
    method: 'GET',
    url: `/api/recipe-suggestions/requests/${id}`,
    headers,
  });
}

async function requested(payload: object, target = app) {
  const response = await postRequest(payload, target);
  expect(response.statusCode).toBe(202);
  return suggestionRequestSchema.parse(response.json().request);
}

/** Polls `GET …/requests/:id` until the background run has finished (or the timeout elapses). */
async function finished(
  request: SuggestionRequest,
  target = app,
  timeoutMs = 5_000,
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const response = await getRequest(request.id, target);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    if (body.request.status !== 'pending') {
      return body;
    }
    if (Date.now() > deadline) {
      throw new Error(`request ${request.id} still pending`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('POST /api/recipe-suggestions/requests', () => {
  it('answers 202 with a pending request, then the run stores the suggestions and the request is done', async () => {
    const request = await requested({
      slots: ['lunch', 'dinner'],
      times: ['15-30', '45-60'],
      tags: ['kid_friendly'],
      hint: 'нещо с пиле',
    });
    expect(request).toMatchObject({
      slots: ['lunch', 'dinner'],
      times: ['15-30', '45-60'],
      tags: ['kid_friendly'],
      hint: 'нещо с пиле',
      status: 'pending',
      requestedBy: DANI.id,
    });

    const body = await finished(request);

    expect(body.request).toMatchObject({ id: request.id, status: 'done' });
    expect(body.request.finishedAt).toEqual(expect.any(String));
    const fixture = suggestFixture();
    expect(body.suggestions).toHaveLength(fixture.suggestions.length);
    expect(body.suggestions.length).toBeGreaterThanOrEqual(3);
    expect(body.suggestions[0]).toMatchObject({
      requestId: request.id,
      status: 'proposed',
      payload: {
        title: fixture.suggestions[0]?.title,
        sourceUrl: fixture.suggestions[0]?.sourceUrl,
        // The contract's steps of text are stored as step objects, in order and without photos.
        steps: fixture.suggestions[0]?.steps.map((text) => ({ text })),
      },
    });
    expect(
      body.suggestions.map(
        (s: { payload: { title: string } }) => s.payload.title,
      ),
    ).toEqual(fixture.suggestions.map((s) => s.title));
  });
});

/** Answers the chat completions in turn with `contents`; returns the request bodies it got. */
function answerInTurn(...contents: string[]) {
  const bodies: Record<string, unknown>[] = [];
  openclaw.use(
    http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      const content = contents[bodies.length - 1] ?? contents.at(-1) ?? '';
      return HttpResponse.json(completion(content));
    }),
  );
  return { bodies };
}

const VALID = () => JSON.stringify(suggestFixture());
const NO_RESULTS = (reason: string) =>
  JSON.stringify({ suggestions: [], noResults: reason });
/** The recorded answer with each suggestion's `preparation` as the agent writes it under strict mode. */
function withPreparation(...preparations: unknown[][]) {
  const fixture = suggestFixture();
  return JSON.stringify({
    ...fixture,
    suggestions: fixture.suggestions.map((s, index) => ({
      ...s,
      preparation: preparations[index] ?? [],
    })),
  });
}

const BEANS_IN_THE_OVEN = [
  { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
  { kind: 'oven', degrees: 200, fan: 'conventional', rack: null },
  { kind: 'pan', text: 'намажи гювеча', minutesBefore: null },
];

const TOO_FEW = () =>
  JSON.stringify({
    suggestions: suggestFixture().suggestions.slice(0, 2),
    noResults: null,
  });

describe('the recipe.suggest run', () => {
  it('asks the recipe agent with the recipe.suggest contract: the request plus the registry context', async () => {
    const calls = answerInTurn(VALID());

    await finished(await requested({ slots: ['lunch'], hint: 'с леща' }));

    expect(calls.bodies).toHaveLength(1);
    const body = calls.bodies[0] as {
      model: string;
      messages: { role: string; content: string }[];
      response_format: { json_schema: { name: string } };
    };
    expect(body.model).toBe('openclaw/family-recipe');
    expect(body.response_format.json_schema.name).toBe('recipe_suggest');
    const input = JSON.parse(body.messages[0]?.content ?? '');
    expect(input).toMatchObject({
      slots: ['lunch'],
      hint: 'с леща',
      existingRecipeTitles: [],
    });
    expect(input.ingredientNames).toContain('сол');
  });

  it('tells the agent the name and the description of only the enabled household appliances, in their order', async () => {
    const appliances = (
      await app.inject({ method: 'GET', url: '/api/appliances', headers })
    ).json().appliances as { id: string; name: string }[];
    const sousVide = appliances.find((a) => a.name === 'sous vide');
    await app.inject({
      method: 'PUT',
      url: `/api/appliances/${sousVide?.id}`,
      headers,
      payload: { enabled: false },
    });
    await app.inject({
      method: 'POST',
      url: '/api/appliances',
      headers,
      payload: { name: 'хлебопекарна' },
    });
    const calls = answerInTurn(VALID());

    await finished(await requested({ slots: ['dinner'] }));

    const body = calls.bodies[0] as { messages: { content: string }[] };
    expect(JSON.parse(body.messages[0]?.content ?? '').appliances).toEqual([
      { name: 'air fryer', description: 'Cosori CAF-R121-KEU' },
      {
        name: 'мултикукър',
        description:
          'Ninja SmartLid OL750EU; готвене под налягане, на пара, бавно готвене, air fryer',
      },
      {
        name: 'вакуум машина',
        description:
          'само за сухи продукти, не за течности и маринати с течност',
      },
      {
        name: 'кухненски робот ×2',
        description:
          'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
      },
      { name: 'пасатор', description: null },
      { name: 'хлебопекарна', description: null },
    ]);
  });

  it('puts only recipes that are not archived into existingRecipeTitles', async () => {
    const recipe = (title: string) =>
      app.inject({
        method: 'POST',
        url: '/api/recipes',
        headers,
        payload: {
          title,
          servings: 2,
          steps: [{ text: 'Свари.' }],
          tags: [],
          ingredients: [],
        },
      });
    await recipe('Боб чорба');
    const archived = (await recipe('Стара мусака')).json().recipe;
    await app.inject({
      method: 'POST',
      url: `/api/recipes/${archived.id}/archive`,
      headers,
    });
    const calls = answerInTurn(VALID());

    await finished(await requested({ slots: ['lunch'] }));

    const body = calls.bodies[0] as { messages: { content: string }[] };
    expect(
      JSON.parse(body.messages[0]?.content ?? '').existingRecipeTitles,
    ).toEqual(['Боб чорба']);
  });

  it('takes nutritionPer100g: null, as strict structured outputs send it, as no nutrition', async () => {
    const output = suggestFixture();
    const [first] = output.suggestions;
    if (!first) {
      throw new Error('fixture without suggestions');
    }
    (first as Record<string, unknown>).nutritionPer100g = null;
    const calls = answerInTurn(JSON.stringify(output));

    const body = await finished(await requested({ slots: ['dinner'] }));

    expect(body.request.status).toBe('done');
    expect(calls.bodies).toHaveLength(1);
    expect(body.suggestions[0].payload).not.toHaveProperty('nutritionPer100g');
  });

  it('stores the preparation of each suggestion, rack and minutesBefore of null left out', async () => {
    answerInTurn(
      withPreparation(BEANS_IN_THE_OVEN, [
        { kind: 'oven', degrees: 220, fan: 'fan', rack: 'high' },
      ]),
    );

    const body = await finished(await requested({ slots: ['dinner'] }));

    expect(
      body.suggestions.map((s: RecipeSuggestion) => s.payload.preparation),
    ).toEqual([
      [
        { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
        { kind: 'oven', degrees: 200, fan: 'conventional' },
        { kind: 'pan', text: 'намажи гювеча' },
      ],
      [{ kind: 'oven', degrees: 220, fan: 'fan', rack: 'high' }],
      [],
    ]);
  });

  it('fails with invalid_output after two answers with two ovens, naming the preparation in the retry', async () => {
    const twoOvens = withPreparation([
      { kind: 'oven', degrees: 180, fan: 'fan', rack: null },
      { kind: 'oven', degrees: 220, fan: 'fan', rack: null },
    ]);
    const calls = answerInTurn(twoOvens);

    const body = await finished(await requested({ slots: ['dinner'] }));

    expect(calls.bodies).toHaveLength(2);
    expect(JSON.stringify(calls.bodies[1]?.messages)).toContain('preparation');
    expect(body.request).toMatchObject({
      status: 'failed',
      error: 'invalid_output',
    });
    expect(body.suggestions).toEqual([]);
  });

  it('fails with invalid_output after two invalid answers and stores no suggestions', async () => {
    const calls = answerInTurn('Ето три рецепти: …', TOO_FEW());

    const body = await finished(await requested({ slots: ['breakfast'] }));

    expect(calls.bodies).toHaveLength(2);
    expect(body.request).toMatchObject({
      status: 'failed',
      error: 'invalid_output',
    });
    expect(body.request.finishedAt).toEqual(expect.any(String));
    expect(body.suggestions).toEqual([]);
  });

  it('fails with no_results when the agent says it found no recipes, without a retry', async () => {
    const calls = answerInTurn(
      NO_RESULTS('Не намерих рецепти за закуска с риба.'),
      VALID(),
    );

    const body = await finished(await requested({ slots: ['breakfast'] }));

    expect(calls.bodies).toHaveLength(1);
    expect(body.request).toMatchObject({
      status: 'failed',
      error: 'no_results',
    });
    expect(body.request.finishedAt).toEqual(expect.any(String));
    expect(body.suggestions).toEqual([]);
  });
});

describe('a request from a menu meal (GLOSSARY: Разговор)', () => {
  /** A Monday far enough ahead that the meals are never past, whenever the tests run. */
  const WEEK = '2030-01-07';

  function inject(
    method: 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    as = DANI.id,
  ) {
    return app.inject({
      method,
      url,
      headers: { 'x-acting-user': as },
      payload,
    });
  }

  /** Wednesday's dinner of {@link WEEK}: the chicken of the registry, talked over by Поли and Дани. */
  async function talkedOverWednesday() {
    const [chicken] = await testDb()
      .insert(recipe)
      .values({
        title: 'Пиле с ориз на фурна',
        servings: 4,
        steps: [{ text: 'Сготви.' }],
        tags: ['dinner'],
      })
      .returning({ id: recipe.id });
    const created = await inject('POST', '/api/menu/plans', {
      weekStart: WEEK,
    });
    expect(created.statusCode).toBe(201);
    const { plan } = created.json();
    const wednesday = plan.meals[2];
    expect(
      (
        await inject('PATCH', `/api/menu/meals/${wednesday.id}`, {
          recipeId: chicken?.id,
        })
      ).statusCode,
    ).toBe(200);
    for (const [body, as] of [
      ['Пак пиле? Тази вечер по-добре нещо без месо.', POLI.id],
      ['Добре, но да не е леща.', DANI.id],
    ] as const) {
      const comment = await inject(
        'POST',
        `/api/menu/meals/${wednesday.id}/comments`,
        { body },
        as,
      );
      expect(comment.statusCode).toBe(201);
    }
    return {
      planId: plan.id as string,
      meal: wednesday as { id: string; date: string },
    };
  }

  it('tells the agent the meal and its thread, with the authors by name', async () => {
    const { meal } = await talkedOverWednesday();
    const calls = answerInTurn(VALID());

    const request = await requested({
      slots: ['dinner'],
      hint: 'нещо бързо',
      mealId: meal.id,
    });

    expect(request.meal).toEqual({
      id: meal.id,
      date: '2030-01-09',
      slot: 'dinner',
    });
    await finished(request);
    const input = JSON.parse(
      (calls.bodies[0] as { messages: { content: string }[] }).messages[0]
        ?.content ?? '',
    );
    expect(input).not.toHaveProperty('mealId');
    expect(input.hint).toBe('нещо бързо');
    expect(input.meal).toMatchObject({
      date: '2030-01-09',
      slot: 'dinner',
      current: { title: 'Пиле с ориз на фурна' },
    });
    expect(
      input.meal.thread.filter(
        (line: { kind: string }) => line.kind === 'comment',
      ),
    ).toEqual([
      {
        author: POLI.name,
        kind: 'comment',
        body: 'Пак пиле? Тази вечер по-добре нещо без месо.',
      },
      { author: DANI.name, kind: 'comment', body: 'Добре, но да не е леща.' },
    ]);
  });

  it('asks without a meal when the request is not from one', async () => {
    const calls = answerInTurn(VALID());

    const request = await requested({ slots: ['dinner'] });

    expect(request.meal).toBeUndefined();
    await finished(request);
    const input = JSON.parse(
      (calls.bodies[0] as { messages: { content: string }[] }).messages[0]
        ?.content ?? '',
    );
    expect(input).not.toHaveProperty('meal');
  });

  it('refuses an unknown meal with 404 and stores no request', async () => {
    const response = await postRequest({
      slots: ['dinner'],
      mealId: '00000000-0000-4000-8000-000000000000',
    });

    expect(response.statusCode).toBe(404);
    const list = await app.inject({
      method: 'GET',
      url: '/api/recipe-suggestions/requests',
      headers,
    });
    expect(list.json().requests).toEqual([]);
  });

  it('keeps the request and its suggestions when the menu is deleted, without the meal', async () => {
    const { planId, meal } = await talkedOverWednesday();
    const done = await finished(
      await requested({ slots: ['dinner'], mealId: meal.id }),
    );

    expect(
      (await inject('DELETE', `/api/menu/plans/${planId}`)).statusCode,
    ).toBe(204);

    const after = (await getRequest(done.request.id)).json();
    expect(after.request.meal).toBeUndefined();
    expect(after.suggestions).toHaveLength(done.suggestions.length);
  });
});

describe('without a gateway password', () => {
  it('is refused outside dev mode: only AUTH_MODE=dev may run with OpenClaw disabled', () => {
    const cloudflare: CloudflareAccessOptions = {
      mode: 'cloudflare',
      teamDomain: 'https://family-test.cloudflareaccess.com',
      audience: 'aud-tag',
      allowedEmails: ['dani@example.com'],
    };

    for (const openclaw of [
      { ...TEST_OPENCLAW, gatewayPassword: undefined },
      undefined,
    ]) {
      expect(() => buildTestApp({ auth: cloudflare, openclaw })).toThrow(
        /OpenClaw/,
      );
    }
  });
});

describe('POST /api/recipe-suggestions/requests validation', () => {
  it('refuses no slot, an unknown slot or time, and a hint over 200 characters', async () => {
    expect((await postRequest({ slots: [] })).statusCode).toBe(400);
    expect((await postRequest({ slots: ['snack'] })).statusCode).toBe(400);
    expect(
      (await postRequest({ slots: ['lunch'], times: ['10-20'] })).statusCode,
    ).toBe(400);
    expect(
      (await postRequest({ slots: ['lunch'], hint: 'а'.repeat(201) }))
        .statusCode,
    ).toBe(400);
  });
});

describe('GET /api/recipe-suggestions/requests', () => {
  it('lists the latest requests newest first, at most limit', async () => {
    const first = await finished(await requested({ slots: ['breakfast'] }));
    const second = await finished(await requested({ slots: ['lunch'] }));
    const third = await finished(await requested({ slots: ['dinner'] }));

    const response = await app.inject({
      method: 'GET',
      url: '/api/recipe-suggestions/requests?limit=2',
      headers,
    });

    expect(response.statusCode).toBe(200);
    expect(
      response.json().requests.map((r: SuggestionRequest) => r.id),
    ).toEqual([third.request.id, second.request.id]);
    expect(first.request.status).toBe('done');
  });

  it('answers 404 for an unknown request', async () => {
    const response = await getRequest('00000000-0000-4000-8000-000000000000');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });
});

/** The first suggestion of a finished request. */
async function aSuggestion(): Promise<RecipeSuggestion> {
  const body = await finished(await requested({ slots: ['dinner'] }));
  return recipeSuggestionSchema.parse(body.suggestions[0]);
}

/** The edited suggestion the client sends on approval: its ingredients matched to real (seed) ingredients. */
async function editedInput(
  suggestion: RecipeSuggestion,
): Promise<RecipeInputBody> {
  const lines = [];
  for (const line of suggestion.payload.ingredients.filter((i) => !i.isNew)) {
    const response = await app.inject({
      method: 'GET',
      url: `/api/ingredients?q=${encodeURIComponent(line.name)}`,
      headers,
    });
    const found = ingredientsResponseSchema
      .parse(response.json())
      .ingredients.find((i) => i.name === line.name);
    if (!found) {
      throw new Error(`no seed ingredient ${line.name}`);
    }
    lines.push({
      ingredientId: found.id,
      quantity: line.quantity,
      unit: line.unit,
    });
  }
  const { title, servings, steps, sourceUrl, prepMinutes, tags, appliance } =
    suggestion.payload;
  return {
    title,
    servings,
    steps,
    sourceUrl,
    prepMinutes,
    tags,
    ...(appliance === undefined ? {} : { appliance }),
    preparation: suggestion.payload.preparation,
    ingredients: lines,
  };
}

/**
 * The suggestion as one with a step photo is stored (an import by link brings them, #242): its first step points at
 * `photoId`. Read back through `GET`, as the review sees it.
 */
async function withStepPhoto(
  suggestion: RecipeSuggestion,
  photoId: string,
): Promise<RecipeSuggestion> {
  await testDb().execute(
    sql`update recipe_suggestion set payload = jsonb_set(payload, '{steps,0,photoId}', to_jsonb(${photoId}::text)) where id = ${suggestion.id}`,
  );
  const detail = (await getRequest(suggestion.requestId)).json();
  return recipeSuggestionSchema.parse(
    detail.suggestions.find((s: RecipeSuggestion) => s.id === suggestion.id),
  );
}

function decide(
  id: string,
  action: 'approve' | 'reject' | 'restore',
  payload?: object,
) {
  return app.inject({
    method: 'POST',
    url: `/api/recipe-suggestions/${id}/${action}`,
    headers: { 'x-acting-user': POLI.id },
    payload,
  });
}

describe('POST /api/recipe-suggestions/:id/approve', () => {
  it('creates the recipe from the edited suggestion and marks the suggestion approved; a second approve is 409', async () => {
    const suggestion = await aSuggestion();
    const input = await editedInput(suggestion);

    const response = await decide(suggestion.id, 'approve', input);

    expect(response.statusCode).toBe(201);
    const { recipe, suggestion: approved } =
      approvedSuggestionResponseSchema.parse(response.json());
    expect(recipe).toMatchObject({
      title: suggestion.payload.title,
      sourceUrl: suggestion.payload.sourceUrl,
      // `recipe.suggest` gives no kind, yield or tips: its recipes are dishes.
      kind: 'dish',
      yieldText: null,
      tips: null,
    });
    expect(recipe.ingredients).toHaveLength(input.ingredients.length);
    expect(approved).toMatchObject({
      id: suggestion.id,
      status: 'approved',
      recipeId: recipe.id,
      decidedBy: POLI.id,
    });
    expect(approved.decidedAt).toEqual(expect.any(String));
    const registry = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers,
    });
    expect(registry.statusCode).toBe(200);

    const again = await decide(suggestion.id, 'approve', input);

    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({
      error: 'conflict',
      suggestion: { id: suggestion.id, status: 'approved' },
    });
    const list = await app.inject({
      method: 'GET',
      url: '/api/recipes',
      headers,
    });
    expect(list.json().recipes).toHaveLength(1);
  });

  it('keeps a photo added to a step before approval, and refuses an unknown one with the suggestion still proposed', async () => {
    const suggestion = await aSuggestion();
    const input = await editedInput(suggestion);
    const photoId = await storedStepPhoto(app);
    const [first, ...rest] = input.steps;
    if (!first) {
      throw new Error('a suggestion without steps');
    }

    const unknown = await decide(suggestion.id, 'approve', {
      ...input,
      steps: [
        { ...first, photoId: '99999999-9999-4999-8999-999999999999' },
        ...rest,
      ],
    });

    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ error: 'invalid_reference' });
    expect(
      (await getRequest(suggestion.requestId)).json().suggestions[0],
    ).toMatchObject({ id: suggestion.id, status: 'proposed' });

    const approved = await decide(suggestion.id, 'approve', {
      ...input,
      steps: [{ ...first, photoId }, ...rest],
    });

    expect(approved.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(approved.json());
    expect(recipe.steps[0]).toEqual({ text: first.text, photoId });
  });

  it('keeps the linked recipes chosen in the review (GLOSSARY: Свързана рецепта)', async () => {
    const suggestion = await aSuggestion();
    const side = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      headers,
      payload: {
        title: 'Ориз',
        kind: 'side',
        servings: 4,
        steps: [{ text: 'Свари.' }],
        tags: [],
        ingredients: [],
      },
    });
    const { id } = side.json().recipe;

    const response = await decide(suggestion.id, 'approve', {
      ...(await editedInput(suggestion)),
      linkedRecipes: [{ id }],
    });

    expect(response.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(response.json());
    expect(recipe.linkedRecipes).toEqual([
      { id, title: 'Ориз', kind: 'side', archivedAt: null },
    ]);
  });

  it('creates the recipe with the same step photos as the suggestion, not copies', async () => {
    const photoId = await storedStepPhoto(app);
    const suggestion = await withStepPhoto(await aSuggestion(), photoId);
    expect(suggestion.payload.steps[0]).toMatchObject({ photoId });

    const response = await decide(
      suggestion.id,
      'approve',
      await editedInput(suggestion),
    );

    expect(response.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(response.json());
    expect(recipe.steps).toEqual(suggestion.payload.steps);
    const photo = await app.inject({
      method: 'GET',
      url: `/api/step-photos/${photoId}`,
    });
    expect(photo.statusCode).toBe(200);
  });

  it('gives a later proposed suggestion of the same title duplicateOf the approved recipe, not the approved one', async () => {
    const suggestion = await aSuggestion();
    const approved = await decide(
      suggestion.id,
      'approve',
      await editedInput(suggestion),
    );
    const { recipe } = approvedSuggestionResponseSchema.parse(approved.json());

    const later = await finished(await requested({ slots: ['dinner'] }));
    const first = (await getRequest(suggestion.requestId)).json();

    expect(later.suggestions[0]?.duplicateOf).toEqual({
      id: recipe.id,
      title: recipe.title,
    });
    expect(later.suggestions[1]).not.toHaveProperty('duplicateOf');
    expect(first.suggestions[0]).toMatchObject({ status: 'approved' });
    expect(first.suggestions[0]).not.toHaveProperty('duplicateOf');
  });

  it('keeps the appliance of a suggestion for one of our appliances in the recipe', async () => {
    const airFryer = 'air fryer';
    const fixture = suggestFixture();
    const answer = {
      ...fixture,
      suggestions: fixture.suggestions.map((s, index) =>
        index === 0 ? { ...s, appliance: airFryer } : s,
      ),
    };
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, () =>
        HttpResponse.json(completion(JSON.stringify(answer))),
      ),
    );
    const suggestion = await aSuggestion();
    expect(suggestion.payload.appliance).toBe(airFryer);

    const response = await decide(
      suggestion.id,
      'approve',
      await editedInput(suggestion),
    );

    expect(response.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(response.json());
    expect(recipe.appliance).toBe(airFryer);
    const registry = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers,
    });
    expect(registry.json().recipe.appliance).toBe(airFryer);
  });

  it('takes the appliance from the suggestion when the client sends none, and none when it sends null', async () => {
    const airFryer = 'air fryer';
    const fixture = suggestFixture();
    const answer = {
      ...fixture,
      suggestions: fixture.suggestions.map((s) => ({
        ...s,
        appliance: airFryer,
      })),
    };
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, () =>
        HttpResponse.json(completion(JSON.stringify(answer))),
      ),
    );
    const [withoutValue, withNull] = (
      await finished(await requested({ slots: ['dinner'] }))
    ).suggestions as RecipeSuggestion[];
    if (!withoutValue || !withNull) {
      throw new Error('expected the suggestions of the answer');
    }
    const { appliance: _client, ...input } = await editedInput(withoutValue);

    const response = await decide(withoutValue.id, 'approve', input);

    expect(response.statusCode).toBe(201);
    expect(
      approvedSuggestionResponseSchema.parse(response.json()).recipe.appliance,
    ).toBe(airFryer);

    const none = await decide(withNull.id, 'approve', {
      ...(await editedInput(withNull)),
      appliance: null,
    });

    expect(none.statusCode).toBe(201);
    expect(
      approvedSuggestionResponseSchema.parse(none.json()).recipe,
    ).not.toHaveProperty('appliance');
  });

  it('without an appliance from the client takes one that is off, and none when it was renamed or removed', async () => {
    const asked = ['sous vide', 'пасатор', 'air fryer'];
    const fixture = suggestFixture();
    const answer = {
      ...fixture,
      suggestions: fixture.suggestions.map((s, index) => ({
        ...s,
        appliance: asked[index] ?? null,
      })),
    };
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, () =>
        HttpResponse.json(completion(JSON.stringify(answer))),
      ),
    );
    const suggestions = (await finished(await requested({ slots: ['dinner'] })))
      .suggestions as RecipeSuggestion[];
    const { appliances } = (
      await app.inject({ method: 'GET', url: '/api/appliances', headers })
    ).json() as { appliances: { id: string; name: string }[] };
    const idOf = (name: string | undefined) =>
      appliances.find((a) => a.name === name)?.id ?? '';
    await changeAppliance(app.db, idOf(asked[0]), { enabled: false });
    await changeAppliance(app.db, idOf(asked[1]), { name: 'блендер' });
    await removeAppliance(app.db, idOf(asked[2]));

    const taken = [];
    for (const suggestion of suggestions.slice(0, 3)) {
      const { appliance: _client, ...input } = await editedInput(suggestion);
      const response = await decide(suggestion.id, 'approve', input);
      expect(response.statusCode).toBe(201);
      const { recipe } = approvedSuggestionResponseSchema.parse(
        response.json(),
      );
      taken.push(recipe.appliance);
    }

    expect(taken).toEqual(['sous vide', undefined, undefined]);
  });

  describe('while its appliance is being deleted', () => {
    const NAME = 'sous vide';

    /** A suggestion for the appliance with what the client sends, the appliance's id and a recipe that already has it. */
    async function suggested() {
      const fixture = suggestFixture();
      const suggestions = fixture.suggestions.map((s) => ({
        ...s,
        appliance: NAME,
      }));
      openclaw.use(
        http.post(CHAT_COMPLETIONS_URL, () =>
          HttpResponse.json(
            completion(JSON.stringify({ ...fixture, suggestions })),
          ),
        ),
      );
      const suggestion = await aSuggestion();
      const { appliances } = (
        await app.inject({ method: 'GET', url: '/api/appliances', headers })
      ).json() as { appliances: { id: string; name: string }[] };
      const stored = await app.inject({
        method: 'POST',
        url: '/api/recipes',
        headers,
        payload: {
          title: 'Стари картофи',
          servings: 4,
          steps: [{ text: 'Изпечи.' }],
          tags: [],
          ingredients: [],
          appliance: NAME,
        },
      });
      expect(stored.statusCode).toBe(201);
      return {
        suggestion,
        input: await editedInput(suggestion),
        applianceId: appliances.find((a) => a.name === NAME)?.id ?? '',
        recipeId: stored.json().recipe.id as string,
      };
    }

    const remove = (id: string) => () =>
      app.inject({ method: 'DELETE', url: `/api/appliances/${id}`, headers });

    it('approved first, the recipe is left without it', async () => {
      const { suggestion, input, applianceId, recipeId } = await suggested();

      const [approved, removed] = await overlapping(
        app.db,
        recipeId,
        () =>
          decide(suggestion.id, 'approve', {
            ...input,
            linkedRecipes: [{ id: recipeId }],
          }),
        remove(applianceId),
      );

      expect(approved.statusCode).toBe(201);
      const { id } = approved.json().recipe;
      expect(removed.statusCode).toBe(200);
      expect(removed.json().recipeIds.toSorted()).toEqual(
        [id, recipeId].toSorted(),
      );
      const registry = await app.inject({
        method: 'GET',
        url: `/api/recipes/${id}`,
        headers,
      });
      expect(registry.json().recipe).not.toHaveProperty('appliance');
    });

    it('approved after it with its name, it is refused and still waits', async () => {
      const { suggestion, input, applianceId, recipeId } = await suggested();

      const [removed, approved] = await overlapping(
        app.db,
        recipeId,
        remove(applianceId),
        () => decide(suggestion.id, 'approve', input),
      );

      expect(removed.statusCode).toBe(200);
      expect(approved.statusCode).toBe(400);
      expect(approved.json()).toMatchObject({ error: 'invalid_reference' });
      const detail = (await getRequest(suggestion.requestId)).json();
      expect(detail.suggestions[0]).toMatchObject({ status: 'proposed' });
    });

    it('approved after it without an appliance from the client, the recipe has none', async () => {
      const { suggestion, input, applianceId, recipeId } = await suggested();
      const { appliance: _client, ...rest } = input;

      const [removed, approved] = await overlapping(
        app.db,
        recipeId,
        remove(applianceId),
        () => decide(suggestion.id, 'approve', rest),
      );

      expect(removed.statusCode).toBe(200);
      expect(approved.statusCode).toBe(201);
      expect(approved.json().recipe).not.toHaveProperty('appliance');
    });
  });

  it('the migration to short names gives a waiting suggestion the short name of its appliance, and leaves a decided one', async () => {
    for (const name of ['Грил (Tefal) — до 6 порции', 'уок (Ikea)', 'уок']) {
      const added = await app.inject({
        method: 'POST',
        url: '/api/appliances',
        headers,
        payload: { name },
      });
      expect(added.statusCode).toBe(201);
    }
    const { suggestions } = (await finished(
      await requested({ slots: ['dinner'] }),
    )) as { suggestions: RecipeSuggestion[] };
    const [waiting, rejected, shared] = suggestions;
    if (!waiting || !rejected || !shared) {
      throw new Error('expected three suggestions');
    }
    expect((await decide(rejected.id, 'reject')).statusCode).toBe(200);
    for (const [id, name] of [
      [waiting.id, 'грил (Tefal) — до 6 порции'],
      [rejected.id, 'Грил (Tefal) — до 6 порции'],
      [shared.id, 'уок (Ikea)'],
    ]) {
      await testDb().execute(
        sql`update recipe_suggestion set payload = jsonb_set(payload, '{appliance}', to_jsonb(${name}::text)) where id = ${id}`,
      );
    }

    await rerunMigration(testDb(), '_seed_appliance_descriptions');

    const detail = (await getRequest(waiting.requestId)).json() as {
      suggestions: RecipeSuggestion[];
    };
    expect(detail.suggestions.map(({ payload }) => payload.appliance)).toEqual([
      'Грил',
      'Грил (Tefal) — до 6 порции',
      'уок (Ikea)',
    ]);
    const { appliance: _client, ...input } = await editedInput(waiting);
    const approved = await decide(waiting.id, 'approve', input);
    expect(approved.json().recipe.appliance).toBe('Грил');
  });

  it('the preparation of the suggestion goes into the recipe with approval, as the review sends it', async () => {
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, () =>
        HttpResponse.json(completion(withPreparation(BEANS_IN_THE_OVEN))),
      ),
    );
    const suggestion = await aSuggestion();
    expect(suggestion.payload.preparation).toHaveLength(3);
    // The review changes the oven to fan and drops the last item.
    const preparation = [
      { kind: 'soak' as const, text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven' as const, degrees: 200, fan: 'fan' as const },
    ];

    const response = await decide(suggestion.id, 'approve', {
      ...(await editedInput(suggestion)),
      preparation,
    });

    expect(response.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(response.json());
    expect(recipe.preparation).toEqual(preparation);
    const stored = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers,
    });
    expect(stored.json().recipe.preparation).toEqual(preparation);
  });

  it('a suggestion stored before the preparation reads with none', async () => {
    const suggestion = await aSuggestion();
    await testDb().execute(
      sql`update recipe_suggestion set payload = payload - 'preparation' where id = ${suggestion.id}`,
    );

    const detail = await getRequest(suggestion.requestId);

    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .suggestions.find((s: RecipeSuggestion) => s.id === suggestion.id)
        .payload.preparation,
    ).toEqual([]);
  });

  it('a suggestion stored before the components (GLOSSARY: Компонент) reads with none, all its lines main', async () => {
    const suggestion = await aSuggestion();
    await testDb().execute(
      sql`update recipe_suggestion set payload = (payload - 'components') || jsonb_build_object('ingredients', (select jsonb_agg(line - 'component') from jsonb_array_elements(payload->'ingredients') line)) where id = ${suggestion.id}`,
    );

    const detail = await getRequest(suggestion.requestId);

    expect(detail.statusCode).toBe(200);
    const payload = detail
      .json()
      .suggestions.find(
        (s: RecipeSuggestion) => s.id === suggestion.id,
      ).payload;
    expect(payload.components).toEqual([]);
    expect(
      payload.ingredients.map((line: { component: unknown }) => line.component),
    ).toEqual(payload.ingredients.map(() => null));
  });

  it('a suggestion with a component (GLOSSARY: Компонент) keeps it, and approval brings it into the recipe', async () => {
    const fixture = suggestFixture();
    const [first, ...rest] = fixture.suggestions;
    if (!first) {
      throw new Error('a fixture without suggestions');
    }
    // The last two lines of the first suggestion are made as their own batch for 5.
    const pesto = first.ingredients.length - 2;
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, () =>
        HttpResponse.json(
          completion(
            JSON.stringify({
              ...fixture,
              suggestions: [
                {
                  ...first,
                  components: [{ name: 'Песто', servings: 5 }],
                  ingredients: first.ingredients.map((line, index) => ({
                    ...line,
                    component: index >= pesto ? 0 : null,
                  })),
                },
                ...rest,
              ],
            }),
          ),
        ),
      ),
    );
    const suggestion = await aSuggestion();
    expect(suggestion.payload.components).toEqual([
      { name: 'Песто', servings: 5 },
    ]);
    expect(
      suggestion.payload.ingredients.map((line) => line.component).slice(-3),
    ).toEqual([null, 0, 0]);
    // The review sends the known lines; the last one goes into the component, as the agent had it.
    const input = await editedInput(suggestion);
    const lines = input.ingredients.map((line, index, all) => ({
      ...line,
      component: index === all.length - 1 ? 0 : null,
    }));

    const response = await decide(suggestion.id, 'approve', {
      ...input,
      components: [{ name: 'Песто', servings: 5 }],
      ingredients: lines,
    });

    expect(response.statusCode).toBe(201);
    const { recipe } = approvedSuggestionResponseSchema.parse(response.json());
    const stored = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers,
    });
    expect(stored.json().recipe.components).toEqual([
      { name: 'Песто', servings: 5 },
    ]);
    expect(
      stored
        .json()
        .recipe.ingredients.map(
          (line: { component: number | null }) => line.component,
        ),
    ).toEqual(lines.map((line) => line.component));
  });

  it('a suggestion stored before components reads with none, every line a main one', async () => {
    const suggestion = await aSuggestion();
    await testDb().execute(
      sql`update recipe_suggestion set payload = (payload - 'components') || jsonb_build_object('ingredients', (select jsonb_agg(line - 'component') from jsonb_array_elements(payload -> 'ingredients') line)) where id = ${suggestion.id}`,
    );

    const detail = await getRequest(suggestion.requestId);

    const { payload } = detail
      .json()
      .suggestions.find((s: RecipeSuggestion) => s.id === suggestion.id);
    expect(payload.components).toEqual([]);
    expect(
      payload.ingredients.every(
        (line: { component: unknown }) => line.component === null,
      ),
    ).toBe(true);
  });

  it('leaves the suggestion proposed when the recipe points at an unknown ingredient', async () => {
    const suggestion = await aSuggestion();
    const input = await editedInput(suggestion);
    input.ingredients.push({
      ingredientId: '00000000-0000-4000-8000-000000000000',
      quantity: 1,
      unit: 'pcs',
    });

    const response = await decide(suggestion.id, 'approve', input);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    const reject = await decide(suggestion.id, 'reject');
    expect(reject.statusCode).toBe(200);
  });

  it('answers 404 for an unknown suggestion', async () => {
    const suggestion = await aSuggestion();
    const response = await decide(
      '00000000-0000-4000-8000-000000000000',
      'approve',
      await editedInput(suggestion),
    );

    expect(response.statusCode).toBe(404);
  });
});

describe('Рецептурко (ADR-0014)', () => {
  it('asks for suggestions and approves one: requestedBy and decidedBy are his', async () => {
    const as = { 'x-acting-user': RECEPTURKO.id };
    const response = await app.inject({
      method: 'POST',
      url: '/api/recipe-suggestions/requests',
      headers: as,
      payload: { slots: ['dinner'] },
    });
    expect(response.statusCode).toBe(202);
    const request = suggestionRequestSchema.parse(response.json().request);
    expect(request.requestedBy).toBe(RECEPTURKO.id);
    const body = await finished(request);
    const suggestion = recipeSuggestionSchema.parse(body.suggestions[0]);

    const approved = await app.inject({
      method: 'POST',
      url: `/api/recipe-suggestions/${suggestion.id}/approve`,
      headers: as,
      payload: await editedInput(suggestion),
    });

    expect(approved.statusCode).toBe(201);
    expect(approved.json().suggestion).toMatchObject({
      status: 'approved',
      decidedBy: RECEPTURKO.id,
    });
  });
});

describe('POST /api/recipe-suggestions/:id/reject', () => {
  it('leaves the step photos of the rejected suggestion in place, and a restored one shows them again', async () => {
    const photoId = await storedStepPhoto(app);
    const suggestion = await withStepPhoto(await aSuggestion(), photoId);

    expect((await decide(suggestion.id, 'reject')).statusCode).toBe(200);

    const photo = await app.inject({
      method: 'GET',
      url: `/api/step-photos/${photoId}`,
    });
    expect(photo.statusCode).toBe(200);
    const restored = await decide(suggestion.id, 'restore');
    expect(restored.json().suggestion.payload.steps[0]).toMatchObject({
      photoId,
    });
  });

  it('marks the suggestion rejected and keeps it with the request; deciding again is 409', async () => {
    const suggestion = await aSuggestion();

    const response = await decide(suggestion.id, 'reject');

    expect(response.statusCode).toBe(200);
    expect(response.json().suggestion).toMatchObject({
      id: suggestion.id,
      status: 'rejected',
      decidedBy: POLI.id,
    });
    expect(response.json().suggestion).not.toHaveProperty('recipeId');
    const detail = await getRequest(suggestion.requestId);
    expect(
      detail.json().suggestions.map((s: RecipeSuggestion) => s.status),
    ).toEqual(['rejected', 'proposed', 'proposed']);

    expect((await decide(suggestion.id, 'reject')).statusCode).toBe(409);
    expect(
      (await decide(suggestion.id, 'approve', await editedInput(suggestion)))
        .statusCode,
    ).toBe(409);
  });
});

describe('POST /api/recipe-suggestions/:id/restore', () => {
  it('makes a rejected suggestion proposed again, so it can be decided anew', async () => {
    const suggestion = await aSuggestion();
    await decide(suggestion.id, 'reject');

    const response = await decide(suggestion.id, 'restore');

    expect(response.statusCode).toBe(200);
    const restored = response.json().suggestion;
    expect(restored).toMatchObject({ id: suggestion.id, status: 'proposed' });
    expect(restored).not.toHaveProperty('decidedBy');
    expect(restored).not.toHaveProperty('decidedAt');
    const detail = await getRequest(suggestion.requestId);
    expect(
      detail.json().suggestions.map((s: RecipeSuggestion) => s.status),
    ).toEqual(['proposed', 'proposed', 'proposed']);
    expect(
      (await decide(suggestion.id, 'approve', await editedInput(suggestion)))
        .statusCode,
    ).toBe(201);
  });

  it('restores without a step photo the nightly cleanup removed while the suggestion was rejected', async () => {
    const kept = await storedStepPhoto(app);
    const removed = await storedStepPhoto(app);
    const suggestion = await withStepPhoto(await aSuggestion(), removed);
    await testDb().execute(
      sql`update recipe_suggestion set payload = jsonb_set(payload, '{steps,1,photoId}', to_jsonb(${kept}::text)) where id = ${suggestion.id}`,
    );
    await decide(suggestion.id, 'reject');
    // The nightly cleanup (#240) took one of the rejected suggestion's photos.
    await testDb().execute(sql`delete from step_photo where id = ${removed}`);

    const response = await decide(suggestion.id, 'restore');

    expect(response.statusCode).toBe(200);
    const [first, second] = suggestion.payload.steps;
    expect(response.json().suggestion.payload.steps.slice(0, 2)).toEqual([
      { text: first?.text },
      { text: second?.text, photoId: kept },
    ]);
    const detail = (await getRequest(suggestion.requestId)).json();
    expect(detail.suggestions[0].payload.steps[0]).toEqual({
      text: first?.text,
    });
    const restored = recipeSuggestionSchema.parse(detail.suggestions[0]);
    expect(
      (await decide(suggestion.id, 'approve', await editedInput(restored)))
        .statusCode,
    ).toBe(201);
  });

  it('refuses a suggestion that is approved or still proposed with 409, and an unknown one with 404', async () => {
    const suggestion = await aSuggestion();

    const proposed = await decide(suggestion.id, 'restore');

    expect(proposed.statusCode).toBe(409);
    expect(proposed.json()).toMatchObject({
      error: 'conflict',
      suggestion: { id: suggestion.id, status: 'proposed' },
    });
    await decide(suggestion.id, 'approve', await editedInput(suggestion));

    const approved = await decide(suggestion.id, 'restore');

    expect(approved.statusCode).toBe(409);
    expect(approved.json()).toMatchObject({
      suggestion: { id: suggestion.id, status: 'approved' },
    });
    expect(
      (await decide('00000000-0000-4000-8000-000000000000', 'restore'))
        .statusCode,
    ).toBe(404);
  });
});

describe('steps stored as text before they became objects (migration)', () => {
  it('turns the steps of recipes and of stored suggestions into step objects, keeping text and order', async () => {
    const suggestion = await aSuggestion();
    const approved = await decide(
      suggestion.id,
      'approve',
      await editedInput(suggestion),
    );
    const { recipe } = approvedSuggestionResponseSchema.parse(approved.json());
    // Back to how the rows were stored before: steps as a JSON array of strings.
    await testDb().execute(
      sql`update recipe set steps = '["Нарежи лука.", "Задуши го.", "Посоли."]'::jsonb`,
    );
    await testDb().execute(
      sql`update recipe_suggestion set payload = jsonb_set(payload, '{steps}', '["Свари.", "Отцеди."]'::jsonb)`,
    );

    await rerunMigration(testDb(), '_recipe_step_object');
    // Steps that are objects already are left as they are.
    await rerunMigration(testDb(), '_recipe_step_object');

    const read = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers,
    });
    expect(read.json().recipe.steps).toEqual([
      { text: 'Нарежи лука.' },
      { text: 'Задуши го.' },
      { text: 'Посоли.' },
    ]);
    const detail = (await getRequest(suggestion.requestId)).json();
    expect(detail.suggestions.length).toBeGreaterThan(1);
    for (const stored of detail.suggestions) {
      expect(stored.payload.steps).toEqual([
        { text: 'Свари.' },
        { text: 'Отцеди.' },
      ]);
    }
  });
});
