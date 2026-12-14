import { type RecipeInputBody, recipeResponseSchema } from '@family/shared';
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

/** A recipe as `get_recipe` gives it. */
interface Read {
  id: string;
  updatedAt: string;
  [field: string]: unknown;
}

/** 100 g of the product `name`. */
function line(name: string, component: string | null = null) {
  return { name, quantity: 100, unit: 'g', component };
}

async function read(recipeId: string): Promise<Read> {
  const { recipe } = await readTool<{ recipe: Read }>(chat, 'get_recipe', {
    recipeId,
  });
  return recipe;
}

/** A recipe stored by the chat and read by it. */
async function stored(fields: Record<string, unknown> = {}): Promise<Read> {
  const { recipe } = await readTool<{ recipe: Read }>(chat, 'create_recipe', {
    title: 'Тиквички на тиган',
    kind: 'dish',
    servings: 2,
    ingredients: [line('тиквичка')],
    steps: [{ text: 'Изпържи.' }],
    ...fields,
  });
  return read(recipe.id);
}

/** The call that changes `fields` of the version that was read. */
function changing({ id, updatedAt }: Read, fields: Record<string, unknown>) {
  return { recipeId: id, updatedAt, ...fields };
}

function update(recipe: Read, fields: Record<string, unknown>) {
  return readTool<{
    recipe: { id: string; updatedAt: string };
    previous: Read;
    newIngredients: object[];
  }>(chat, 'update_recipe', changing(recipe, fields));
}

/** The text of a refusal, which must leave the recipe as it was; a call that goes through fails the spec. */
async function refusal(
  recipe: Read,
  fields: Record<string, unknown>,
): Promise<string> {
  const before = await read(recipe.id);
  const { refused, text } = await callTool(
    chat,
    'update_recipe',
    changing(recipe, fields),
  );
  expect(refused).toBe(true);
  expect(await read(recipe.id)).toEqual(before);
  return text;
}

async function products(): Promise<string[]> {
  const { ingredients } = await readTool<{ ingredients: { name: string }[] }>(
    chat,
    'list_ingredients',
  );
  return ingredients.map(({ name }) => name);
}

/** Adds an enabled appliance; returns its id. */
async function addAppliance(name: string): Promise<string> {
  const { appliance } = await readTool<{ appliance: { id: string } }>(
    chat,
    'add_appliance',
    { name, enabled: true },
  );
  return appliance.id;
}

describe('update_recipe', () => {
  it('changes only the given fields and answers with the previous version', async () => {
    const sauce = await stored({ title: 'Чеснов сос', kind: 'sauce' });
    const before = await stored({
      yieldText: 'една тава',
      tips: 'Пази се 2 дни.',
      prepMinutes: 30,
      tags: ['dinner'],
      sourceUrl: 'https://recepti.example/tikvichki',
      nutritionPer100g: { kcal: 90, proteinG: 3, fatG: 6, carbsG: 5 },
      preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
      components: [{ name: 'Песто', servings: 5 }],
      ingredients: [line('тиквичка'), line('сирене', 'Песто')],
      linkedRecipes: [{ id: sauce.id }],
    });

    const steps = [{ text: 'Нарежи.' }, { text: 'Печи 10 минути повече.' }];
    const { recipe, previous, newIngredients } = await update(before, {
      prepMinutes: 40,
      steps,
    });

    expect(previous).toEqual(before);
    expect(newIngredients).toEqual([]);
    expect(recipe.updatedAt).not.toBe(before.updatedAt);
    expect(await read(before.id)).toEqual({
      ...before,
      updatedAt: recipe.updatedAt,
      prepMinutes: 40,
      steps,
    });
  });

  it('keeps the source of the import and the rating', async () => {
    const before = await stored();
    const photo = '55555555-5555-4555-8555-555555555555';
    await app.db.execute(sql`
      update recipe set source_text = 'Текстът от книгата', rating = 4,
        source_photos = array[${photo}]::uuid[]
      where id = ${before.id}`);

    await update(before, { title: 'Тиквички' });

    expect(await recipeInApp(app, before.id)).toMatchObject({
      title: 'Тиквички',
      sourceText: 'Текстът от книгата',
      sourcePhotos: [photo],
      rating: 4,
    });
  });

  it('takes away an optional field given as null', async () => {
    await addAppliance('Грил (проба)');
    const before = await stored({
      yieldText: 'една тава',
      tips: 'Пази се 2 дни.',
      prepMinutes: 30,
      appliance: 'Грил (проба)',
      sourceUrl: 'https://recepti.example/tikvichki',
      nutritionPer100g: { kcal: 90, proteinG: 3, fatG: 6, carbsG: 5 },
    });
    const none = {
      yieldText: null,
      tips: null,
      prepMinutes: null,
      appliance: null,
      sourceUrl: null,
      nutritionPer100g: null,
    };

    const { recipe } = await update(before, none);

    expect(await read(before.id)).toEqual({
      ...before,
      ...none,
      updatedAt: recipe.updatedAt,
    });
  });

  it('replaces a given list whole, an empty one too', async () => {
    const sauce = await stored({ title: 'Чеснов сос', kind: 'sauce' });
    const before = await stored({
      tags: ['dinner', 'quick'],
      preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
      linkedRecipes: [{ id: sauce.id }],
    });

    await update(before, {
      tags: ['lunch'],
      preparation: [],
      linkedRecipes: [],
    });

    expect(await read(before.id)).toMatchObject({
      tags: ['lunch'],
      preparation: [],
      linkedRecipes: [],
    });
  });

  it('refuses a call that changes nothing, and an unknown recipe', async () => {
    const before = await stored();

    expect(await refusal(before, {})).toContain('поле');

    const { refused, text } = await callTool(chat, 'update_recipe', {
      recipeId: '44444444-4444-4444-8444-444444444444',
      updatedAt: before.updatedAt,
      title: 'Друга',
    });
    expect(refused).toBe(true);
    expect(text).toContain('search_recipes');
  });
});

