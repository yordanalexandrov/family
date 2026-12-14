import {
  type Ingredient,
  ingredientsResponseSchema,
  type RecipeInputBody,
  recipeResponseSchema,
  recipesResponseSchema,
  type ServerEvent,
} from '@family/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../test/app.js';
import { storedStepPhoto } from '../test/photos.js';
import { DANI, RECEPTURKO } from '../test/users.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp();
  await app.ready();
});

afterAll(() => app.close());

const headers = { 'x-acting-user': DANI.id };

/** A seed ingredient, looked up through the API. */
async function seedIngredient(name: string): Promise<Ingredient> {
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
  return found;
}

function recipeInput(
  overrides: Partial<RecipeInputBody> = {},
): RecipeInputBody {
  return {
    title: 'Печени картофи',
    servings: 4,
    steps: [
      { text: 'Нарежи картофите.' },
      { text: 'Печи 40 минути на 200 °C.' },
    ],
    tags: ['dinner'],
    preparation: [],
    ingredients: [],
    ...overrides,
  };
}

function createRecipe(payload: object) {
  return app.inject({ method: 'POST', url: '/api/recipes', headers, payload });
}

async function createdRecipe(payload: RecipeInputBody) {
  const response = await createRecipe(payload);
  expect(response.statusCode).toBe(201);
  return recipeResponseSchema.parse(response.json()).recipe;
}

function getRecipe(id: string) {
  return app.inject({ method: 'GET', url: `/api/recipes/${id}`, headers });
}

