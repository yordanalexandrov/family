import {
  approvedSuggestionResponseSchema,
  type ImportedSuggestion,
  type ImportPart,
  type Recipe,
  type RecipeImportDetail,
  type RecipeNormalizeInput,
  recipeImportDetailSchema,
  recipesResponseSchema,
} from '@family/shared';
import type { FastifyInstance } from 'fastify';
import { HttpResponse, http } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { insertSourcePhotos } from '../db/repositories/source-photos.js';
import { buildTestApp } from '../test/app.js';
import { testDb } from '../test/db.js';
import {
  CHAT_COMPLETIONS_URL,
  completion,
  normalizePartsAnswer,
  openclaw,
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
const TEXT = 'Пилешко с ориз и чимичури: запечете пилето и го залейте.';
const LINK = 'https://blog.example/pile-chimichuri';
const UNKNOWN_ID = 'f0000000-0000-4000-8000-000000000099';

function get(url: string) {
  return app.inject({ method: 'GET', url, headers });
}

function post(url: string, payload?: object) {
  return app.inject({ method: 'POST', url, headers, payload });
}

type PartsAnswer = ReturnType<typeof normalizePartsAnswer>;

/** An import (of text with its link) that has run; `change` edits the agent's answer „Пилешко с ориз и чимичури“. */
async function anImport(
  change: (answer: PartsAnswer) => void = () => {},
  source: object = { kind: 'text', text: TEXT, url: LINK },
): Promise<RecipeImportDetail & { suggestion: ImportedSuggestion }> {
  openclaw.use(
    http.post(CHAT_COMPLETIONS_URL, async ({ request }) => {
      const body = (await request.json()) as {
        messages: { content: string | { text?: string }[] }[];
      };
      // With photos the input is the text part next to them.
      const content = body.messages[0]?.content ?? '';
      const text =
        typeof content === 'string'
          ? content
          : content.find((part) => part.text)?.text;
      const input = JSON.parse(text ?? '') as RecipeNormalizeInput;
      const answer = normalizePartsAnswer(input);
      change(answer);
      return HttpResponse.json(completion(JSON.stringify(answer)));
    }),
  );
  const started = await post('/api/recipe-imports', source);
  expect(started.statusCode).toBe(202);
  const { id } = started.json().request;
  await expect
    .poll(async () => (await readImport(id)).request.status, {
      interval: 20,
      timeout: 5_000,
    })
    .not.toBe('pending');
  const detail = await readImport(id);
  if (!detail.suggestion) {
    throw new Error(`import without a suggestion: ${detail.request.error}`);
  }
  return { ...detail, suggestion: detail.suggestion };
}

async function readImport(id: string): Promise<RecipeImportDetail> {
  return recipeImportDetailSchema.parse(
    (await get(`/api/recipe-imports/${id}`)).json(),
  );
}

/** The one part of the suggestion, the chimichurri; the products of its lines are in the registry but the vinegar. */
function chimichurriOf(suggestion: ImportedSuggestion): ImportPart {
  const [part] = suggestion.payload.parts;
  if (!part) {
    throw new Error('suggestion without parts');
  }
  return part;
}

async function aRecipe(title: string): Promise<Recipe> {
  const response = await post('/api/recipes', {
    title,
    kind: 'sauce',
    servings: 2,
    steps: [{ text: 'Разбъркай.' }],
    tags: [],
    ingredients: [],
  });
  expect(response.statusCode).toBe(201);
  return response.json().recipe;
}

/** „винен оцет“, the new product of the chimichurri, as the person creates it from the review. */
async function createVinegar(): Promise<string> {
  const response = await post('/api/ingredients', {
    name: 'винен оцет',
    unit: 'ml',
    aisle: 'spices',
  });
  expect(response.statusCode).toBe(201);
  return response.json().ingredient.id;
}

function linkedLines(
  lines: readonly {
    ingredientId: string | null;
    quantity: number | null;
    unit: string;
  }[],
) {
  return lines.flatMap(({ ingredientId, quantity, unit }) =>
    ingredientId === null ? [] : [{ ingredientId, quantity, unit }],
  );
}

/** The main recipe as the review of today sends it: without decisions on the parts. */
function mainInput({ payload }: ImportedSuggestion) {
  const { title, servings, steps, tags, ingredients } = payload;
  return {
    title,
    servings,
    steps,
    tags,
    sourceUrl: LINK,
    ingredients: linkedLines(ingredients),
  };
}

/** The chimichurri as the person reviewed it, for a decision „Нова рецепта“. */
function reviewed(part: ImportPart, overrides: object = {}) {
  return {
    title: part.title,
    servings: part.servings,
    steps: part.steps,
    tags: [],
    ingredients: linkedLines(part.ingredients),
    ...overrides,
  };
}

function approve(suggestion: ImportedSuggestion, extra: object = {}) {
  return post(`/api/recipe-suggestions/${suggestion.id}/approve`, {
    ...mainInput(suggestion),
    ...extra,
  });
}

async function approved(...args: Parameters<typeof approve>): Promise<Recipe> {
  const response = await approve(...args);
  expect(response.statusCode, response.body).toBe(201);
  return approvedSuggestionResponseSchema.parse(response.json()).recipe;
}

async function readRecipe(id: string | undefined): Promise<Recipe> {
  const response = await get(`/api/recipes/${id}`);
  expect(response.statusCode).toBe(200);
  return response.json().recipe;
}

/** The titles of the registry, by title, the archived too. */
async function registry(): Promise<string[]> {
  const response = await get('/api/recipes?includeArchived=true');
  return recipesResponseSchema
    .parse(response.json())
    .recipes.map((recipe) => recipe.title);
}

/** A photo of a source already stored with an earlier import; what is in it does not matter here. */
async function insertSourcePhoto(): Promise<string> {
  const [id] = await insertSourcePhotos(testDb(), [Buffer.from('jpeg')]);
  return id ?? '';
}

/** A refused approval left nothing: the registry is as it was and the suggestion still waits. */
async function expectUntouched(
  { request }: RecipeImportDetail,
  recipes: string[],
) {
  expect(await registry()).toEqual(recipes);
  expect((await readImport(request.id)).suggestion?.status).toBe('proposed');
}

describe('approval without decisions on the parts (a client with an older schema)', () => {
  it('makes a new recipe of the part with the fields of the suggestion and the source of the main one, and links it', async () => {
    const { suggestion } = await anImport();
    const vinegarId = await createVinegar();

    const recipe = await approved(suggestion);

    expect(recipe.linkedRecipes).toMatchObject([
      { title: 'Чимичури', kind: 'sauce', archivedAt: null },
    ]);
    const part = await readRecipe(recipe.linkedRecipes[0]?.id);
    expect(part).toMatchObject({
      title: 'Чимичури',
      kind: 'sauce',
      servings: 4,
      yieldText: 'около 250 мл',
      tips: 'Пази се до 4 дни в хладилник.',
      tags: [],
      sourceUrl: LINK,
      sourceText: TEXT,
      sourcePhotos: [],
      steps: chimichurriOf(suggestion).steps,
    });
    expect(part.ingredients).toHaveLength(6);
    expect(part.ingredients[0]).toMatchObject({
      ingredient: { name: 'магданоз' },
      note: '1 връзка',
    });
    // The new product of the part is the one the person has created meanwhile, not a second one.
    expect(part.ingredients[4]).toMatchObject({
      ingredientId: vinegarId,
      quantity: 3,
      unit: 'tbsp',
    });
  });
  it('gives the new recipe the photos of the source, as the main one', async () => {
    const photos: string[] = [];
    for (const _ of [1, 2]) {
      photos.push(await insertSourcePhoto());
    }
    const { suggestion } = await anImport(undefined, { kind: 'photo', photos });
    await createVinegar();

    const recipe = await approved(suggestion, { sourceUrl: undefined });

    const part = await readRecipe(recipe.linkedRecipes[0]?.id);
    expect(recipe.sourcePhotos).toEqual(photos);
    expect(part).toMatchObject({ sourcePhotos: photos, sourceText: null });
    expect(part).not.toHaveProperty('sourceUrl');
  });

  it('links the recipe of the same title in the registry instead, as it is', async () => {
    const existing = await aRecipe('  чимичури ');
    const { suggestion } = await anImport();

    const recipe = await approved(suggestion);

    expect(recipe.linkedRecipes.map(({ id }) => id)).toEqual([existing.id]);
    expect(await readRecipe(existing.id)).toEqual(existing);
    expect(await registry()).toHaveLength(2);
  });

  it('makes a new recipe when the one of the same title is archived', async () => {
    const archived = await aRecipe('Чимичури');
    await post(`/api/recipes/${archived.id}/archive`);
    const { suggestion } = await anImport();
    await createVinegar();

    const recipe = await approved(suggestion);

    expect(recipe.linkedRecipes).toHaveLength(1);
    expect(recipe.linkedRecipes[0]?.id).not.toBe(archived.id);
  });

  it('says which new products of which part are missing, and takes the approval once they are in the registry', async () => {
    const detail = await anImport();
    const { suggestion } = detail;

    const refused = await approve(suggestion);

    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      error: 'conflict',
      code: 'part_products_missing',
      message:
        'Първо създай новите продукти на отделените рецепти. „Чимичури“: винен оцет',
      parts: [
        {
          id: chimichurriOf(suggestion).id,
          title: 'Чимичури',
          products: ['винен оцет'],
        },
      ],
    });
    await expectUntouched(detail, []);

    await createVinegar();
    await approved(suggestion);
  });

  it('a product new both in the main recipe and in the part is one product of the registry', async () => {
    const { suggestion } = await anImport((answer) => {
      answer.recipe.ingredients.push({
        ingredientId: null,
        newProduct: { name: 'Винен  оцет', unit: 'ml', aisle: 'spices' },
        quantity: 1,
        unit: 'tbsp',
        note: null,
        component: null,
      } as never);
    });
    const ingredientId = await createVinegar();

    const recipe = await approved(suggestion, {
      ingredients: [
        { ingredientId, quantity: 1, unit: 'tbsp', component: null },
      ],
    });

    const part = await readRecipe(recipe.linkedRecipes[0]?.id);
    expect(part.ingredients.map((line) => line.ingredientId)).toContain(
      ingredientId,
    );
    const found = await get(
      `/api/ingredients?q=${encodeURIComponent('винен оцет')}`,
    );
    expect(found.json().ingredients).toHaveLength(1);
  });
});

