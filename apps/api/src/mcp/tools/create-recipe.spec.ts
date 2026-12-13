import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { waitingForLock } from '../../test/db.js';
import {
  callTool,
  connectChat,
  readTool,
  recipeInApp,
} from '../../test/mcp.js';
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

const UNKNOWN_ID = '44444444-4444-4444-8444-444444444444';

interface Created {
  recipe: { id: string; title: string };
  newIngredients: object[];
}

/** 100 g of the product `name`. */
function line(name: string, component: string | null = null) {
  return { name, quantity: 100, unit: 'g', component };
}

/** The input of a recipe the chat may store as it is, with `fields` over it. */
function recipe(fields: Record<string, unknown> = {}) {
  return {
    title: 'Тиквички на тиган',
    kind: 'dish',
    servings: 2,
    ingredients: [line('тиквичка')],
    steps: [{ text: 'Изпържи.' }],
    ...fields,
  };
}

function create(fields: Record<string, unknown> = {}): Promise<Created> {
  return readTool<Created>(chat, 'create_recipe', recipe(fields));
}

/** The text of a refusal; a call that goes through fails the spec. */
async function refusal(fields: Record<string, unknown>): Promise<string> {
  const { refused, text } = await callTool(
    chat,
    'create_recipe',
    recipe(fields),
  );
  expect(refused).toBe(true);
  return text;
}

async function titles(): Promise<string[]> {
  const { recipes } = await readTool<{ recipes: { title: string }[] }>(
    chat,
    'search_recipes',
    { includeArchived: true },
  );
  return recipes.map(({ title }) => title);
}

interface NamedProduct {
  name: string;
  unit: string;
  aisle: string;
}

async function product(name: string): Promise<NamedProduct | undefined> {
  const { ingredients } = await readTool<{ ingredients: NamedProduct[] }>(
    chat,
    'list_ingredients',
  );
  return ingredients.find((ingredient) => ingredient.name === name);
}

async function addAppliance(name: string, enabled: boolean): Promise<void> {
  await readTool(chat, 'add_appliance', { name, enabled });
}