describe('POST /api/recipes', () => {
  it('creates a recipe with two ingredients and reads it back with their names, units and aisles', async () => {
    const potato = await seedIngredient('картоф');
    const salt = await seedIngredient('сол');

    const created = await createdRecipe(
      recipeInput({
        sourceUrl: 'https://recepti.example/pecheni-kartofi',
        prepMinutes: 50,
        nutritionPer100g: { kcal: 120, proteinG: 2, fatG: 5, carbsG: 17 },
        ingredients: [
          { ingredientId: potato.id, quantity: 1.5, unit: 'kg' },
          {
            ingredientId: salt.id,
            quantity: null,
            unit: 'pinch',
            note: 'морска',
          },
        ],
      }),
    );

    const response = await getRecipe(created.id);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      recipe: {
        id: created.id,
        title: 'Печени картофи',
        kind: 'dish',
        servings: 4,
        steps: [
          { text: 'Нарежи картофите.' },
          { text: 'Печи 40 минути на 200 °C.' },
        ],
        sourceUrl: 'https://recepti.example/pecheni-kartofi',
        prepMinutes: 50,
        tags: ['dinner'],
        nutritionPer100g: { kcal: 120, proteinG: 2, fatG: 5, carbsG: 17 },
        preparation: [],
        components: [],
        ingredients: [
          {
            ingredientId: potato.id,
            quantity: 1.5,
            unit: 'kg',
            component: null,
            ingredient: potato,
          },
          {
            ingredientId: salt.id,
            quantity: null,
            unit: 'pinch',
            note: 'морска',
            component: null,
            ingredient: salt,
          },
        ],
        linkedRecipes: [],
        yieldText: null,
        tips: null,
        sourceText: null,
        sourcePhotos: [],
        archivedAt: null,
        rating: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        openRevision: null,
      },
    });
    expect(created).toEqual(response.json().recipe);
  });

  it('answers 400 invalid_reference for an unknown ingredientId and creates nothing', async () => {
    const response = await createRecipe(
      recipeInput({
        ingredients: [
          {
            ingredientId: '99999999-9999-4999-8999-999999999999',
            quantity: 1,
            unit: 'pcs',
          },
        ],
      }),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: 'invalid_reference',
      message: expect.any(String),
    });
    expect(await listTitles('')).toEqual([]);
  });

  it('keeps the photo of a step', async () => {
    const photoId = await storedStepPhoto(app);

    const created = await createdRecipe(
      recipeInput({
        steps: [{ text: 'Нарежи картофите.', photoId }, { text: 'Печи.' }],
      }),
    );

    expect(created.steps).toEqual([
      { text: 'Нарежи картофите.', photoId },
      { text: 'Печи.' },
    ]);
  });

  it('answers 400 invalid_reference for a step with an unknown photo and creates nothing', async () => {
    const response = await createRecipe(
      recipeInput({
        steps: [
          {
            text: 'Нарежи картофите.',
            photoId: '99999999-9999-4999-8999-999999999999',
          },
        ],
      }),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    expect(await listTitles('')).toEqual([]);
  });

  it('keeps the preparation in its order and reads it back', async () => {
    const preparation: RecipeInputBody['preparation'] = [
      { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven', degrees: 200, fan: 'fan', rack: 'middle' },
      { kind: 'pan', text: 'намажи тавата' },
    ];

    const created = await createdRecipe(recipeInput({ preparation }));

    expect(created.preparation).toEqual(preparation);
    const read = recipeResponseSchema.parse(
      (await getRecipe(created.id)).json(),
    ).recipe;
    expect(read.preparation).toEqual(preparation);
  });

  it('a recipe sent without preparation (an older client) has an empty one', async () => {
    const { preparation: _none, ...withoutPreparation } = recipeInput();

    const response = await createRecipe(withoutPreparation);

    expect(response.statusCode).toBe(201);
    const { id } = recipeResponseSchema.parse(response.json()).recipe;
    expect(
      recipeResponseSchema.parse((await getRecipe(id)).json()).recipe
        .preparation,
    ).toEqual([]);
  });

  it('answers 400 validation_error for two ovens and creates nothing', async () => {
    const response = await createRecipe(
      recipeInput({
        preparation: [
          { kind: 'oven', degrees: 200, fan: 'fan' },
          { kind: 'oven', degrees: 180, fan: 'conventional' },
        ],
      }),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error' });
    expect(await listTitles('')).toEqual([]);
  });

  it('answers 400 validation_error for a recipe without steps', async () => {
    const response = await createRecipe(recipeInput({ steps: [] }));

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error' });
  });

  it('answers 400 validation_error for steps of text instead of step objects', async () => {
    const response = await createRecipe({
      ...recipeInput(),
      steps: ['Нарежи картофите.'],
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error' });
  });
});

async function listTitles(query: string) {
  const response = await app.inject({
    method: 'GET',
    url: `/api/recipes${query}`,
    headers,
  });
  expect(response.statusCode).toBe(200);
  return recipesResponseSchema
    .parse(response.json())
    .recipes.map((recipe) => recipe.title);
}

function archive(id: string, action: 'archive' | 'unarchive' = 'archive') {
  return app.inject({
    method: 'POST',
    url: `/api/recipes/${id}/${action}`,
    headers,
  });
}

describe('components (GLOSSARY: Компонент)', () => {
  /** A risotto for 1 with a pesto for 5: rice is a main line, basil and oil are the pesto's. */
  async function risottoInput() {
    const rice = await seedIngredient('ориз');
    const basil = await seedIngredient('босилек пресен');
    const oil = await seedIngredient('зехтин');
    return {
      ingredients: { rice, basil, oil },
      input: recipeInput({
        title: 'Ризото с песто',
        servings: 1,
        components: [{ name: 'Песто', servings: 5 }],
        ingredients: [
          { ingredientId: rice.id, quantity: 80, unit: 'g' },
          { ingredientId: basil.id, quantity: 50, unit: 'g', component: 0 },
          { ingredientId: oil.id, quantity: 100, unit: 'ml', component: 0 },
        ],
      }),
    };
  }

  it('saves the components with their lines and reads them back', async () => {
    const { ingredients, input } = await risottoInput();

    const created = await createdRecipe(input);
    const { recipe } = recipeResponseSchema.parse(
      (await getRecipe(created.id)).json(),
    );

    expect(recipe.components).toEqual([{ name: 'Песто', servings: 5 }]);
    expect(
      recipe.ingredients.map((line) => [line.ingredient.name, line.component]),
    ).toEqual([
      [ingredients.rice.name, null],
      [ingredients.basil.name, 0],
      [ingredients.oil.name, 0],
    ]);
    expect(created).toEqual(recipe);
  });

  it('a recipe sent without components (an older client) has none, all its lines main', async () => {
    const rice = await seedIngredient('ориз');

    const created = await createdRecipe(
      recipeInput({
        ingredients: [{ ingredientId: rice.id, quantity: 80, unit: 'g' }],
      }),
    );
    const { recipe } = recipeResponseSchema.parse(
      (await getRecipe(created.id)).json(),
    );

    expect(recipe.components).toEqual([]);
    expect(recipe.ingredients.map((line) => line.component)).toEqual([null]);
  });

  it('renames a component, adds a second one and moves a line into it', async () => {
    const { ingredients, input } = await risottoInput();
    const created = await createdRecipe(input);

    const response = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: {
        ...input,
        components: [
          { name: 'Песто от босилек', servings: 4 },
          { name: 'Олио', servings: 10 },
        ],
        ingredients: [
          { ingredientId: ingredients.rice.id, quantity: 80, unit: 'g' },
          {
            ingredientId: ingredients.basil.id,
            quantity: 50,
            unit: 'g',
            component: 0,
          },
          {
            ingredientId: ingredients.oil.id,
            quantity: 100,
            unit: 'ml',
            component: 1,
          },
        ],
      },
    });

    expect(response.statusCode).toBe(200);
    const { recipe } = recipeResponseSchema.parse(
      (await getRecipe(created.id)).json(),
    );
    expect(recipe.components).toEqual([
      { name: 'Песто от босилек', servings: 4 },
      { name: 'Олио', servings: 10 },
    ]);
    expect(recipe.ingredients.map((line) => line.component)).toEqual([
      null,
      0,
      1,
    ]);
  });

  it('removes a component: its lines are back with the main lines', async () => {
    const { input } = await risottoInput();
    const created = await createdRecipe(input);

    const response = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: {
        ...input,
        components: [],
        ingredients: input.ingredients.map(
          ({ component: _component, ...line }) => line,
        ),
      },
    });

    expect(response.statusCode).toBe(200);
    const { recipe } = recipeResponseSchema.parse(
      (await getRecipe(created.id)).json(),
    );
    expect(recipe.components).toEqual([]);
    expect(recipe.ingredients.map((line) => line.component)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it.each([
    [
      'a component without lines',
      { components: [{ name: 'Песто', servings: 5 }], lines: [null] },
    ],
    [
      'more than 3 components',
      {
        components: ['А', 'Б', 'В', 'Г'].map((name) => ({ name, servings: 2 })),
        lines: [0, 1, 2, 3],
      },
    ],
    [
      'a component for 0 servings',
      { components: [{ name: 'Песто', servings: 0 }], lines: [0] },
    ],
    [
      'a component without a name',
      { components: [{ name: ' ', servings: 5 }], lines: [0] },
    ],
    ['a line in a component that is not there', { components: [], lines: [0] }],
  ])(
    'answers 400 validation_error for %s and saves nothing',
    async (_, { components, lines }) => {
      const rice = await seedIngredient('ориз');

      const response = await createRecipe(
        recipeInput({
          components,
          ingredients: lines.map((component) => ({
            ingredientId: rice.id,
            quantity: 80,
            unit: 'g',
            component,
          })),
        }),
      );

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'validation_error' });
      const list = await app.inject({
        method: 'GET',
        url: '/api/recipes',
        headers,
      });
      expect(list.json().recipes).toEqual([]);
    },
  );
});