describe('approval with a decision on each part', () => {
  /** An import with three parts: the chimichurri, a marinade and a side, all of products of the registry. */
  function threeParts() {
    return anImport(({ recipe }) => {
      const [sauce] = recipe.parts;
      if (!sauce) {
        throw new Error('fixture without a part');
      }
      sauce.ingredients = sauce.ingredients.filter((line) => line.ingredientId);
      recipe.parts.push(
        { ...structuredClone(sauce), title: 'Марината', kind: 'marinade' },
        { ...structuredClone(sauce), title: 'Ориз', kind: 'side' },
      );
    });
  }

  it('makes the new with the reviewed fields, links the existing and leaves out the merged, after the ones added by hand', async () => {
    const byHand = await aRecipe('Салата');
    const existing = await aRecipe('Моята марината');
    const { suggestion } = await threeParts();
    const [sauce, marinade, rice] = suggestion.payload.parts;

    const recipe = await approved(suggestion, {
      linkedRecipes: [{ id: byHand.id }],
      parts: [
        { partId: rice?.id, choice: 'merged' },
        { partId: marinade?.id, choice: 'existing', recipeId: existing.id },
        {
          partId: sauce?.id,
          choice: 'new',
          recipe: reviewed(chimichurriOf(suggestion), {
            title: 'Зелено чимичури',
            servings: 6,
            tips: null,
            sourceUrl: 'https://other.example/',
          }),
        },
      ],
    });

    expect(recipe.linkedRecipes.map(({ title }) => title)).toEqual([
      'Салата',
      'Зелено чимичури',
      'Моята марината',
    ]);
    expect(await readRecipe(recipe.linkedRecipes[1]?.id)).toMatchObject({
      // Left out of the decision, so of the part.
      kind: 'sauce',
      yieldText: 'около 250 мл',
      servings: 6,
      tips: null,
      sourceUrl: LINK,
      sourceText: TEXT,
    });
    expect(await readRecipe(existing.id)).toEqual(existing);
    expect(await registry()).toHaveLength(4);
  });

  it('links once a recipe chosen for two parts and added by hand', async () => {
    const existing = await aRecipe('Универсален сос');
    const { suggestion } = await threeParts();

    const recipe = await approved(suggestion, {
      linkedRecipes: [{ id: existing.id }],
      parts: suggestion.payload.parts.map((part) => ({
        partId: part.id,
        choice: 'existing',
        recipeId: existing.id,
      })),
    });

    expect(recipe.linkedRecipes.map(({ id }) => id)).toEqual([existing.id]);
  });

  it('refuses a decision on an unknown part, also on a suggestion without parts', async () => {
    for (const detail of [
      await anImport(),
      await anImport(({ recipe }) => {
        recipe.parts = [];
      }),
    ]) {
      const response = await approve(detail.suggestion, {
        parts: [
          ...detail.suggestion.payload.parts.map(({ id }) => ({
            partId: id,
            choice: 'merged',
          })),
          { partId: UNKNOWN_ID, choice: 'merged' },
        ],
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: 'invalid_reference',
        message: 'Решение за отделена рецепта, която я няма в предложението',
      });
      await expectUntouched(detail, []);
    }
  });

  it('refuses a part without a decision when there are decisions, and two decisions on one part', async () => {
    const detail = await threeParts();
    const { suggestion } = detail;
    const [sauce] = suggestion.payload.parts;
    const merged = { partId: sauce?.id, choice: 'merged' };

    const missing = await approve(suggestion, { parts: [merged] });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      error: 'invalid_action',
      message: 'Няма решение за: „Марината“, „Ориз“',
    });
    expect((await approve(suggestion, { parts: [] })).statusCode).toBe(400);

    const twice = await approve(suggestion, { parts: [merged, merged] });
    expect(twice.statusCode).toBe(400);
    expect(twice.json().error).toBe('validation_error');
    await expectUntouched(detail, []);
  });

  it('refuses an unknown or archived recipe for a part, naming the part', async () => {
    const archived = await aRecipe('Старо чимичури');
    await post(`/api/recipes/${archived.id}/archive`);
    const detail = await anImport();
    const { id: partId } = chimichurriOf(detail.suggestion);

    for (const recipeId of [UNKNOWN_ID, archived.id]) {
      const response = await approve(detail.suggestion, {
        parts: [{ partId, choice: 'existing', recipeId }],
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: 'invalid_reference',
        message: '„Чимичури“: избраната рецепта я няма или е архивирана',
        partId,
      });
    }
    await expectUntouched(detail, ['Старо чимичури']);
  });

  it('saves nothing when one part is refused, naming it', async () => {
    const detail = await threeParts();
    const { suggestion } = detail;
    const marinade = suggestion.payload.parts[1];

    const response = await approve(suggestion, {
      parts: suggestion.payload.parts.map((part) => ({
        partId: part.id,
        choice: 'new',
        recipe: reviewed(
          part,
          part === marinade
            ? {
                ingredients: [
                  { ingredientId: UNKNOWN_ID, quantity: 1, unit: 'g' },
                ],
              }
            : {},
        ),
      })),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: 'invalid_reference',
      message: '„Марината“: Рецептата сочи непознат продукт',
      partId: marinade?.id,
    });
    await expectUntouched(detail, []);
  });

  it('saves no part when the main recipe is refused', async () => {
    const detail = await threeParts();

    const response = await approve(detail.suggestion, {
      ingredients: [
        { ingredientId: UNKNOWN_ID, quantity: 1, unit: 'g', component: null },
      ],
    });

    expect(response.statusCode).toBe(400);
    await expectUntouched(detail, []);
  });

  it('refuses more linked recipes than the limit, counting the new parts, the existing and the ones added by hand', async () => {
    const byHand: { id: string }[] = [];
    for (const title of ['Салата', 'Сос', 'Туршия']) {
      byHand.push({ id: (await aRecipe(title)).id });
    }
    const detail = await threeParts();
    const { suggestion } = detail;

    const refused = await approve(suggestion, { linkedRecipes: byHand });

    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      error: 'conflict',
      code: 'too_many_linked_recipes',
      message:
        'Една рецепта върви най-много с 5 други, а с отделените стават 6',
      count: 6,
      max: 5,
    });
    await expectUntouched(detail, ['Салата', 'Сос', 'Туршия']);

    const [first, ...rest] = suggestion.payload.parts;
    const recipe = await approved(suggestion, {
      linkedRecipes: byHand,
      parts: [
        { partId: first?.id, choice: 'merged' },
        ...rest.map((part) => ({
          partId: part.id,
          choice: 'new',
          recipe: reviewed(part),
        })),
      ],
    });
    expect(recipe.linkedRecipes).toHaveLength(5);
  });
});