describe('create_recipe', () => {
  it('stores the whole recipe, its lines by product and component name', async () => {
    await addAppliance('Грил (проба)', true);
    const sauce = await create({ title: 'Чеснов сос', kind: 'sauce' });
    const fields = {
      title: 'Тиквички с песто',
      kind: 'dish',
      servings: 2,
      yieldText: 'една тава',
      tips: 'Пази се 2 дни.',
      prepMinutes: 40,
      tags: ['dinner'],
      sourceUrl: 'https://recepti.example/tikvichki',
      nutritionPer100g: { kcal: 90, proteinG: 3, fatG: 6, carbsG: 5 },
      preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
      components: [{ name: 'Песто', servings: 5 }],
      steps: [{ text: 'Нарежи.' }, { text: 'Изпечи.' }],
    };

    const { recipe, newIngredients } = await create({
      ...fields,
      appliance: 'грил (ПРОБА)',
      ingredients: [
        { ...line(' Тиквичка'), note: 'млади' },
        { name: 'сол', quantity: null, unit: 'pinch' },
        line('сирене', 'песто '),
      ],
      linkedRecipes: [{ id: sauce.recipe.id }],
    });

    expect(newIngredients).toEqual([]);
    expect(
      await readTool(chat, 'get_recipe', { recipeId: recipe.id }),
    ).toMatchObject({
      recipe: {
        ...fields,
        appliance: 'Грил (проба)',
        ingredients: [
          { ...line('тиквичка'), note: 'млади' },
          { name: 'сол', quantity: null, unit: 'pinch', component: null },
          line('сирене', 'Песто'),
        ],
        linkedRecipes: [{ id: sauce.recipe.id, title: 'Чеснов сос' }],
      },
    });
  });

  it('refuses unknown products all at once, each with the closest names', async () => {
    const text = await refusal({
      ingredients: [line('тиквички'), line('сирене'), line('ксантан')],
    });

    expect(text).toMatch(/^- „тиквички“: .*„тиквичка“/m);
    expect(text).toMatch(/^- „ксантан“: няма близки/m);
    expect(text).not.toContain('- „сирене“');
    expect(text).toContain('newIngredients');
    expect(await titles()).toEqual([]);
  });

  it('creates a declared product together with the recipe and names it', async () => {
    const { recipe, newIngredients } = await create({
      ingredients: [line('Ксантан'), line('ксантан', 'Сос')],
      components: [{ name: 'Сос', servings: 5 }],
      newIngredients: [{ name: ' Ксантан ', unit: 'g', aisle: 'other' }],
    });

    const xanthan = { name: 'ксантан', unit: 'g', aisle: 'other' };
    expect(newIngredients).toEqual([xanthan]);
    expect(await product('ксантан')).toEqual(xanthan);
    expect(
      (await recipeInApp(app, recipe.id)).ingredients.map(
        ({ ingredient }) => ingredient.name,
      ),
    ).toEqual(['ксантан', 'ксантан']);
  });

  it('leaves a declared product that exists as it is', async () => {
    const before = await product('тиквичка');

    const { newIngredients } = await create({
      newIngredients: [{ name: 'Тиквичка', unit: 'ml', aisle: 'other' }],
    });

    expect(newIngredients).toEqual([]);
    expect(await product('тиквичка')).toEqual(before);
  });

  it('refuses a declared product that no line has', async () => {
    const text = await refusal({
      newIngredients: [{ name: 'ксантан', unit: 'g', aisle: 'other' }],
    });

    expect(text).toContain('„ксантан“');
    expect(await product('ксантан')).toBeUndefined();
  });

  it('keeps nothing of a refused recipe, the new products too', async () => {
    const text = await refusal({
      ingredients: [line('ксантан')],
      newIngredients: [{ name: 'ксантан', unit: 'g', aisle: 'other' }],
      linkedRecipes: [{ id: UNKNOWN_ID }],
    });

    expect(text).toContain(UNKNOWN_ID);
    expect(text).toContain('search_recipes');
    expect(await product('ксантан')).toBeUndefined();
    expect(await titles()).toEqual([]);
  });

  it('links recipes as get_recipe gives them, and refuses every unknown one', async () => {
    const sauce = await create({ title: 'Чеснов сос', kind: 'sauce' });
    const main = await create({
      title: 'Тиквички със сос',
      linkedRecipes: [{ id: sauce.recipe.id }],
    });
    const { recipe: read } = await readTool<{
      recipe: { linkedRecipes: object[] };
    }>(chat, 'get_recipe', { recipeId: main.recipe.id });

    const copy = await create({
      title: 'Патладжан със сос',
      linkedRecipes: read.linkedRecipes,
    });
    expect(
      (await recipeInApp(app, copy.recipe.id)).linkedRecipes,
    ).toMatchObject([{ title: 'Чеснов сос' }]);

    const text = await refusal({
      linkedRecipes: [{ id: UNKNOWN_ID }, { id: sauce.recipe.id }],
    });
    expect(text).toContain(UNKNOWN_ID);
    expect(text).not.toContain(sauce.recipe.id);
  });

  it('refuses a component that is unknown, repeated or without lines', async () => {
    const pesto = { name: 'Песто', servings: 5 };

    const unknown = await refusal({
      components: [pesto],
      ingredients: [line('сирене', 'Песто'), line('тиквичка', 'Тесто')],
    });
    expect(unknown).toContain('„Тесто“');
    expect(unknown).toContain('„Песто“');

    expect(
      await refusal({
        components: [pesto, { name: 'песто ', servings: 2 }],
        ingredients: [line('сирене', 'Песто')],
      }),
    ).toMatch(/„песто“.*повече от веднъж/);

    expect(await refusal({ components: [pesto] })).toMatch(
      /„Песто“.*без продукти/,
    );
    expect(await titles()).toEqual([]);
  });

  it('refuses an appliance that is not an enabled one and gives those that are', async () => {
    await addAppliance('Мултикукър (проба)', true);
    await addAppliance('Фритюрник (проба)', false);

    for (const appliance of ['Фритюрник (проба)', 'Хлебопекарна']) {
      const text = await refusal({ appliance });

      expect(text).toContain(`„${appliance}“`);
      expect(text).toContain('- Мултикукър (проба)');
      expect(text).not.toContain('- Фритюрник (проба)');
    }
  });
});

describe('the limits of a recipe', () => {
  it('are refused all at once, each on its field', async () => {
    const text = await refusal({
      yieldText: 'я'.repeat(61),
      tips: 'я'.repeat(501),
      preparation: [
        { kind: 'oven', degrees: 200, fan: 'fan' },
        { kind: 'oven', degrees: 180, fan: 'fan' },
      ],
      components: ['А', 'Б', 'В', 'Г'].map((name) => ({ name, servings: 1 })),
      ingredients: [{ name: 'сол', quantity: 1, unit: 'pinch' }],
      steps: [],
    });

    expect(text).toMatch(/^- yieldText: .*60/m);
    expect(text).toMatch(/^- tips: .*500/m);
    expect(text).toMatch(/^- preparation: Фурната е най-много една/m);
    expect(text).toMatch(/^- components: .*3/m);
    expect(text).toMatch(/^- ingredients\.0\.quantity: „По вкус“/m);
    expect(text).toMatch(/^- steps: /m);
    expect(await titles()).toEqual([]);
  });

  it.each([
    ['a misspelled field', { prepTime: 20 }, 'prepTime'],
    [
      'a misspelled field of a line',
      { ingredients: [{ ...line('тиквичка'), amount: 5 }] },
      'amount',
    ],
    [
      'a misspelled field of a preparation item',
      { preparation: [{ kind: 'soak', text: 'Накисни', minutes: 30 }] },
      'minutes',
    ],
    [
      'a photo of a step',
      { steps: [{ text: 'Изпечи.', photoId: UNKNOWN_ID }] },
      'photoId',
    ],
    [
      'a link that is not of a page',
      { sourceUrl: 'javascript:alert(1)' },
      'sourceUrl',
    ],
  ])('refuse %s', async (_, fields, named) => {
    expect(await refusal(fields)).toContain(named);
    expect(await titles()).toEqual([]);
  });

  it('take null for what the recipe does not have', async () => {
    const { recipe } = await create({
      yieldText: null,
      tips: null,
      prepMinutes: null,
      appliance: null,
      sourceUrl: null,
      nutritionPer100g: null,
    });

    expect(
      await readTool(chat, 'get_recipe', { recipeId: recipe.id }),
    ).toMatchObject({
      recipe: { yieldText: null, prepMinutes: null, appliance: null },
    });
  });
});