describe('kind (GLOSSARY: Вид на рецептата)', () => {
  const sauce = (overrides: Partial<RecipeInputBody> = {}) =>
    recipeInput({ title: 'Доматен сос', kind: 'sauce', ...overrides });

  function replace(id: string, payload: RecipeInputBody) {
    return app.inject({
      method: 'PUT',
      url: `/api/recipes/${id}`,
      headers,
      payload,
    });
  }

  it('a sauce keeps its kind, on its own and in the list, next to the dishes', async () => {
    const created = await createdRecipe(sauce());
    await createdRecipe(recipeInput());

    expect((await getRecipe(created.id)).json().recipe.kind).toBe('sauce');
    const list = await app.inject({ url: '/api/recipes', headers });
    const { recipes } = recipesResponseSchema.parse(list.json());
    expect(recipes.map(({ title, kind }) => [title, kind])).toEqual([
      ['Доматен сос', 'sauce'],
      ['Печени картофи', 'dish'],
    ]);
  });

  it('answers 400 validation_error for a kind outside the list', async () => {
    const response = await createRecipe({ ...recipeInput(), kind: 'dessert' });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('validation_error');
  });

  it('a PUT without kind (an older client) keeps the stored one', async () => {
    const created = await createdRecipe(sauce());

    const response = await replace(
      created.id,
      recipeInput({ title: 'Сос болонезе' }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json().recipe).toMatchObject({
      title: 'Сос болонезе',
      kind: 'sauce',
    });
  });

  it('only a dish keeps slot tags, by the kind after the save; the other tags stay', async () => {
    const tags: RecipeInputBody['tags'] = ['dinner', 'quick', 'lunch', 'batch'];
    const created = await createdRecipe(sauce({ tags }));
    expect(created.tags).toEqual(['quick', 'batch']);

    const withoutKind = await replace(created.id, recipeInput({ tags }));
    expect(withoutKind.json().recipe.tags).toEqual(['quick', 'batch']);

    const dish = await replace(created.id, recipeInput({ kind: 'dish', tags }));
    expect(dish.json().recipe).toMatchObject({ kind: 'dish', tags });

    const side = await replace(created.id, recipeInput({ kind: 'side', tags }));
    expect(side.json().recipe).toMatchObject({
      kind: 'side',
      tags: ['quick', 'batch'],
    });
  });
});

describe('yield and tips (GLOSSARY: Добив, Съвети)', () => {
  const YIELD = 'около 300 мл';
  const TIPS = 'До 4 дни в хладилник.\nСтава и за риба.';
  const written = { yieldText: YIELD, tips: TIPS };

  function replace(id: string, change: Partial<RecipeInputBody>) {
    return app.inject({
      method: 'PUT',
      url: `/api/recipes/${id}`,
      headers,
      payload: recipeInput(change),
    });
  }

  it('a recipe of any kind keeps them, trimmed, and the list does not carry them', async () => {
    const sauce = await createdRecipe(
      recipeInput({ kind: 'sauce', yieldText: ` ${YIELD} `, tips: TIPS }),
    );
    const dish = await createdRecipe(recipeInput(written));

    expect((await getRecipe(sauce.id)).json().recipe).toMatchObject(written);
    expect((await getRecipe(dish.id)).json().recipe).toMatchObject(written);
    const list = await app.inject({ url: '/api/recipes', headers });
    expect(list.json().recipes).toHaveLength(2);
    for (const row of list.json().recipes) {
      expect(row).not.toHaveProperty('yieldText');
      expect(row).not.toHaveProperty('tips');
    }
  });

  it('a PUT without them keeps the stored ones', async () => {
    const { id } = await createdRecipe(recipeInput(written));

    const response = await replace(id, { title: 'Картофи', servings: 8 });

    expect(response.statusCode).toBe(200);
    expect(response.json().recipe).toMatchObject({
      title: 'Картофи',
      servings: 8,
      ...written,
    });
  });

  it.each([
    ['null', null],
    ['an empty text', ''],
    ['a blank text', '  \n '],
  ])('%s removes each on its own', async (_, empty) => {
    const { id } = await createdRecipe(recipeInput(written));

    const withoutYield = await replace(id, { yieldText: empty });
    expect(withoutYield.json().recipe).toMatchObject({
      yieldText: null,
      tips: TIPS,
    });

    const withoutTips = await replace(id, { tips: empty });
    expect(withoutTips.json().recipe).toMatchObject({
      yieldText: null,
      tips: null,
    });
  });

  it.each([
    ['yieldText', 60],
    ['tips', 500],
  ])('%s is at most %i characters', async (field, max) => {
    const text = 'а'.repeat(max);
    const longest = await createRecipe({ ...recipeInput(), [field]: text });
    expect(longest.statusCode).toBe(201);
    expect(longest.json().recipe[field]).toBe(text);

    const longer = await createRecipe({
      ...recipeInput(),
      [field]: `${text}а`,
    });
    expect(longer.statusCode).toBe(400);
    expect(longer.json().error).toBe('validation_error');
  });
});

describe('linked recipes (GLOSSARY: Свързана рецепта, ADR-0019)', () => {
  const UNKNOWN = '99999999-9999-4999-8999-999999999999';

  /** The links of a recipe as they read back: title, kind and whether it is archived, in order. */
  async function readLinks(id: string) {
    const { recipe } = recipeResponseSchema.parse((await getRecipe(id)).json());
    return recipe.linkedRecipes;
  }

  function replace(id: string, payload: object) {
    return app.inject({
      method: 'PUT',
      url: `/api/recipes/${id}`,
      headers,
      payload,
    });
  }

  it('a recipe carries its linked recipes of any kind, in the order they were sent', async () => {
    const rice = await createdRecipe(
      recipeInput({ title: 'Ориз', kind: 'side' }),
    );
    const sauce = await createdRecipe(
      recipeInput({ title: 'Чимичури', kind: 'sauce' }),
    );
    const soup = await createdRecipe(recipeInput({ title: 'Супа' }));

    const created = await createdRecipe(
      recipeInput({
        title: 'Пиле',
        linkedRecipes: [{ id: sauce.id }, { id: soup.id }, { id: rice.id }],
      }),
    );

    const links = [
      { id: sauce.id, title: 'Чимичури', kind: 'sauce', archivedAt: null },
      { id: soup.id, title: 'Супа', kind: 'dish', archivedAt: null },
      { id: rice.id, title: 'Ориз', kind: 'side', archivedAt: null },
    ];
    expect(created.linkedRecipes).toEqual(links);
    expect(await readLinks(created.id)).toEqual(links);
    expect(await readLinks(sauce.id)).toEqual([]);
  });

  it('a PUT reorders, replaces and with [] removes them', async () => {
    const rice = await createdRecipe(recipeInput({ title: 'Ориз' }));
    const sauce = await createdRecipe(recipeInput({ title: 'Чимичури' }));
    const main = await createdRecipe(
      recipeInput({ linkedRecipes: [{ id: rice.id }, { id: sauce.id }] }),
    );

    // The links of a fetched recipe go back as they are.
    const reordered = await replace(
      main.id,
      recipeInput({ linkedRecipes: main.linkedRecipes.toReversed() }),
    );

    expect(reordered.statusCode).toBe(200);
    expect((await readLinks(main.id)).map((link) => link.title)).toEqual([
      'Чимичури',
      'Ориз',
    ]);

    await replace(main.id, recipeInput({ linkedRecipes: [] }));

    expect(await readLinks(main.id)).toEqual([]);
  });

  it('a PUT without them (an older client) keeps the stored ones', async () => {
    const rice = await createdRecipe(recipeInput({ title: 'Ориз' }));
    const main = await createdRecipe(
      recipeInput({ linkedRecipes: [{ id: rice.id }] }),
    );

    // The whole body of a client from before the linked recipes.
    const response = await replace(main.id, {
      title: 'Ново заглавие',
      kind: 'dish',
      servings: 2,
      yieldText: null,
      tips: null,
      steps: [{ text: 'Печи.' }],
      tags: ['dinner'],
      preparation: [],
      components: [],
      ingredients: [],
    });

    expect(response.statusCode).toBe(200);
    const { recipe } = recipeResponseSchema.parse(response.json());
    expect(recipe.title).toBe('Ново заглавие');
    expect(recipe.linkedRecipes.map((link) => link.id)).toEqual([rice.id]);
  });

  it('two recipes may link each other, also when both are saved at once', async () => {
    const a = await createdRecipe(recipeInput({ title: 'А' }));
    const b = await createdRecipe(recipeInput({ title: 'Б' }));

    const responses = await Promise.all([
      replace(a.id, recipeInput({ title: 'А', linkedRecipes: [{ id: b.id }] })),
      replace(b.id, recipeInput({ title: 'Б', linkedRecipes: [{ id: a.id }] })),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200,
    ]);
    expect((await readLinks(a.id)).map((link) => link.title)).toEqual(['Б']);
    expect((await readLinks(b.id)).map((link) => link.title)).toEqual(['А']);
  });

  it('an archived linked recipe stays linked, marked archived', async () => {
    const rice = await createdRecipe(recipeInput({ title: 'Ориз' }));
    const main = await createdRecipe(
      recipeInput({ linkedRecipes: [{ id: rice.id }] }),
    );

    await archive(rice.id);

    const links = await readLinks(main.id);
    expect(links).toEqual([
      {
        id: rice.id,
        title: 'Ориз',
        kind: 'dish',
        archivedAt: expect.any(String),
      },
    ]);
    const saved = await replace(main.id, recipeInput({ linkedRecipes: links }));
    expect(saved.statusCode).toBe(200);
    expect(await readLinks(main.id)).toEqual(links);
  });

  it('answers 400 invalid_reference for an unknown recipe and changes nothing', async () => {
    const rice = await createdRecipe(recipeInput({ title: 'Ориз' }));
    const main = await createdRecipe(
      recipeInput({ linkedRecipes: [{ id: rice.id }] }),
    );
    const unknown = recipeInput({
      title: 'Друга',
      linkedRecipes: [{ id: UNKNOWN }],
    });

    for (const response of [
      await createRecipe(unknown),
      await replace(main.id, unknown),
    ]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    }
    expect(await listTitles('')).toEqual(['Ориз', 'Печени картофи']);
    expect((await readLinks(main.id)).map((link) => link.id)).toEqual([
      rice.id,
    ]);
  });

  it('answers 400 invalid_reference for a link to itself', async () => {
    const main = await createdRecipe(recipeInput());

    const response = await replace(
      main.id,
      recipeInput({ linkedRecipes: [{ id: main.id }] }),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    expect(await readLinks(main.id)).toEqual([]);
  });

  it('takes five, but answers 400 validation_error for a sixth or a repeated one', async () => {
    const ids: { id: string }[] = [];
    for (const title of ['1', '2', '3', '4', '5', '6']) {
      const { id } = await createdRecipe(recipeInput({ title }));
      ids.push({ id });
    }
    const [first] = ids;

    const five = await createdRecipe(
      recipeInput({ linkedRecipes: ids.slice(0, 5) }),
    );
    expect(five.linkedRecipes).toHaveLength(5);

    for (const linkedRecipes of [ids, [first, first]]) {
      for (const response of [
        await createRecipe({ ...recipeInput(), linkedRecipes }),
        await replace(five.id, { ...recipeInput(), linkedRecipes }),
      ]) {
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: 'validation_error' });
      }
    }
    expect(await readLinks(five.id)).toHaveLength(5);
  });
});

