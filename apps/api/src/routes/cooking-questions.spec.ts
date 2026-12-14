import {
  type CookingAskInput,
  type CookingQuestion,
  cookingQuestionSchema,
  ingredientsResponseSchema,
  type RecipeInputBody,
  recipeResponseSchema,
  type UpdateAppliance,
} from '@family/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { delay, HttpResponse, http } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../test/app.js';
import { waitingForLock } from '../test/db.js';
import {
  CHAT_COMPLETIONS_URL,
  completion,
  openclaw,
  TEST_OPENCLAW,
} from '../test/openclaw.js';
import { DANI } from '../test/users.js';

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

const ANSWER =
  'Да. За 2 порции сложи около 200 g pulp вместо 2-та домата и задуши 10 минути.';

async function seedIngredientId(name: string): Promise<string> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/ingredients?q=${encodeURIComponent(name)}`,
    headers,
  });
  const { ingredients } = ingredientsResponseSchema.parse(response.json());
  const found = ingredients.find((ingredient) => ingredient.name === name);
  if (!found) {
    throw new Error(`no seed ingredient ${name}`);
  }
  return found.id;
}

/** A recipe for 4 with grated tomatoes on step 2 and the oven in its preparation. */
async function createdRecipe(target = app, appliance?: string) {
  const input: RecipeInputBody = {
    title: 'Пиле с домати',
    servings: 4,
    tags: ['dinner'],
    steps: [
      { text: 'Нарежи лука и го запържи 5 минути.' },
      { text: 'Настържи 4 домата и ги добави.' },
      { text: 'Печи 30 минути.' },
    ],
    ingredients: [
      {
        ingredientId: await seedIngredientId('домат'),
        quantity: 4,
        unit: 'pcs',
        note: 'зрели',
      },
      {
        ingredientId: await seedIngredientId('ориз'),
        quantity: 1.5,
        unit: 'kg',
      },
      {
        ingredientId: await seedIngredientId('сол'),
        quantity: null,
        unit: 'pinch',
      },
    ],
    preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
    ...(appliance === undefined ? {} : { appliance }),
  };
  const response = await target.inject({
    method: 'POST',
    url: '/api/recipes',
    headers,
    payload: input,
  });
  expect(response.statusCode).toBe(201);
  return recipeResponseSchema.parse(response.json()).recipe;
}

/** Two of the seed appliances: „air fryer“ and „пасатор“. */
const AIR_FRYER_ID = 'a0000000-0000-4000-8000-000000000001';
const BLENDER_ID = 'a0000000-0000-4000-8000-000000000006';

async function changeAppliance(id: string, payload: UpdateAppliance) {
  const response = await app.inject({
    method: 'PUT',
    url: `/api/appliances/${id}`,
    headers,
    payload,
  });
  expect(response.statusCode).toBe(200);
}

const QUESTION = {
  question: 'Мога ли с консерва pulp вместо доматите?',
  step: 1,
  servings: 2,
};

function ask(
  recipeId: string,
  payload: object = QUESTION,
  {
    target = app,
    acting = true,
  }: { target?: FastifyInstance; acting?: boolean } = {},
) {
  return target.inject({
    method: 'POST',
    url: `/api/recipes/${recipeId}/questions`,
    ...(acting ? { headers } : {}),
    payload,
  });
}

async function asked(
  recipeId: string,
  payload: object = QUESTION,
  options: { target?: FastifyInstance; acting?: boolean } = {},
): Promise<CookingQuestion> {
  const response = await ask(recipeId, payload, options);
  expect(response.statusCode).toBe(202);
  // Strict: what the api keeps of the chain (`chainId`, `appliedIds`) never reaches the client.
  return cookingQuestionSchema.strict().parse(response.json().request);
}

/** Polls `GET /api/recipes/questions/:id` without an acting user (as the kiosk does) until the run has finished. */
async function finished(
  question: CookingQuestion,
  target = app,
): Promise<CookingQuestion> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const response = await target.inject({
      method: 'GET',
      url: `/api/recipes/questions/${question.id}`,
    });
    expect(response.statusCode).toBe(200);
    const body = cookingQuestionSchema.strict().parse(response.json().request);
    if (body.status !== 'pending') {
      return body;
    }
    if (Date.now() > deadline) {
      throw new Error(`question ${question.id} still pending`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

interface ChatBody {
  model: string;
  messages: { role: string; content: string }[];
}

/** Answers every chat completion with `answer`; returns the contract inputs and the agents it was sent to. */
function answering(answer: unknown = { answer: ANSWER }) {
  const sent: { input: CookingAskInput; model: string }[] = [];
  openclaw.use(
    http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
      const body = (await request.json()) as ChatBody;
      sent.push({
        input: JSON.parse(body.messages[0]?.content ?? '') as CookingAskInput,
        model: body.model,
      });
      return HttpResponse.json(completion(JSON.stringify(answer)));
    }),
  );
  return sent;
}

describe('POST /api/recipes/:id/questions', () => {
  it('answers 202 with a pending question, then holds the agent’s answer', async () => {
    const recipe = await createdRecipe();
    const sent = answering();

    const pending = await asked(recipe.id);
    expect(pending).toMatchObject({
      recipeId: recipe.id,
      question: QUESTION.question,
      step: 1,
      servings: 2,
      status: 'pending',
      requestedBy: DANI.id,
    });
    expect(pending.answer).toBeUndefined();

    const done = await finished(pending);
    expect(done).toMatchObject({ status: 'done', answer: ANSWER });
    expect(done.finishedAt).toBeDefined();
    expect(sent.map(({ model }) => model)).toEqual(['openclaw/family-cook']);
  });

  it('sends the agent the recipe by the shown servings, the current step, the enabled appliances and the question, with no history for the first of a chain', async () => {
    const recipe = await createdRecipe();
    await changeAppliance(BLENDER_ID, { enabled: false });
    const sent = answering();

    await finished(await asked(recipe.id));

    expect(sent).toHaveLength(1);
    const input = sent[0]?.input;
    expect(input).toEqual({
      recipe: {
        title: 'Пиле с домати',
        servings: 4,
        shownServings: 2,
        ingredients: [
          {
            index: 0,
            name: 'домат',
            quantity: 2,
            unit: 'pcs',
            note: 'зрели',
          },
          { index: 1, name: 'ориз', quantity: 750, unit: 'g' },
          { index: 2, name: 'сол', quantity: null, unit: 'pinch' },
        ],
        steps: [
          { number: 1, text: 'Нарежи лука и го запържи 5 минути.' },
          { number: 2, text: 'Настържи 4 домата и ги добави.' },
          { number: 3, text: 'Печи 30 минути.' },
        ],
        preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
        components: [],
        appliance: null,
      },
      currentStep: 2,
      appliances: expect.any(Array),
      history: [],
      question: QUESTION.question,
    });
    expect(input?.appliances).toEqual([
      {
        name: 'air fryer',
        description: 'Cosori CAF-R121-KEU',
        manual: null,
      },
      {
        name: 'мултикукър',
        description:
          'Ninja SmartLid OL750EU; готвене под налягане, на пара, бавно готвене, air fryer',
        manual: null,
      },
      { name: 'sous vide', description: null, manual: null },
      {
        name: 'вакуум машина',
        description:
          'само за сухи продукти, не за течности и маринати с течност',
        manual: null,
      },
      {
        name: 'кухненски робот ×2',
        description:
          'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
        manual: null,
      },
    ]);
  });

  it('sends the appliance of the recipe by its name, with its manual as it is now', async () => {
    const manual = 'Функции: Air Fry, Bake.\nРиба: Bake, 190 °C, ниво 3.';
    const recipe = await createdRecipe(app, 'air fryer');
    await changeAppliance(AIR_FRYER_ID, { manual });
    const sent = answering();

    await finished(await asked(recipe.id));

    const input = sent[0]?.input;
    expect(input?.recipe.appliance).toBe('air fryer');
    expect(input?.appliances).toHaveLength(6);
    expect(input?.appliances[0]).toEqual({
      name: 'air fryer',
      description: 'Cosori CAF-R121-KEU',
      manual,
    });
  });

  it('sends the appliance of the recipe even when it is turned off, but no other that is', async () => {
    const recipe = await createdRecipe(app, 'пасатор');
    await changeAppliance(BLENDER_ID, { enabled: false });
    await changeAppliance(AIR_FRYER_ID, { enabled: false });
    const sent = answering();

    await finished(await asked(recipe.id));

    const input = sent[0]?.input;
    expect(input?.recipe.appliance).toBe('пасатор');
    expect(input?.appliances.map(({ name }) => name)).toEqual([
      'мултикукър',
      'sous vide',
      'вакуум машина',
      'кухненски робот ×2',
      'пасатор',
    ]);
    expect(input?.appliances.at(-1)).toEqual({
      name: 'пасатор',
      description: null,
      manual: null,
    });
  });

  it.each([
    ['renamed', sql`update appliance set name = 'фритюрник'`],
    ['deleted', sql`delete from appliance`],
  ])(
    'sends the appliance as it was when it is %s while the run reads',
    async (_, change) => {
      const recipe = await createdRecipe(app, 'air fryer');
      const sent = answering();
      const lockLines = sql`lock table recipe_ingredient in access exclusive mode`;

      // The second lock waits in line behind the question and before its run, so the run stops between its reads.
      let asking: Promise<CookingQuestion> | undefined;
      let changing: Promise<void> | undefined;
      await app.db.transaction(async (first) => {
        await first.execute(lockLines);
        asking = asked(recipe.id);
        await waitingForLock(app.db, 1);
        changing = app.db.transaction(async (second) => {
          await second.execute(lockLines);
          await waitingForLock(app.db, 1);
          await second.execute(sql`${change} where id = ${AIR_FRYER_ID}`);
        });
        await waitingForLock(app.db, 2);
      });
      await changing;

      expect(await finished((await asking) as CookingQuestion)).toMatchObject({
        status: 'done',
      });
      expect(sent[0]?.input.recipe.appliance).toBe('air fryer');
      expect(sent[0]?.input.appliances.map(({ name }) => name)).toContain(
        'air fryer',
      );
    },
  );

  it('is allowed without an acting user, as on the kiosk', async () => {
    const recipe = await createdRecipe();
    answering();

    const pending = await asked(recipe.id, QUESTION, { acting: false });

    expect(pending.requestedBy).toBeNull();
    expect(await finished(pending)).toMatchObject({
      status: 'done',
      answer: ANSWER,
      requestedBy: null,
    });
  });

  it('fails invalid_output when the answer is empty, even after the retry', async () => {
    const recipe = await createdRecipe();
    const sent = answering({ answer: '' });

    const done = await finished(await asked(recipe.id));

    expect(done).toMatchObject({ status: 'failed', error: 'invalid_output' });
    expect(done.answer).toBeUndefined();
    expect(sent).toHaveLength(2);
  });

  it('fails timeout after the question’s own time limit, shorter than the other contracts’', async () => {
    const quick = buildTestApp({
      openclaw: { ...TEST_OPENCLAW, cookTimeoutMs: 100 },
    });
    await quick.ready();
    try {
      const recipe = await createdRecipe(quick);
      openclaw.use(
        http.post(CHAT_COMPLETIONS_URL, async () => {
          await delay(500);
          return HttpResponse.json(
            completion(JSON.stringify({ answer: ANSWER })),
          );
        }),
      );

      const done = await finished(
        await asked(recipe.id, QUESTION, { target: quick }),
        quick,
      );

      expect(done).toMatchObject({ status: 'failed', error: 'timeout' });
    } finally {
      await quick.close();
    }
  });

  it('answers 404 for an unknown recipe and 400 for a step or a question it cannot take', async () => {
    const recipe = await createdRecipe();

    const unknown = await ask('00000000-0000-4000-8000-000000000000');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: 'not_found' });

    const pastLastStep = await ask(recipe.id, { ...QUESTION, step: 3 });
    expect(pastLastStep.statusCode).toBe(400);

    const tooLong = await ask(recipe.id, {
      ...QUESTION,
      question: 'а'.repeat(301),
    });
    expect(tooLong.statusCode).toBe(400);
  });

  it('never changes the recipe', async () => {
    const recipe = await createdRecipe();
    answering();

    await finished(await asked(recipe.id));

    const response = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
    });
    expect(recipeResponseSchema.parse(response.json()).recipe).toEqual(recipe);
  });
});

describe('a follow-up question (follows)', () => {
  it('sends the agent the last 5 questions of the chain with their answers, oldest first', async () => {
    const recipe = await createdRecipe();
    const sent: CookingAskInput[] = [];
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
        const body = (await request.json()) as ChatBody;
        const input = JSON.parse(
          body.messages[0]?.content ?? '',
        ) as CookingAskInput;
        sent.push(input);
        return HttpResponse.json(
          completion(
            JSON.stringify({ answer: `Отговор на ${input.question}` }),
          ),
        );
      }),
    );

    let follows: string | undefined;
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const done = await finished(
        await asked(recipe.id, {
          ...QUESTION,
          question: `Въпрос ${n}`,
          ...(follows ? { follows } : {}),
        }),
      );
      expect(done.follows).toBe(follows);
      follows = done.id;
    }
    const last = await finished(
      await asked(recipe.id, {
        ...QUESTION,
        question: 'а колко дълго да я варя тогава?',
        follows,
      }),
    );

    expect(last.status).toBe('done');
    expect(sent[0]?.history).toEqual([]);
    expect(sent.at(-1)?.history).toEqual(
      [2, 3, 4, 5, 6].map((n) => ({
        question: `Въпрос ${n}`,
        answer: `Отговор на Въпрос ${n}`,
      })),
    );
  });

  it('answers 409 while a question of the chain still waits, and takes a new chain meanwhile', async () => {
    const recipe = await createdRecipe();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    openclaw.use(
      http.post(CHAT_COMPLETIONS_URL, async () => {
        calls += 1;
        if (calls === 2) {
          await held;
        }
        return HttpResponse.json(
          completion(JSON.stringify({ answer: ANSWER })),
        );
      }),
    );
    const first = await finished(await asked(recipe.id));
    const waiting = await asked(recipe.id, {
      ...QUESTION,
      question: 'А цели доматки?',
      follows: first.id,
    });

    try {
      const onWaiting = await ask(recipe.id, {
        ...QUESTION,
        question: 'а колко дълго да я варя тогава?',
        follows: waiting.id,
      });
      expect(onWaiting.statusCode).toBe(409);
      expect(onWaiting.json()).toMatchObject({ error: 'conflict' });

      const besideWaiting = await ask(recipe.id, {
        ...QUESTION,
        question: 'а колко дълго да я варя тогава?',
        follows: first.id,
      });
      expect(besideWaiting.statusCode).toBe(409);

      const newChain = await ask(recipe.id, {
        ...QUESTION,
        question: 'Колко сол?',
      });
      expect(newChain.statusCode).toBe(202);
    } finally {
      release();
    }

    const answered = await finished(waiting);
    expect(answered.status).toBe('done');
    const afterAnswer = await ask(recipe.id, {
      ...QUESTION,
      question: 'а колко дълго да я варя тогава?',
      follows: answered.id,
    });
    expect(afterAnswer.statusCode).toBe(202);
    await finished(cookingQuestionSchema.parse(afterAnswer.json().request));
  });

  it('answers 404 `no_earlier_question` for a follows that is not a question of this recipe', async () => {
    const recipe = await createdRecipe();
    const other = await createdRecipe();
    answering();
    const ofOther = await finished(await asked(other.id));

    const fromOther = await ask(recipe.id, {
      ...QUESTION,
      follows: ofOther.id,
    });
    expect(fromOther.statusCode).toBe(404);
    expect(fromOther.json()).toMatchObject({
      error: 'not_found',
      code: 'no_earlier_question',
    });

    const unknown = await ask(recipe.id, {
      ...QUESTION,
      follows: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.statusCode).toBe(404);
  });
});

describe('a cooking change (change, applied)', () => {
  const PULP = {
    ingredients: [
      {
        kind: 'replace',
        index: 0,
        ingredient: { name: 'консерва pulp', quantity: 200, unit: 'g' },
      },
    ],
  } as const;

  it('holds the change the answer brings, and none for an answer without one', async () => {
    const recipe = await createdRecipe();
    answering({ answer: ANSWER, change: PULP });
    const withChange = await finished(await asked(recipe.id));
    expect(withChange).toMatchObject({ status: 'done', change: PULP });

    openclaw.resetHandlers();
    answering({ answer: ANSWER, change: null });
    const without = await finished(await asked(recipe.id));
    expect(without.status).toBe('done');
    expect(without.change).toBeUndefined();
  });

  it('fails invalid_output for a change of a line the recipe does not have, even after the retry', async () => {
    const recipe = await createdRecipe();
    const sent = answering({
      answer: ANSWER,
      change: { ingredients: [{ kind: 'remove', index: 3 }] },
    });

    const done = await finished(await asked(recipe.id));

    expect(done).toMatchObject({ status: 'failed', error: 'invalid_output' });
    expect(done.change).toBeUndefined();
    expect(sent).toHaveLength(2);
  });

  it('sends the agent the recipe with the applied changes in their order, marked and scaled to the servings on the screen, and never changes the recipe', async () => {
    const recipe = await createdRecipe();
    answering({ answer: ANSWER, change: PULP });
    // Asked for 2: 200 g pulp for 2.
    const pulp = await finished(await asked(recipe.id));
    openclaw.resetHandlers();
    answering({
      answer: 'Махни солта и добави захар.',
      change: {
        ingredients: [
          { kind: 'remove', index: 2 },
          {
            kind: 'add',
            ingredient: { name: 'захар', quantity: 1, unit: 'tsp' },
          },
        ],
      },
    });
    const sugar = await finished(
      await asked(recipe.id, { ...QUESTION, applied: [pulp.id] }),
    );
    openclaw.resetHandlers();
    const sent = answering();

    // Now for 4: the pulp of the change is scaled from 2.
    const last = await finished(
      await asked(recipe.id, {
        ...QUESTION,
        servings: 4,
        question: 'а колко дълго тогава?',
        applied: [pulp.id, sugar.id],
      }),
    );

    expect(last.status).toBe('done');
    expect(sent[0]?.input.recipe.ingredients).toEqual([
      {
        index: 0,
        name: 'консерва pulp',
        quantity: 400,
        unit: 'g',
        changed: true,
      },
      { index: 1, name: 'ориз', quantity: 1.5, unit: 'kg' },
      { index: 2, name: 'сол', quantity: null, unit: 'pinch', removed: true },
      { index: 3, name: 'захар', quantity: 2, unit: 'tsp', changed: true },
    ]);
    const response = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
    });
    expect(recipeResponseSchema.parse(response.json()).recipe).toEqual(recipe);
  });

  it('sends the agent the steps with the applied new text, marked, in the same number, after a change of the steps and the products', async () => {
    const recipe = await createdRecipe();
    const drain = {
      ingredients: PULP.ingredients,
      steps: [
        { number: 2, text: 'Отцеди консервата и я добави. Задуши 5 минути.' },
      ],
    };
    answering({ answer: ANSWER, change: drain });
    const asked1 = await finished(await asked(recipe.id));
    expect(asked1).toMatchObject({ status: 'done', change: drain });
    openclaw.resetHandlers();
    const sent = answering();

    await finished(
      await asked(recipe.id, { ...QUESTION, applied: [asked1.id] }),
    );

    expect(sent[0]?.input.recipe.steps).toEqual([
      { number: 1, text: 'Нарежи лука и го запържи 5 минути.' },
      {
        number: 2,
        text: 'Отцеди консервата и я добави. Задуши 5 минути.',
        changed: true,
      },
      { number: 3, text: 'Печи 30 минути.' },
    ]);
    expect(sent[0]?.input.recipe.ingredients[0]).toMatchObject({
      name: 'консерва pulp',
      changed: true,
    });
  });

  it('fails invalid_output for new text of a step the recipe does not have, even after the retry', async () => {
    const recipe = await createdRecipe();
    const sent = answering({
      answer: ANSWER,
      change: { ingredients: [], steps: [{ number: 4, text: 'Сервирай.' }] },
    });

    const done = await finished(await asked(recipe.id));

    expect(done).toMatchObject({ status: 'failed', error: 'invalid_output' });
    expect(sent).toHaveLength(2);
  });

  it('answers 404 `no_applied_change` with the ids for an applied that is not a question of this recipe with a change', async () => {
    const recipe = await createdRecipe();
    const other = await createdRecipe();
    answering({ answer: ANSWER, change: PULP });
    const ofOther = await finished(await asked(other.id));
    const own = await finished(await asked(recipe.id));

    const fromOther = await ask(recipe.id, {
      ...QUESTION,
      applied: [own.id, ofOther.id],
    });
    expect(fromOther.statusCode).toBe(404);
    expect(fromOther.json()).toMatchObject({
      error: 'not_found',
      code: 'no_applied_change',
      ids: [ofOther.id],
    });

    const unknown = await ask(recipe.id, {
      ...QUESTION,
      applied: ['00000000-0000-4000-8000-000000000000'],
    });
    expect(unknown.statusCode).toBe(404);

    openclaw.resetHandlers();
    answering();
    const withoutChange = await finished(await asked(recipe.id));
    const nothingToApply = await ask(recipe.id, {
      ...QUESTION,
      applied: [withoutChange.id],
    });
    expect(nothingToApply.statusCode).toBe(404);
  });
});

describe('GET /api/recipes/questions/:id', () => {
  it('answers 404 for an unknown question', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/recipes/questions/00000000-0000-4000-8000-000000000000',
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('components (GLOSSARY: Компонент)', () => {
  /** Risotto for 1 with pesto for 5 as its component. */
  async function risotto() {
    const input: RecipeInputBody = {
      title: 'Ризото с песто',
      servings: 1,
      tags: ['dinner'],
      steps: [
        { text: 'Направи пестото.' },
        { text: 'Свари ориза и добави пестото.' },
      ],
      components: [{ name: 'Песто', servings: 5 }],
      ingredients: [
        {
          ingredientId: await seedIngredientId('ориз'),
          quantity: 100,
          unit: 'g',
        },
        {
          ingredientId: await seedIngredientId('босилек пресен'),
          quantity: 50,
          unit: 'g',
          component: 0,
        },
        {
          ingredientId: await seedIngredientId('зехтин'),
          quantity: 5,
          unit: 'tbsp',
          component: 0,
        },
      ],
      preparation: [],
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      headers,
      payload: input,
    });
    expect(response.statusCode).toBe(201);
    return recipeResponseSchema.parse(response.json()).recipe;
  }

  const ON_RISOTTO = {
    question: 'Колко песто да сложа?',
    step: 1,
    servings: 2,
  };

  it('sends the agent the components with the counters from Готвене and their lines scaled to them, and keeps the counters', async () => {
    const recipe = await risotto();
    const sent = answering();

    const pending = await asked(recipe.id, {
      ...ON_RISOTTO,
      components: [10],
    });
    const done = await finished(pending);

    expect(pending.components).toEqual([10]);
    expect(done.components).toEqual([10]);
    expect(sent[0]?.input.recipe.components).toEqual([
      { name: 'Песто', servings: 5, shownServings: 10 },
    ]);
    expect(sent[0]?.input.recipe.ingredients).toEqual([
      { index: 0, name: 'ориз', quantity: 200, unit: 'g' },
      {
        index: 1,
        name: 'босилек пресен',
        quantity: 100,
        unit: 'g',
        component: 0,
      },
      { index: 2, name: 'зехтин', quantity: 10, unit: 'tbsp', component: 0 },
    ]);
  });

  it('takes a component without a counter at the one Готвене starts it with: whole batches for the servings', async () => {
    const recipe = await risotto();
    const sent = answering();

    const done = await finished(await asked(recipe.id, ON_RISOTTO));

    expect(done.components).toEqual([]);
    expect(sent[0]?.input.recipe.components).toEqual([
      { name: 'Песто', servings: 5, shownServings: 5 },
    ]);
    expect(sent[0]?.input.recipe.ingredients[1]?.quantity).toBe(50);
  });

  it('scales an applied change of a component’s line from the counter its question was asked at', async () => {
    const recipe = await risotto();
    answering({
      answer: 'Да, със сушен.',
      change: {
        ingredients: [
          {
            kind: 'replace',
            index: 1,
            ingredient: { name: 'сушен босилек', quantity: 20, unit: 'g' },
          },
        ],
        steps: [],
      },
    });
    const first = await finished(
      await asked(recipe.id, { ...ON_RISOTTO, components: [10] }),
    );
    openclaw.resetHandlers();
    const sent = answering();

    await finished(
      await asked(recipe.id, {
        ...ON_RISOTTO,
        components: [5],
        applied: [first.id],
      }),
    );

    expect(sent[0]?.input.recipe.ingredients[1]).toEqual({
      index: 1,
      name: 'сушен босилек',
      quantity: 10,
      unit: 'g',
      component: 0,
      changed: true,
    });
  });

  it('answers 400 for a counter under 1', async () => {
    const recipe = await risotto();

    const response = await ask(recipe.id, { ...ON_RISOTTO, components: [0] });

    expect(response.statusCode).toBe(400);
  });
});