describe('the recipe of the registry with the title of a part', () => {
  it('comes with the proposed suggestion by the id of the part, not the archived, and not with the decided', async () => {
    const { request, suggestion } = await anImport();
    expect(suggestion).not.toHaveProperty('partDuplicates');

    const sauce = await aRecipe(' ЧИМИЧУРИ');
    const read = async () => (await readImport(request.id)).suggestion;
    expect((await read())?.partDuplicates).toEqual({
      [chimichurriOf(suggestion).id]: { id: sauce.id, title: sauce.title },
    });

    await post(`/api/recipes/${sauce.id}/archive`);
    expect(await read()).not.toHaveProperty('partDuplicates');

    await createVinegar();
    await approved(suggestion);
    expect(await read()).not.toHaveProperty('partDuplicates');
  });
});

describe('a link already imported with parts', () => {
  function importLink() {
    return post('/api/recipe-imports', { kind: 'url', url: LINK });
  }

  it('is of the main recipe, not of a part, also when the main one was renamed or unlinked', async () => {
    const { suggestion } = await anImport();
    await createVinegar();
    const recipe = await approved(suggestion);
    const { title, servings, steps, tags, sourceUrl } = recipe;
    const edited = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${recipe.id}`,
      headers,
      payload: {
        title: `Обяд: ${title}`,
        servings,
        steps,
        tags,
        sourceUrl,
        linkedRecipes: [],
        ingredients: [],
      },
    });
    expect(edited.statusCode).toBe(200);

    const again = await importLink();

    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({
      error: 'already_imported',
      recipe: { id: recipe.id, title: 'Обяд: Пилешко с ориз и чимичури' },
    });
  });

  it('can be imported again once the main recipe is archived, though its part is not', async () => {
    const { suggestion } = await anImport();
    await createVinegar();
    const recipe = await approved(suggestion);
    await post(`/api/recipes/${recipe.id}/archive`);
    openclaw.use(
      http.get(LINK, () => new HttpResponse('Забранено', { status: 403 })),
    );

    expect((await importLink()).statusCode).toBe(202);
  });
});