describe('GET /api/recipes', () => {
  it('lists summaries ordered by title', async () => {
    const created = await createdRecipe(
      recipeInput({ title: 'Таратор', prepMinutes: 10, tags: ['lunch'] }),
    );
    await createdRecipe(recipeInput({ title: 'Боб чорба' }));

    const response = await app.inject({
      method: 'GET',
      url: '/api/recipes',
      headers,
    });

    expect(response.json().recipes).toEqual([
      expect.objectContaining({ title: 'Боб чорба' }),
      {
        id: created.id,
        title: 'Таратор',
        kind: 'dish',
        servings: 4,
        prepMinutes: 10,
        tags: ['lunch'],
        archivedAt: null,
        rating: null,
        openRevision: null,
      },
    ]);
  });

  it('sort=rating lists the best rated first and the unrated last, by title within a rating', async () => {
    const rated = async (title: string, rating: number | null) => {
      const created = await createdRecipe(recipeInput({ title }));
      if (rating !== null) {
        await rate(created.id, rating);
      }
    };
    await rated('Боб чорба', null);
    await rated('Мусака', 3);
    await rated('Таратор', 5);
    await rated('Гювеч', 3);

    const response = await app.inject({
      method: 'GET',
      url: '/api/recipes?sort=rating',
      headers,
    });

    expect(
      recipesResponseSchema
        .parse(response.json())
        .recipes.map((recipe) => [recipe.title, recipe.rating]),
    ).toEqual([
      ['Таратор', 5],
      ['Гювеч', 3],
      ['Мусака', 3],
      ['Боб чорба', null],
    ]);
  });

  it('finds recipes whose title contains q, ignoring case', async () => {
    await createdRecipe(recipeInput({ title: 'Пилешка супа' }));
    await createdRecipe(recipeInput({ title: 'Пиле с ориз' }));
    await createdRecipe(recipeInput({ title: 'Мусака' }));

    expect(await listTitles(`?q=${encodeURIComponent('ПИЛЕ')}`)).toEqual([
      'Пиле с ориз',
      'Пилешка супа',
    ]);
  });

  it('keeps only recipes with the given tag', async () => {
    await createdRecipe(recipeInput({ title: 'Мюсли', tags: ['breakfast'] }));
    await createdRecipe(
      recipeInput({ title: 'Палачинки', tags: ['breakfast', 'kid_friendly'] }),
    );
    await createdRecipe(recipeInput({ title: 'Мусака', tags: ['dinner'] }));

    expect(await listTitles('?tag=kid_friendly')).toEqual(['Палачинки']);
    expect(await listTitles('?tag=breakfast')).toEqual(['Мюсли', 'Палачинки']);
  });

  it('several tags: any of the slots and all of the other tags', async () => {
    await createdRecipe(
      recipeInput({ title: 'Леща', tags: ['lunch', 'kid_friendly'] }),
    );
    await createdRecipe(
      recipeInput({ title: 'Мусака', tags: ['dinner', 'kid_friendly'] }),
    );
    await createdRecipe(recipeInput({ title: 'Таратор', tags: ['lunch'] }));
    await createdRecipe(
      recipeInput({ title: 'Мюсли', tags: ['breakfast', 'kid_friendly'] }),
    );
    await createdRecipe(
      recipeInput({
        title: 'Кюфтета',
        tags: ['dinner', 'kid_friendly', 'batch'],
      }),
    );

    expect(await listTitles('?tag=lunch&tag=dinner')).toEqual([
      'Кюфтета',
      'Леща',
      'Мусака',
      'Таратор',
    ]);
    expect(await listTitles('?tag=lunch&tag=dinner&tag=kid_friendly')).toEqual([
      'Кюфтета',
      'Леща',
      'Мусака',
    ]);
    expect(await listTitles('?tag=kid_friendly&tag=batch')).toEqual([
      'Кюфтета',
    ]);
  });

  it('keeps recipes whose prep time is in any of the intervals', async () => {
    await createdRecipe(recipeInput({ title: 'Таратор', prepMinutes: 15 }));
    await createdRecipe(recipeInput({ title: 'Омлет', prepMinutes: 16 }));
    await createdRecipe(recipeInput({ title: 'Леща', prepMinutes: 40 }));
    await createdRecipe(recipeInput({ title: 'Мусака', prepMinutes: 90 }));
    await createdRecipe(recipeInput({ title: 'Без време' }));

    expect(await listTitles('?time=0-15')).toEqual(['Таратор']);
    expect(await listTitles('?time=0-15&time=30-45')).toEqual([
      'Леща',
      'Таратор',
    ]);
    expect(await listTitles('?time=60%2B')).toEqual(['Мусака']);
    const invalid = await app.inject({
      method: 'GET',
      url: '/api/recipes?time=10-20',
      headers,
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('keeps recipes of any of the given kinds', async () => {
    await createdRecipe(recipeInput({ title: 'Мусака' }));
    await createdRecipe(recipeInput({ title: 'Песто', kind: 'sauce' }));
    await createdRecipe(recipeInput({ title: 'Чимичури', kind: 'marinade' }));

    expect(await listTitles('?kind=sauce')).toEqual(['Песто']);
    expect(await listTitles('?kind=sauce&kind=marinade')).toEqual([
      'Песто',
      'Чимичури',
    ]);
    expect(await listTitles('?kind=side')).toEqual([]);
    expect(await listTitles('')).toEqual(['Мусака', 'Песто', 'Чимичури']);
  });

  it('combines the kind with the search, the tags, the time, the archived ones and the order', async () => {
    const sauce = (overrides: Partial<RecipeInputBody>) =>
      createdRecipe(
        recipeInput({
          kind: 'sauce',
          tags: ['quick'],
          prepMinutes: 10,
          ...overrides,
        }),
      );
    await sauce({ title: 'Сос айоли' });
    await sauce({ title: 'Сос бешамел' });
    const archived = await sauce({ title: 'Сос винегрет' });
    await sauce({ title: 'Песто' });
    await sauce({ title: 'Сос без таг', tags: [] });
    await sauce({ title: 'Сос рагу', prepMinutes: 90 });
    await sauce({ title: 'Сос за спагети', kind: 'dish' });
    expect((await archive(archived.id)).statusCode).toBe(200);
    const rated = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${archived.id}/rating`,
      headers,
      payload: { rating: 5 },
    });
    expect(rated.statusCode).toBe(200);

    const filters = `?kind=sauce&kind=marinade&tag=quick&time=0-15&q=${encodeURIComponent('сос')}`;
    expect(await listTitles(filters)).toEqual(['Сос айоли', 'Сос бешамел']);
    expect(
      await listTitles(`${filters}&includeArchived=true&sort=rating`),
    ).toEqual(['Сос винегрет', 'Сос айоли', 'Сос бешамел']);
  });

  it('answers 400 validation_error for an unknown kind', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/recipes?kind=sauce&kind=soup',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error' });
  });

  it('hides archived recipes unless includeArchived=true', async () => {
    const old = await createdRecipe(recipeInput({ title: 'Стара рецепта' }));
    await createdRecipe(recipeInput({ title: 'Нова рецепта' }));
    expect((await archive(old.id)).statusCode).toBe(200);

    expect(await listTitles('')).toEqual(['Нова рецепта']);
    expect(await listTitles('?includeArchived=false')).toEqual([
      'Нова рецепта',
    ]);
    expect(await listTitles('?includeArchived=true')).toEqual([
      'Нова рецепта',
      'Стара рецепта',
    ]);
  });
});

describe('GET /api/recipes/:id', () => {
  it('answers 404 not_found for an unknown id', async () => {
    const response = await getRecipe('99999999-9999-4999-8999-999999999999');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: 'not_found',
      message: 'Няма такава рецепта',
    });
  });

  it('opens a recipe without an acting user (kiosk), but refuses to change it', async () => {
    const recipe = await createdRecipe(recipeInput({ title: 'Мусака' }));

    const read = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
    });
    const change = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${recipe.id}`,
      payload: recipeInput({ title: 'Мусака с тиквички' }),
    });

    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ recipe });
    expect(change.statusCode).toBe(400);
    expect(change.json()).toMatchObject({ error: 'missing_acting_user' });
  });

  it('lists and searches the registry without an acting user (kiosk), but refuses to create', async () => {
    await createdRecipe(recipeInput({ title: 'Мусака' }));
    await createdRecipe(recipeInput({ title: 'Пиле с ориз' }));

    const list = await app.inject({
      method: 'GET',
      url: `/api/recipes?q=${encodeURIComponent('мус')}`,
    });
    const create = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      payload: recipeInput({ title: 'Боб' }),
    });

    expect(list.statusCode).toBe(200);
    expect(list.json().recipes.map((r: { title: string }) => r.title)).toEqual([
      'Мусака',
    ]);
    expect(create.statusCode).toBe(400);
    expect(create.json()).toMatchObject({ error: 'missing_acting_user' });
  });
});

