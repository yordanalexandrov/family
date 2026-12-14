import {
  type Ingredient,
  ingredientsResponseSchema,
  type Recipe,
  type RecipeInputBody,
  recipeResponseSchema,
} from '@family/shared';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { callTool, connectChat, readTool } from '../../test/mcp.js';
import { storedStepPhoto } from '../../test/photos.js';
import { DANI } from '../../test/users.js';

let app: FastifyInstance;
let chat: Client;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  await app.ready();
});

beforeEach(async () => {
  chat = await connectChat(app);
});

afterAll(() => app.close());

const headers = { 'x-acting-user': DANI.id };

/** A line of the seed ingredient `name`, 100 g of it. */
async function line(name: string, component: number | null = null) {
  const response = await app.inject({
    method: 'GET',
    url: `/api/ingredients?q=${encodeURIComponent(name)}`,
    headers,
  });
  const found: Ingredient | undefined = ingredientsResponseSchema
    .parse(response.json())
    .ingredients.find((ingredient) => ingredient.name === name);
  if (!found) {
    throw new Error(`no seed ingredient ${name}`);
  }
  return {
    ingredientId: found.id,
    quantity: 100,
    unit: 'g' as const,
    component,
  };
}

/** A recipe stored through the form's route. */
async function stored(input: Partial<RecipeInputBody>): Promise<Recipe> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/recipes',
    headers,
    payload: {
      title: 'Рецепта',
      servings: 4,
      steps: [{ text: 'Сготви.' }],
      tags: [],
      ingredients: [],
      ...input,
    },
  });
  expect(response.statusCode).toBe(201);
  return recipeResponseSchema.parse(response.json()).recipe;
}

async function act(
  recipe: Recipe,
  method: 'POST' | 'PUT',
  path: string,
  payload?: object,
): Promise<Recipe> {
  const response = await app.inject({
    method,
    url: `/api/recipes/${recipe.id}/${path}`,
    headers,
    ...(payload ? { payload } : {}),
  });
  expect(response.statusCode).toBe(200);
  return recipeResponseSchema.parse(response.json()).recipe;
}

/** The titles `search_recipes` finds, in its order. */
async function titles(args: Record<string, unknown>): Promise<string[]> {
  const { recipes } = await readTool<{ recipes: { title: string }[] }>(
    chat,
    'search_recipes',
    args,
  );
  return recipes.map(({ title }) => title);
}