describe('the version that was read', () => {
  it('is refused when the recipe was changed since', async () => {
    const before = await stored();
    await update(before, { title: 'От приложението' });

    const text = await refusal(before, { title: 'От чата' });

    expect(text).toContain('get_recipe');
  });

  it('lets one of two changes at the same time through', async () => {
    const before = await stored();
    const titles = ['Първа', 'Втора'];

    const answers = await Promise.all(
      titles.map((title) =>
        callTool(chat, 'update_recipe', changing(before, { title })),
      ),
    );

    expect(answers.map(({ refused }) => refused).sort()).toEqual([false, true]);
    expect((await read(before.id)).title).toBe(
      titles[answers.findIndex(({ refused }) => !refused)],
    );
  });

  it('is compared to the millisecond, also after archiving and bringing back', async () => {
    const { id } = await stored();

    await readTool(chat, 'archive_recipe', { recipeId: id });
    await app.db.execute(sql`
      update recipe set updated_at = date_trunc('second', updated_at) + interval '123456 microseconds'
      where id = ${id}`);
    await update(await read(id), { title: 'Архивирана' });
    expect(await read(id)).toMatchObject({
      title: 'Архивирана',
      archived: true,
    });

    await readTool(chat, 'unarchive_recipe', { recipeId: id });
    await update(await read(id), { title: 'Върната' });
    expect(await read(id)).toMatchObject({ title: 'Върната', archived: false });
  });
});

describe('the products of a changed recipe', () => {
  it('are replaced together with the components, new products declared', async () => {
    const before = await stored({
      components: [{ name: 'Песто', servings: 5 }],
      ingredients: [line('тиквичка'), line('сирене', 'Песто')],
    });
    const components = [{ name: 'Тесто', servings: 4 }];
    const ingredients = [line('сирене'), line('ксантан', 'Тесто')];
    const xanthan = { name: 'ксантан', unit: 'g', aisle: 'other' };

    const { newIngredients } = await update(before, {
      components,
      ingredients,
      newIngredients: [xanthan],
    });

    expect(newIngredients).toEqual([xanthan]);
    expect(await read(before.id)).toMatchObject({ components, ingredients });
  });

  it('are refused without the components, and the other way round', async () => {
    const before = await stored();

    for (const fields of [
      { ingredients: [line('сирене')] },
      { components: [] },
    ]) {
      expect(await refusal(before, fields)).toMatch(/ingredients.*components/);
    }
  });

  it('follow the rules of a new recipe, and a refusal keeps no new product', async () => {
    const before = await stored();
    const ksantan = { name: 'ксантан', unit: 'g', aisle: 'other' };

    expect(
      await refusal(before, {
        components: [],
        ingredients: [line('тиквички')],
      }),
    ).toMatch(/^- „тиквички“: .*„тиквичка“/m);
    expect(
      await refusal(before, {
        components: [],
        ingredients: [line('сирене', 'Песто')],
      }),
    ).toContain('„Песто“');
    expect(
      await refusal(before, { title: 'Друга', newIngredients: [ksantan] }),
    ).toContain('„ксантан“');
    expect(
      await refusal(before, {
        components: [],
        ingredients: [line('ксантан')],
        newIngredients: [ksantan],
        linkedRecipes: [{ id: before.id }],
      }),
    ).toContain('със себе си');
    expect(await products()).not.toContain('ксантан');
  });

  it('keep components with one name when they are not given', async () => {
    const cream = { name: 'Крем', servings: 2 };
    const input: RecipeInputBody = {
      title: 'Торта',
      servings: 2,
      steps: [{ text: 'Сглоби.' }],
      tags: [],
      ingredients: (
        await recipeInApp(app, (await stored()).id)
      ).ingredients.flatMap(({ ingredientId }) =>
        [0, 1].map((component) => ({
          ingredientId,
          quantity: 100,
          unit: 'g' as const,
          component,
        })),
      ),
      components: [cream, cream],
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      headers,
      payload: input,
    });
    const { id } = recipeResponseSchema.parse(response.json()).recipe;

    await update(await read(id), { title: 'Торта с крем' });

    expect((await recipeInApp(app, id)).components).toEqual([cream, cream]);
  });
});