describe('PUT /api/recipes/:id', () => {
  it('replaces the recipe and its whole ingredient list', async () => {
    const potato = await seedIngredient('картоф');
    const salt = await seedIngredient('сол');
    const onion = await seedIngredient('лук');
    const created = await createdRecipe(
      recipeInput({
        prepMinutes: 50,
        ingredients: [
          { ingredientId: potato.id, quantity: 1, unit: 'kg' },
          { ingredientId: salt.id, quantity: null, unit: 'pinch' },
        ],
      }),
    );

    const response = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: recipeInput({
        title: 'Картофи с лук',
        servings: 2,
        ingredients: [
          { ingredientId: onion.id, quantity: 2, unit: 'pcs', note: 'червен' },
          { ingredientId: potato.id, quantity: 500, unit: 'g' },
        ],
      }),
    });

    expect(response.statusCode).toBe(200);
    const { recipe } = recipeResponseSchema.parse(response.json());
    expect(recipe).toMatchObject({
      id: created.id,
      title: 'Картофи с лук',
      servings: 2,
      createdAt: created.createdAt,
    });
    expect(recipe.prepMinutes).toBeUndefined();
    expect(recipe.ingredients).toEqual([
      {
        ingredientId: onion.id,
        quantity: 2,
        unit: 'pcs',
        note: 'червен',
        component: null,
        ingredient: onion,
      },
      {
        ingredientId: potato.id,
        quantity: 500,
        unit: 'g',
        component: null,
        ingredient: potato,
      },
    ]);
    expect((await getRecipe(created.id)).json()).toEqual({ recipe });
  });

  it('changes and clears the preparation', async () => {
    const created = await createdRecipe(
      recipeInput({
        preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
      }),
    );
    const put = async (preparation: RecipeInputBody['preparation']) => {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/recipes/${created.id}`,
        headers,
        payload: recipeInput({ preparation }),
      });
      expect(response.statusCode).toBe(200);
      return recipeResponseSchema.parse(response.json()).recipe.preparation;
    };

    const changed: RecipeInputBody['preparation'] = [
      { kind: 'fridge', text: 'извади маслото', minutesBefore: 60 },
      { kind: 'oven', degrees: 180, fan: 'conventional', rack: 'low' },
    ];
    expect(await put(changed)).toEqual(changed);
    expect(await put([])).toEqual([]);
    expect(
      recipeResponseSchema.parse((await getRecipe(created.id)).json()).recipe
        .preparation,
    ).toEqual([]);
  });

  it('sets, changes and clears the appliance the recipe is for', async () => {
    const created = await createdRecipe(
      recipeInput({ appliance: 'air fryer (Cosori CAF-R121-KEU)' }),
    );
    expect(created.appliance).toBe('air fryer (Cosori CAF-R121-KEU)');

    const replace = (payload: object) =>
      app.inject({
        method: 'PUT',
        url: `/api/recipes/${created.id}`,
        headers,
        payload,
      });

    const changed = await replace(recipeInput({ appliance: 'sous vide' }));
    expect(changed.json().recipe.appliance).toBe('sous vide');

    const cleared = await replace(recipeInput());
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().recipe).not.toHaveProperty('appliance');
    expect((await getRecipe(created.id)).json().recipe).not.toHaveProperty(
      'appliance',
    );
  });

  it('keeps an appliance that is turned off, and refuses one the household does not have', async () => {
    const created = await createdRecipe(
      recipeInput({ appliance: 'sous vide' }),
    );
    const { appliances } = (
      await app.inject({ method: 'GET', url: '/api/appliances', headers })
    ).json() as { appliances: { id: string; name: string }[] };
    const sousVide = appliances.find(({ name }) => name === 'sous vide');
    const off = await app.inject({
      method: 'PUT',
      url: `/api/appliances/${sousVide?.id}`,
      headers,
      payload: { enabled: false },
    });
    expect(off.statusCode).toBe(200);

    const replace = (appliance: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/recipes/${created.id}`,
        headers,
        payload: recipeInput({ appliance }),
      });

    const kept = await replace('Sous Vide');
    expect(kept.statusCode).toBe(200);
    expect(kept.json().recipe.appliance).toBe('sous vide');

    const unknown = [
      await replace('хлебопекарна'),
      await app.inject({
        method: 'POST',
        url: '/api/recipes',
        headers,
        payload: recipeInput({ appliance: 'хлебопекарна' }),
      }),
    ];
    for (const response of unknown) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: 'invalid_reference',
        message: expect.stringContaining('Няма уред „хлебопекарна“'),
      });
    }
    expect((await getRecipe(created.id)).json().recipe.appliance).toBe(
      'sous vide',
    );
  });

  it('answers 400 invalid_reference for an unknown ingredientId and keeps the recipe as it was', async () => {
    const potato = await seedIngredient('картоф');
    const created = await createdRecipe(
      recipeInput({
        ingredients: [{ ingredientId: potato.id, quantity: 1, unit: 'kg' }],
      }),
    );

    const response = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: recipeInput({
        title: 'Друго',
        ingredients: [
          {
            ingredientId: '99999999-9999-4999-8999-999999999999',
            quantity: 1,
            unit: 'pcs',
          },
        ],
      }),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    expect((await getRecipe(created.id)).json()).toEqual({ recipe: created });
  });

  it('answers 400 invalid_reference for a step with an unknown photo and keeps the recipe as it was', async () => {
    const created = await createdRecipe(recipeInput());

    const response = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: recipeInput({
        steps: [
          { text: 'Друго.', photoId: '99999999-9999-4999-8999-999999999999' },
        ],
      }),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_reference' });
    expect((await getRecipe(created.id)).json()).toEqual({ recipe: created });
  });

  it('answers 400 validation_error for a new source text or new source photos (GLOSSARY: Източник на рецепта)', async () => {
    const created = await createdRecipe(recipeInput());

    for (const source of [
      { sourceText: 'Печени картофи…' },
      { sourcePhotos: ['77777777-7777-4777-8777-777777777777'] },
    ]) {
      const replaced = await app.inject({
        method: 'PUT',
        url: `/api/recipes/${created.id}`,
        headers,
        payload: recipeInput(source as object),
      });
      expect(replaced.statusCode).toBe(400);
      expect(replaced.json()).toMatchObject({ error: 'validation_error' });
      expect(
        (await createRecipe(recipeInput(source as object))).statusCode,
      ).toBe(400);
    }
    expect((await getRecipe(created.id)).json().recipe).toMatchObject({
      sourceText: null,
      sourcePhotos: [],
    });
  });

  it('answers 404 not_found for an unknown id', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/recipes/99999999-9999-4999-8999-999999999999',
      headers,
      payload: recipeInput(),
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });
});