describe('a recipe that is already in the registry', () => {
  it('is refused by its canonical title, unless the person confirmed', async () => {
    const { recipe: existing } = await create({ title: 'Мусака с тиквички' });
    const again = { title: ' мусака  с Тиквички' };

    const text = await refusal(again);

    expect(text).toContain(existing.id);
    expect(text).toContain('„Мусака с тиквички“');
    expect(text).toContain('allowDuplicate');
    expect(text).not.toContain('unarchive_recipe');
    expect(await titles()).toHaveLength(1);

    await create({ ...again, allowDuplicate: true });
    expect(await titles()).toHaveLength(2);
  });

  it('is refused by its link, also written another way', async () => {
    const { recipe: existing } = await create({
      title: 'Мусака',
      sourceUrl: 'https://recepti.example/musaka',
    });
    const again = {
      title: 'Класическа мусака',
      sourceUrl: 'https://Recepti.example/musaka/?utm_source=chat#top',
    };

    expect(await refusal(again)).toContain(existing.id);

    await create({ ...again, allowDuplicate: true });
    expect(await titles()).toHaveLength(2);
  });

  it('is not the separated part of an import, which has the link of its main recipe', async () => {
    const sourceUrl = 'https://recepti.example/musaka';
    const part = await create({ title: 'Сос', kind: 'sauce', sourceUrl });
    await app.db.execute(sql`
      with import as (
        insert into recipe_import_request (source, url, status, requested_by)
        values ('url', ${sourceUrl}, 'done', ${DANI.id}) returning id
      )
      insert into recipe_suggestion (import_request_id, position, status, payload)
      select id, 0, 'approved', ${JSON.stringify({
        parts: [{ createdRecipeId: part.recipe.id }],
      })}::jsonb from import`);

    await create({ title: 'Мусака', sourceUrl });

    expect(await titles()).toEqual(['Мусака', 'Сос']);
  });

  it('is found also when the same call comes twice at the same time', async () => {
    const { recipe: sauce } = await create({ title: 'Сос', kind: 'sauce' });
    const again = recipe({
      title: 'Мусака',
      linkedRecipes: [{ id: sauce.id }],
    });

    // Holds the linked recipe, so neither call can finish before the other has started.
    const calls = await app.db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from recipe where id = ${sauce.id} for update`,
      );
      const started = [1, 2].map(() => callTool(chat, 'create_recipe', again));
      await waitingForLock(app.db, 2);
      return started;
    });
    const answers = await Promise.all(calls);

    expect(answers.map(({ refused }) => refused).sort()).toEqual([false, true]);
    expect(await titles()).toEqual(['Мусака', 'Сос']);
  });

  it('is offered back when it is archived', async () => {
    const { recipe: existing } = await create({ title: 'Мусака' });
    await readTool(chat, 'archive_recipe', { recipeId: existing.id });

    const text = await refusal({ title: 'мусака' });

    expect(text).toContain(existing.id);
    expect(text).toMatch(/архивирана.*unarchive_recipe/);
  });

  it('creates no product when it is refused', async () => {
    await create({ title: 'Мусака' });

    await refusal({
      title: 'Мусака',
      ingredients: [line('ксантан')],
      newIngredients: [{ name: 'ксантан', unit: 'g', aisle: 'other' }],
    });

    expect(await product('ксантан')).toBeUndefined();
  });
});

it('the instructions say when to store, and what becomes of a sauce', () => {
  const instructions = chat.getInstructions();

  expect(instructions).toMatch(
    /`create_recipe` без въпрос.*иначе първо я покажи/,
  );
  expect(instructions).toMatch(/питай дали да е отделна рецепта/);
  expect(instructions).toMatch(/без нея няма ястие \(болонезе\): остава/);
  // Clients may cut them at about 2 KB; the rest of the rules are in the descriptions.
  expect(instructions?.length).toBeLessThan(2048);
});

it('create_recipe writes and is not destructive', async () => {
  const { tools } = await chat.listTools();

  expect(
    tools.find(({ name }) => name === 'create_recipe')?.annotations,
  ).toMatchObject({ readOnlyHint: false, destructiveHint: false });
});