describe('search_recipes', () => {
  it('finds by a part of the title and gives what is needed to choose', async () => {
    const recipe = await stored({
      title: 'Тиквички с ориз',
      servings: 3,
      prepMinutes: 35,
      tags: ['dinner', 'quick'],
    });
    await act(recipe, 'PUT', 'rating', { rating: 4 });
    await stored({ title: 'Мусака' });

    expect(
      await readTool(chat, 'search_recipes', { title: 'тиквички' }),
    ).toEqual({
      recipes: [
        {
          id: recipe.id,
          title: 'Тиквички с ориз',
          kind: 'dish',
          servings: 3,
          prepMinutes: 35,
          tags: ['dinner', 'quick'],
          rating: 4,
          archived: false,
        },
      ],
    });
  });

  it('finds the recipes with all the given products, also those in a component', async () => {
    await stored({
      title: 'Пържени тиквички',
      ingredients: [await line('тиквичка')],
    });
    await stored({
      title: 'Тиквички с песто',
      ingredients: [await line('тиквичка'), await line('сирене', 0)],
      components: [{ name: 'Песто', servings: 2 }],
    });
    await stored({ title: 'Баница', ingredients: [await line('сирене')] });

    expect(await titles({ ingredients: ['тиквичка'] })).toEqual([
      'Пържени тиквички',
      'Тиквички с песто',
    ]);
    expect(await titles({ ingredients: [' Тиквичка', 'сирене'] })).toEqual([
      'Тиквички с песто',
    ]);
  });

  it('refuses unknown products all at once, each with the closest names', async () => {
    const { refused, text } = await callTool(chat, 'search_recipes', {
      ingredients: ['тиквички', 'сирене', 'кромид лук', 'ксантан'],
    });

    expect(refused).toBe(true);
    expect(text).toMatch(/^- „тиквички“: .*„тиквичка“/m);
    expect(text).toMatch(/^- „кромид лук“: .*„лук“/m);
    expect(text).toMatch(/^- „ксантан“: няма близки/m);
    expect(text).not.toContain('- „сирене“');
  });

  it('keeps only what matches every filter', async () => {
    const ingredients = [await line('тиквичка')];
    const match = {
      title: 'Салата с тиквички',
      kind: 'side',
      prepMinutes: 10,
      tags: ['quick'],
      ingredients,
    } satisfies Partial<RecipeInputBody>;
    await stored(match);
    await stored({ ...match, title: 'Тиквички на тиган' });
    await stored({ ...match, title: 'Салата с домати', ingredients: [] });
    await stored({ ...match, title: 'Салата като ястие', kind: 'dish' });
    await stored({ ...match, title: 'Салата без таг', tags: [] });
    await stored({ ...match, title: 'Салата за час', prepMinutes: 60 });

    expect(
      await titles({
        title: 'салата',
        ingredients: ['тиквичка'],
        kinds: ['side', 'sauce'],
        tags: ['quick'],
        times: ['0-15', '15-30'],
      }),
    ).toEqual(['Салата с тиквички']);
  });

  it('leaves the archived out unless asked for them, also by product', async () => {
    const ingredients = [await line('тиквичка')];
    await stored({ title: 'Активна', ingredients });
    await act(
      await stored({ title: 'Архивирана', ingredients }),
      'POST',
      'archive',
    );

    expect(await titles({ ingredients: ['тиквичка'] })).toEqual(['Активна']);
    expect(
      await readTool(chat, 'search_recipes', {
        ingredients: ['тиквичка'],
        includeArchived: true,
      }),
    ).toMatchObject({
      recipes: [
        { title: 'Активна', archived: false },
        { title: 'Архивирана', archived: true },
      ],
    });
  });
});