describe('the photos of the steps', () => {
  /** A recipe with a photo on its second and third step. */
  async function withPhotos() {
    const photos = [await storedStepPhoto(app), await storedStepPhoto(app)];
    const recipe = await stored({
      steps: [{ text: 'Нарежи.' }, { text: 'Изпечи.' }, { text: 'Поднеси.' }],
    });
    const steps = [
      { text: 'Нарежи.' },
      { text: 'Изпечи.', photoId: photos[0] },
      { text: 'Поднеси.', photoId: photos[1] },
    ];
    await update(recipe, { steps });
    return {
      before: await read(recipe.id),
      steps,
      baked: photos[0] as string,
      served: photos[1] as string,
    };
  }

  it('stay with the steps that carry them', async () => {
    const { before, baked, served } = await withPhotos();
    const steps = [
      { text: 'Печи 10 минути повече.', photoId: baked },
      { text: 'Поднеси топло.', photoId: served },
    ];

    await update(before, { steps });

    expect((await read(before.id)).steps).toEqual(steps);
  });

  it('are refused when the new steps lose one, and it is named', async () => {
    const { before, baked, served } = await withPhotos();

    const text = await refusal(before, {
      steps: [{ text: 'Изпечи.' }, { text: 'Поднеси.', photoId: served }],
    });

    expect(text).toContain(baked);
    expect(text).toContain('стъпка 2');
    expect(text).toContain('removePhotoIds');
    expect(text).not.toContain(served);
  });

  it('go only when they are named, with new steps or without', async () => {
    const { before, steps, baked, served } = await withPhotos();

    await update(before, { removePhotoIds: [baked] });
    const without = [steps[0], { text: 'Изпечи.' }, steps[2]];
    expect((await read(before.id)).steps).toEqual(without);

    await update(await read(before.id), {
      steps: [{ text: 'Изпечи и поднеси.' }],
      removePhotoIds: [served],
    });
    expect((await read(before.id)).steps).toEqual([
      { text: 'Изпечи и поднеси.' },
    ]);

    // The previous version can be put back.
    await update(await read(before.id), { steps });
    expect((await read(before.id)).steps).toEqual(steps);
  });

  it('are refused when the ids do not match the recipe', async () => {
    const { before, steps, baked } = await withPhotos();
    const unknown = '44444444-4444-4444-8444-444444444444';

    expect(await refusal(before, { removePhotoIds: [unknown] })).toContain(
      unknown,
    );
    expect(await refusal(before, { steps, removePhotoIds: [baked] })).toContain(
      baked,
    );
    expect(
      await refusal(before, {
        steps: [...steps, { text: 'Изяж.', photoId: unknown }],
      }),
    ).toContain(unknown);
  });
});