function rate(id: string, rating: unknown) {
  return app.inject({
    method: 'PUT',
    url: `/api/recipes/${id}/rating`,
    headers,
    payload: { rating },
  });
}

function unrate(id: string) {
  return app.inject({
    method: 'DELETE',
    url: `/api/recipes/${id}/rating`,
    headers,
  });
}

/** The signals published while `act` runs. */
async function signalsOf(act: () => Promise<unknown>): Promise<ServerEvent[]> {
  const signals: ServerEvent[] = [];
  const unsubscribe = app.events.subscribe((event) => signals.push(event));
  try {
    await act();
  } finally {
    unsubscribe();
  }
  return signals;
}

describe('PUT and DELETE /api/recipes/:id/rating', () => {
  it('rates a recipe, changes the rating and takes it back, answering the updated recipe', async () => {
    const created = await createdRecipe(recipeInput());

    const first = await rate(created.id, 4);
    expect(first.statusCode).toBe(200);
    expect(recipeResponseSchema.parse(first.json()).recipe).toEqual({
      ...created,
      rating: 4,
    });

    const changed = await rate(created.id, 2);
    expect(changed.json().recipe.rating).toBe(2);
    expect((await getRecipe(created.id)).json().recipe.rating).toBe(2);

    const removed = await unrate(created.id);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().recipe.rating).toBeNull();
    expect((await getRecipe(created.id)).json().recipe.rating).toBeNull();
  });

  it('rates and unrates without an acting user, as the kiosk at „Готово“ in Готвене', async () => {
    const created = await createdRecipe(recipeInput());

    const rated = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}/rating`,
      payload: { rating: 5 },
    });
    expect(rated.statusCode).toBe(200);
    expect(rated.json().recipe.rating).toBe(5);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/recipes/${created.id}/rating`,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().recipe.rating).toBeNull();
  });

  it('keeps the rating when the recipe is replaced', async () => {
    const created = await createdRecipe(recipeInput());
    await rate(created.id, 5);

    const replaced = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${created.id}`,
      headers,
      payload: recipeInput({ title: 'Картофи на фурна' }),
    });

    expect(replaced.json().recipe.rating).toBe(5);
  });

  it('rates an archived recipe', async () => {
    const created = await createdRecipe(recipeInput());
    await archive(created.id);

    const response = await rate(created.id, 3);

    expect(response.statusCode).toBe(200);
    expect(response.json().recipe).toMatchObject({
      rating: 3,
      archivedAt: expect.any(String),
    });
  });

  it.each([0, 6, 3.5, '4', null])(
    'answers 400 validation_error for rating %j and keeps the rating',
    async (rating) => {
      const created = await createdRecipe(recipeInput());
      await rate(created.id, 4);

      const response = await rate(created.id, rating);

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'validation_error' });
      expect((await getRecipe(created.id)).json().recipe.rating).toBe(4);
    },
  );

  it('answers 404 not_found for an unknown id', async () => {
    const id = '99999999-9999-4999-8999-999999999999';

    expect((await rate(id, 3)).statusCode).toBe(404);
    expect((await unrate(id)).statusCode).toBe(404);
  });

  it('signals no menu.changed: a rating is not a change to the menu', async () => {
    const created = await createdRecipe(recipeInput());

    const signals = await signalsOf(async () => {
      await rate(created.id, 5);
      await unrate(created.id);
    });

    expect(signals).toEqual([]);
  });
});

describe('Рецептурко (ADR-0014)', () => {
  it('creates, replaces, rates and archives a recipe', async () => {
    const as = { 'x-acting-user': RECEPTURKO.id };
    const potato = await seedIngredient('картоф');
    const input = recipeInput({
      ingredients: [{ ingredientId: potato.id, quantity: 1, unit: 'kg' }],
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      headers: as,
      payload: input,
    });
    expect(created.statusCode).toBe(201);
    const { id } = recipeResponseSchema.parse(created.json()).recipe;

    const replaced = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${id}`,
      headers: as,
      payload: { ...input, title: 'Картофи на фурна' },
    });
    const rated = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${id}/rating`,
      headers: as,
      payload: { rating: 4 },
    });
    const archived = await app.inject({
      method: 'POST',
      url: `/api/recipes/${id}/archive`,
      headers: as,
    });

    expect(replaced.statusCode).toBe(200);
    expect(rated.statusCode).toBe(200);
    expect(archived.statusCode).toBe(200);
    expect(recipeResponseSchema.parse(archived.json()).recipe).toMatchObject({
      title: 'Картофи на фурна',
      rating: 4,
      archivedAt: expect.any(String),
    });
  });
});

describe('POST /api/recipes/:id/archive and /unarchive', () => {
  it('archives a recipe and brings it back', async () => {
    const created = await createdRecipe(recipeInput());

    const archived = await archive(created.id);
    expect(archived.statusCode).toBe(200);
    const { recipe } = recipeResponseSchema.parse(archived.json());
    expect(recipe.archivedAt).toEqual(expect.any(String));
    expect((await getRecipe(created.id)).json()).toEqual({ recipe });

    const restored = await archive(created.id, 'unarchive');
    expect(restored.statusCode).toBe(200);
    expect(restored.json().recipe.archivedAt).toBeNull();
    expect(await listTitles('')).toEqual(['Печени картофи']);
  });

  it('keeps the first archive date when archived twice', async () => {
    const created = await createdRecipe(recipeInput());
    const first = (await archive(created.id)).json().recipe;

    const second = await archive(created.id);

    expect(second.json().recipe.archivedAt).toBe(first.archivedAt);
  });

  it('answers 404 not_found for an unknown id', async () => {
    const response = await archive('99999999-9999-4999-8999-999999999999');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });
});