describe('get_recipe', () => {
  it('gives the whole recipe, its lines by product and component name', async () => {
    const photoId = await storedStepPhoto(app);
    await readTool(chat, 'add_appliance', { name: 'Грил' });
    const sauce = await stored({ title: 'Чеснов сос', kind: 'sauce' });
    const recipe = await stored({
      title: 'Тиквички с песто',
      kind: 'dish',
      servings: 2,
      yieldText: 'една тава',
      tips: 'Пази се 2 дни.',
      prepMinutes: 40,
      tags: ['dinner'],
      appliance: 'Грил',
      sourceUrl: 'https://recepti.example/tikvichki',
      nutritionPer100g: { kcal: 90, proteinG: 3, fatG: 6, carbsG: 5 },
      preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
      components: [{ name: 'Песто', servings: 5 }],
      ingredients: [
        { ...(await line('тиквичка')), note: 'млади' },
        { ...(await line('сол')), quantity: null, unit: 'pinch' },
        await line('сирене', 0),
      ],
      steps: [{ text: 'Нарежи.' }, { text: 'Изпечи.', photoId }],
      linkedRecipes: [{ id: sauce.id }],
    });

    expect(await readTool(chat, 'get_recipe', { recipeId: recipe.id })).toEqual(
      {
        recipe: {
          id: recipe.id,
          updatedAt: recipe.updatedAt,
          archived: false,
          rating: null,
          title: 'Тиквички с песто',
          kind: 'dish',
          servings: 2,
          yieldText: 'една тава',
          tips: 'Пази се 2 дни.',
          prepMinutes: 40,
          tags: ['dinner'],
          appliance: 'Грил',
          sourceUrl: 'https://recepti.example/tikvichki',
          nutritionPer100g: { kcal: 90, proteinG: 3, fatG: 6, carbsG: 5 },
          preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
          components: [{ name: 'Песто', servings: 5 }],
          ingredients: [
            {
              name: 'тиквичка',
              quantity: 100,
              unit: 'g',
              note: 'млади',
              component: null,
            },
            { name: 'сол', quantity: null, unit: 'pinch', component: null },
            { name: 'сирене', quantity: 100, unit: 'g', component: 'Песто' },
          ],
          steps: [{ text: 'Нарежи.' }, { text: 'Изпечи.', photoId }],
          linkedRecipes: [
            {
              id: sauce.id,
              title: 'Чеснов сос',
              kind: 'sauce',
              archived: false,
            },
          ],
        },
      },
    );
  });

  it('says what a recipe does not have with null', async () => {
    const { id } = await stored({ title: 'Филия' });

    expect(await readTool(chat, 'get_recipe', { recipeId: id })).toMatchObject({
      recipe: {
        yieldText: null,
        tips: null,
        prepMinutes: null,
        appliance: null,
        sourceUrl: null,
        nutritionPer100g: null,
      },
    });
  });

  it('tells apart two components with the same name', async () => {
    const { id } = await stored({
      components: [
        { name: 'Крем', servings: 2 },
        { name: 'крем', servings: 6 },
      ],
      ingredients: [await line('прясно мляко', 0), await line('сметана', 1)],
    });

    expect(await readTool(chat, 'get_recipe', { recipeId: id })).toMatchObject({
      recipe: {
        components: [
          { name: 'Крем', servings: 2 },
          { name: 'крем (2)', servings: 6 },
        ],
        ingredients: [
          { name: 'прясно мляко', component: 'Крем' },
          { name: 'сметана', component: 'крем (2)' },
        ],
      },
    });
  });
});

describe('archive_recipe and unarchive_recipe', () => {
  it('hide the recipe from the registry and bring it back', async () => {
    const { id } = await stored({ title: 'Мусака' });

    const { recipe } = await readTool<{ recipe: object }>(
      chat,
      'archive_recipe',
      { recipeId: id },
    );

    expect(recipe).toEqual({ id, title: 'Мусака', archived: true });
    expect(await titles({})).toEqual([]);
    expect(await readTool(chat, 'get_recipe', { recipeId: id })).toMatchObject({
      recipe: { archived: true },
    });

    expect(await readTool(chat, 'unarchive_recipe', { recipeId: id })).toEqual({
      recipe: { id, title: 'Мусака', archived: false },
    });
    expect(await titles({})).toEqual(['Мусака']);
  });
});

it.each(['get_recipe', 'archive_recipe', 'unarchive_recipe'])(
  '%s refuses an unknown recipe and says how to find it',
  async (tool) => {
    const { refused, text } = await callTool(chat, tool, {
      recipeId: '44444444-4444-4444-8444-444444444444',
    });

    expect(refused).toBe(true);
    expect(text).toMatch(/Няма рецепта с това id.*search_recipes/);
  },
);

it('only the search and the reading are read-only; nothing here is destructive', async () => {
  const { tools } = await chat.listTools();

  const annotations = Object.fromEntries(
    tools.map(({ name, annotations }) => [name, annotations]),
  );
  expect(annotations).toMatchObject({
    search_recipes: { readOnlyHint: true },
    get_recipe: { readOnlyHint: true },
    archive_recipe: { readOnlyHint: false, destructiveHint: false },
    unarchive_recipe: { readOnlyHint: false, destructiveHint: false },
  });
});

it('the instructions ask for a „да“ before archiving, not before bringing back', () => {
  const instructions = chat.getInstructions();

  expect(instructions).toMatch(/Преди архивиране .*„да“/);
  expect(instructions).toMatch(/Връщането от архива е без въпрос/);
});