describe('the appliance of a changed recipe', () => {
  it('stays when it is turned off, given or not', async () => {
    const id = await addAppliance('Грил (проба)');
    const { id: recipeId } = await stored({ appliance: 'Грил (проба)' });

    await readTool(chat, 'update_appliance', {
      applianceId: id,
      enabled: false,
    });
    await update(await read(recipeId), { appliance: 'грил (проба)' });
    await update(await read(recipeId), { title: 'На грил' });

    expect((await read(recipeId)).appliance).toBe('Грил (проба)');
  });

  it('is otherwise one of the enabled', async () => {
    await addAppliance('Мултикукър (проба)');
    const before = await stored();

    const text = await refusal(before, { appliance: 'Хлебопекарна' });
    expect(text).toContain('- Мултикукър (проба)');

    await update(before, { appliance: 'мултикукър (ПРОБА)' });
    expect((await read(before.id)).appliance).toBe('Мултикукър (проба)');
  });
});

describe('an appliance renamed or deleted while a recipe for it is being written', () => {
  const OLD = 'Грил (проба)';
  const NEW = 'Грил (нов)';

  /**
   * Starts `write`, then `change` of the appliance, while the row of recipe `heldId` is held, so that both are under way
   * together; answers when both are done.
   */
  async function changedDuring(
    change: () => Promise<unknown>,
    heldId: string,
    write: () => Promise<unknown>,
  ): Promise<void> {
    const running = await app.db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from recipe where id = ${heldId} for update`,
      );
      const writing = write();
      await waitingForLock(app.db, 1);
      const changing = change();
      await Promise.race([changing, waitingForLock(app.db, 2)]);
      return [writing, changing];
    });
    await Promise.all(running);
  }

  const renamed = (applianceId: string) => () =>
    readTool(chat, 'update_appliance', { applianceId, name: NEW });
  const deleted = (applianceId: string) => () =>
    readTool(chat, 'delete_appliance', { applianceId });

  it('gives the new name to a new recipe', async () => {
    const id = await addAppliance(OLD);
    const sauce = await stored({ title: 'Сос', kind: 'sauce' });

    await changedDuring(renamed(id), sauce.id, () =>
      stored({
        title: 'Пиле на грил',
        appliance: OLD,
        linkedRecipes: [{ id: sauce.id }],
      }),
    );

    const { recipes } = await readTool<{ recipes: Read[] }>(
      chat,
      'search_recipes',
      { title: 'грил' },
    );
    expect((await read(recipes[0]?.id ?? '')).appliance).toBe(NEW);
  });

  it('gives the new name to a recipe that takes it', async () => {
    const id = await addAppliance(OLD);
    const sauce = await stored({ title: 'Сос', kind: 'sauce' });
    const before = await stored();

    await changedDuring(renamed(id), sauce.id, () =>
      update(before, { appliance: OLD, linkedRecipes: [{ id: sauce.id }] }),
    );

    expect((await read(before.id)).appliance).toBe(NEW);
  });

  it('does not deadlock with a change of a recipe that has it', async () => {
    const id = await addAppliance(OLD);
    const before = await stored({ appliance: OLD });

    await changedDuring(renamed(id), before.id, () =>
      update(before, { title: 'На грил', appliance: OLD }),
    );

    expect(await read(before.id)).toMatchObject({
      title: 'На грил',
      appliance: NEW,
    });
  });

  it('is written first when the appliance is being deleted, and then left without it', async () => {
    const id = await addAppliance(OLD);
    const sauce = await stored({ title: 'Сос', kind: 'sauce' });
    const before = await stored();

    await changedDuring(deleted(id), sauce.id, () =>
      update(before, { appliance: OLD, linkedRecipes: [{ id: sauce.id }] }),
    );

    expect(await read(before.id)).toMatchObject({
      appliance: null,
      linkedRecipes: [{ id: sauce.id }],
    });
  });

  it('does not deadlock with deleting the appliance the recipe has, given or left out', async () => {
    for (const given of [{ appliance: OLD }, {}]) {
      const id = await addAppliance(OLD);
      const before = await stored({ appliance: OLD });

      await changedDuring(deleted(id), before.id, () =>
        update(before, { title: 'На грил', ...given }),
      );

      expect(await read(before.id)).toMatchObject({
        title: 'На грил',
        appliance: null,
      });
    }
  });
});

it('the rule to show the difference is in the instructions and in the tool', async () => {
  const rule = /накратко разликата.*„да“/;
  const { tools } = await chat.listTools();
  const tool = tools.find(({ name }) => name === 'update_recipe');

  expect(chat.getInstructions()).toMatch(rule);
  expect(tool?.description).toMatch(rule);
  // What it overwrites is kept nowhere else, so the client may ask too.
  expect(tool?.annotations).toMatchObject({
    readOnlyHint: false,
    destructiveHint: true,
  });
});
