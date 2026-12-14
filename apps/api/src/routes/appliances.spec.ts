import {
  applianceResponseSchema,
  appliancesResponseSchema,
  type ListedAppliance,
  type Recipe,
  removedApplianceResponseSchema,
} from '@family/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../test/app.js';
import {
  overlapping,
  rerunMigration,
  testDb,
  waitingForLock,
} from '../test/db.js';
import { DANI } from '../test/users.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp();
  await app.ready();
});

afterAll(() => app.close());

const headers = { 'x-acting-user': DANI.id };
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

function inject(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({
    method,
    url,
    headers,
    ...(payload ? { payload } : {}),
  });
}

async function list(): Promise<ListedAppliance[]> {
  const response = await inject('GET', '/api/appliances');
  expect(response.statusCode).toBe(200);
  return appliancesResponseSchema.parse(response.json()).appliances;
}

async function byName(start: string): Promise<ListedAppliance> {
  const found = (await list()).find((a) => a.name.startsWith(start));
  if (!found) {
    throw new Error(`no appliance ${start}`);
  }
  return found;
}

describe('/api/appliances', () => {
  it('lists the household appliances of the data migrations, with short names and descriptions, all enabled, in their order', async () => {
    const appliances = await list();

    expect(appliances.map((a) => [a.name, a.description])).toEqual([
      ['air fryer', 'Cosori CAF-R121-KEU'],
      [
        'мултикукър',
        'Ninja SmartLid OL750EU; готвене под налягане, на пара, бавно готвене, air fryer',
      ],
      ['sous vide', null],
      [
        'вакуум машина',
        'само за сухи продукти, не за течности и маринати с течност',
      ],
      [
        'кухненски робот ×2',
        'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
      ],
      ['пасатор', null],
    ]);
    expect(appliances.every((a) => a.enabled)).toBe(true);
  });

  it('is read without an acting user, as the kiosk does, but only changed with one', async () => {
    const read = await app.inject({ method: 'GET', url: '/api/appliances' });
    expect(read.statusCode).toBe(200);
    const [first] = appliancesResponseSchema.parse(read.json()).appliances;

    for (const [method, url] of [
      ['POST', '/api/appliances'],
      ['PUT', `/api/appliances/${first?.id}`],
      ['DELETE', `/api/appliances/${first?.id}`],
    ] as const) {
      const change = await app.inject({
        method,
        url,
        ...(method === 'DELETE' ? {} : { payload: { name: 'скара' } }),
      });
      expect(change.statusCode).toBe(400);
      expect(change.json().error).toBe('missing_acting_user');
    }
  });

  it('turns an appliance off and on again', async () => {
    const sousVide = await byName('sous vide');

    const off = await inject('PUT', `/api/appliances/${sousVide.id}`, {
      enabled: false,
    });
    expect(off.statusCode).toBe(200);
    expect(applianceResponseSchema.parse(off.json()).appliance).toEqual({
      id: sousVide.id,
      name: 'sous vide',
      description: null,
      manual: null,
      enabled: false,
    });
    expect((await byName('sous vide')).enabled).toBe(false);

    await inject('PUT', `/api/appliances/${sousVide.id}`, { enabled: true });
    expect((await byName('sous vide')).enabled).toBe(true);
  });

  it('adds a new appliance last, enabled unless said otherwise', async () => {
    const response = await inject('POST', '/api/appliances', {
      name: '  хлебопекарна  ',
    });

    expect(response.statusCode).toBe(201);
    const added = applianceResponseSchema.parse(response.json()).appliance;
    expect(added).toMatchObject({ name: 'хлебопекарна', enabled: true });
    expect((await list()).at(-1)).toEqual({ ...added, recipeCount: 0 });

    const off = await inject('POST', '/api/appliances', {
      name: 'уок',
      enabled: false,
    });
    expect(off.json().appliance).toMatchObject({ name: 'уок', enabled: false });
  });

  it('keeps a description, and a change touches only what it is given', async () => {
    const created = await inject('POST', '/api/appliances', {
      name: 'грил',
      description: '  Tefal OptiGrill; до 6 порции  ',
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json().appliance;
    const change = async (payload: object) => {
      const response = await inject('PUT', `/api/appliances/${id}`, payload);
      expect(response.statusCode).toBe(200);
      const { appliance } = applianceResponseSchema.parse(response.json());
      expect(await byName(appliance.name)).toEqual({
        ...appliance,
        recipeCount: 0,
      });
      return appliance;
    };

    expect(await change({ enabled: false })).toEqual({
      id,
      name: 'грил',
      description: 'Tefal OptiGrill; до 6 порции',
      manual: null,
      enabled: false,
    });
    expect(await change({ name: 'контактен грил' })).toEqual({
      id,
      name: 'контактен грил',
      description: 'Tefal OptiGrill; до 6 порции',
      manual: null,
      enabled: false,
    });
    expect((await change({ description: 'до 4 порции' })).description).toBe(
      'до 4 порции',
    );
    expect(await change({ description: null })).toEqual({
      id,
      name: 'контактен грил',
      description: null,
      manual: null,
      enabled: false,
    });
  });

  it('refuses a change of nothing, a too long description and a name of another appliance', async () => {
    const sousVide = await byName('sous vide');
    const put = (payload: object) =>
      inject('PUT', `/api/appliances/${sousVide.id}`, payload);

    expect((await put({})).statusCode).toBe(400);
    expect((await put({ description: 'о'.repeat(501) })).statusCode).toBe(400);
    const taken = await put({ name: 'Пасатор', description: 'ново' });

    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toMatchObject({
      error: 'conflict',
      code: 'appliance_exists',
    });
    expect(await byName('sous vide')).toEqual(sousVide);
  });

  it('gives a name to one of two appliances renamed to it at the same time', async () => {
    const ids = [(await byName('sous vide')).id, (await byName('пасатор')).id];

    // Holds both, so neither change can finish before the other has started.
    const changes = await app.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from appliance for update`);
      const started = ['Грил', 'грил'].map((name, index) =>
        Promise.resolve(
          inject('PUT', `/api/appliances/${ids[index]}`, { name }),
        ),
      );
      await waitingForLock(app.db, 2);
      return started;
    });
    const responses = await Promise.all(changes);

    const refused = responses.find((r) => r.statusCode === 409);
    expect(responses.map((r) => r.statusCode).toSorted()).toEqual([200, 409]);
    expect(refused?.json()).toMatchObject({ code: 'appliance_exists' });
    const names = (await list()).map((a) => a.name.toLowerCase());
    expect(names.filter((name) => name === 'грил')).toHaveLength(1);
  });

  it('keeps a manual of up to 4000 characters with its new lines, changes only it and clears it with null', async () => {
    const manual = `Bake: 160–200 °C\n\nриба: ниво 3, 10–12 мин\n${'о'.repeat(3950)}`;
    const created = await inject('POST', '/api/appliances', {
      name: 'грил',
      description: 'Tefal',
      manual: `  ${manual}\n`,
    });
    expect(created.statusCode).toBe(201);
    const { appliance } = applianceResponseSchema.parse(created.json());
    expect(appliance).toMatchObject({ description: 'Tefal', manual });
    expect(await byName('грил')).toEqual({ ...appliance, recipeCount: 0 });
    const change = async (payload: object) => {
      const response = await inject(
        'PUT',
        `/api/appliances/${appliance.id}`,
        payload,
      );
      expect(response.statusCode).toBe(200);
      expect(await byName('грил')).toEqual({
        ...response.json().appliance,
        recipeCount: 0,
      });
      return response.json().appliance;
    };

    expect(await change({ enabled: false })).toEqual({
      ...appliance,
      enabled: false,
    });
    expect(await change({ manual: 'Grill: 200 °C' })).toEqual({
      ...appliance,
      enabled: false,
      manual: 'Grill: 200 °C',
    });
    expect(await change({ manual: null })).toEqual({
      ...appliance,
      enabled: false,
      manual: null,
    });
  });

  it('refuses a manual of more than 4000 characters', async () => {
    const sousVide = await byName('sous vide');
    const manual = 'о'.repeat(4001);

    expect(
      (await inject('POST', '/api/appliances', { name: 'грил', manual }))
        .statusCode,
    ).toBe(400);
    expect(
      (await inject('PUT', `/api/appliances/${sousVide.id}`, { manual }))
        .statusCode,
    ).toBe(400);
    expect(await byName('sous vide')).toEqual(sousVide);
  });

  it('refuses a blank name and one the household already has (any case)', async () => {
    expect(
      (await inject('POST', '/api/appliances', { name: '   ' })).statusCode,
    ).toBe(400);

    const duplicate = await inject('POST', '/api/appliances', {
      name: 'Sous Vide',
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({
      error: 'conflict',
      code: 'appliance_exists',
    });
  });

  it('removes an appliance', async () => {
    const blender = await byName('пасатор');

    const response = await inject('DELETE', `/api/appliances/${blender.id}`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      appliance: {
        id: blender.id,
        name: 'пасатор',
        description: null,
        manual: null,
        enabled: true,
      },
      recipeIds: [],
    });
    expect((await list()).map((a) => a.name)).not.toContain('пасатор');
    expect(
      (await inject('DELETE', `/api/appliances/${blender.id}`)).statusCode,
    ).toBe(404);
  });

  it('answers 404 for an unknown appliance', async () => {
    const response = await inject('PUT', `/api/appliances/${UNKNOWN_ID}`, {
      enabled: false,
    });
    expect(response.statusCode).toBe(404);
  });
});

async function createRecipe(
  title: string,
  appliance?: string,
): Promise<Recipe> {
  const response = await inject(
    'POST',
    '/api/recipes',
    recipe(title, appliance),
  );
  expect(response.statusCode).toBe(201);
  return response.json().recipe;
}

function recipe(title: string, appliance?: string) {
  return {
    title,
    servings: 4,
    steps: [{ text: 'Изпечи.' }],
    tags: [],
    ingredients: [],
    ...(appliance === undefined ? {} : { appliance }),
  };
}

async function readRecipe(id: string): Promise<Recipe> {
  const response = await inject('GET', `/api/recipes/${id}`);
  expect(response.statusCode).toBe(200);
  return response.json().recipe;
}

async function archivedRecipe(
  title: string,
  appliance?: string,
): Promise<Recipe> {
  const { id } = await createRecipe(title, appliance);
  const response = await inject('POST', `/api/recipes/${id}/archive`);
  expect(response.statusCode).toBe(200);
  return response.json().recipe;
}

describe('the recipes of an appliance', () => {
  it('are counted in the list, the archived too', async () => {
    await createRecipe('Картофи', 'sous vide');
    await archivedRecipe('Стари картофи', 'Sous Vide');
    await createRecipe('Палачинки');

    const counts = new Map(
      (await list()).map(({ name, recipeCount }) => [name, recipeCount]),
    );

    expect(counts.get('sous vide')).toBe(2);
    expect(counts.get('пасатор')).toBe(0);
  });

  it('are without it when it is removed, as no edit of theirs', async () => {
    const sousVide = await byName('sous vide');
    const potatoes = await createRecipe('Картофи', 'sous vide');
    const archived = await archivedRecipe('Стари картофи', 'sous vide');
    const soup = await createRecipe('Супа', 'пасатор');

    const response = await inject('DELETE', `/api/appliances/${sousVide.id}`);

    const removed = removedApplianceResponseSchema.parse(response.json());
    expect(removed.recipeIds.toSorted()).toEqual(
      [potatoes.id, archived.id].toSorted(),
    );
    for (const before of [potatoes, archived]) {
      const { appliance: _removed, ...rest } = before;
      // `updatedAt` is the one from before.
      expect(await readRecipe(before.id)).toEqual(rest);
    }
    expect(await readRecipe(soup.id)).toEqual(soup);
  });

  it('come back with it, except the one that took another meanwhile', async () => {
    const sousVide = await byName('sous vide');
    const manual = 'яйца: 63 °C, 60 мин\nпържола: 56 °C, 2 ч';
    await inject('PUT', `/api/appliances/${sousVide.id}`, { manual });
    const potatoes = await createRecipe('Картофи', 'sous vide');
    const archived = await archivedRecipe('Стари картофи', 'sous vide');
    const soup = await createRecipe('Супа', 'sous vide');
    const { appliance, recipeIds } = removedApplianceResponseSchema.parse(
      (await inject('DELETE', `/api/appliances/${sousVide.id}`)).json(),
    );
    const changed = await inject(
      'PUT',
      `/api/recipes/${soup.id}`,
      recipe('Супа', 'пасатор'),
    );
    expect(changed.statusCode).toBe(200);

    const response = await inject('POST', '/api/appliances', {
      name: appliance.name,
      manual: appliance.manual,
      enabled: appliance.enabled,
      recipeIds: [...recipeIds, UNKNOWN_ID],
    });

    expect(response.statusCode).toBe(201);
    expect(await readRecipe(potatoes.id)).toEqual(potatoes);
    expect(await readRecipe(archived.id)).toEqual(archived);
    expect(await readRecipe(soup.id)).toEqual(changed.json().recipe);
    expect(await byName('sous vide')).toMatchObject({ manual, recipeCount: 2 });
  });
});

describe('an appliance deleted while a recipe for it is being written', () => {
  const remove = (id: string) => () =>
    inject('DELETE', `/api/appliances/${id}`);

  it('is taken off a new recipe written first, which comes back with „Върни“', async () => {
    const sousVide = await byName('sous vide');
    const sauce = await createRecipe('Сос');

    const [written, removed] = await overlapping(
      app.db,
      sauce.id,
      () =>
        inject('POST', '/api/recipes', {
          ...recipe('Картофи', 'sous vide'),
          linkedRecipes: [{ id: sauce.id }],
        }),
      remove(sousVide.id),
    );

    expect(written.statusCode).toBe(201);
    const { id } = written.json().recipe;
    expect(removed.statusCode).toBe(200);
    expect(removed.json().recipeIds).toEqual([id]);
    expect(await readRecipe(id)).not.toHaveProperty('appliance');
  });

  it('is taken off a recipe changed to it first', async () => {
    const sousVide = await byName('sous vide');
    const { id } = await createRecipe('Картофи');

    const [written, removed] = await overlapping(
      app.db,
      id,
      () => inject('PUT', `/api/recipes/${id}`, recipe('Картофи', 'sous vide')),
      remove(sousVide.id),
    );

    expect(written.statusCode).toBe(200);
    expect(removed.json().recipeIds).toEqual([id]);
    expect(await readRecipe(id)).not.toHaveProperty('appliance');
  });

  it('refuses a recipe written after it', async () => {
    const sousVide = await byName('sous vide');
    const held = await createRecipe('Стари картофи', 'sous vide');

    const [removed, written] = await overlapping(
      app.db,
      held.id,
      remove(sousVide.id),
      () => inject('POST', '/api/recipes', recipe('Картофи', 'sous vide')),
    );

    expect(removed.statusCode).toBe(200);
    expect(written.statusCode).toBe(400);
    expect(written.json()).toMatchObject({ error: 'invalid_reference' });
  });
});

describe('the migration to a link from the recipe', () => {
  it('links by name in any case, the archived too, and leaves a recipe of an unknown appliance without one', async () => {
    const potatoes = await createRecipe('Картофи');
    const archived = await archivedRecipe('Стари картофи');
    const unknown = await createRecipe('Гювеч');
    const none = await createRecipe('Палачинки');
    await testDb().transaction(async (tx) => {
      await tx.execute(sql`alter table recipe drop column appliance_id`);
      await tx.execute(sql`alter table recipe add column appliance text`);
      for (const [id, name] of [
        [potatoes.id, 'Пасатор'],
        [archived.id, 'sous vide'],
        [unknown.id, 'тенджера под налягане'],
      ]) {
        await tx.execute(
          sql`update recipe set appliance = ${name} where id = ${id}`,
        );
      }
      await rerunMigration(tx, '_recipe_appliance_id');
    });

    expect(await readRecipe(potatoes.id)).toEqual({
      ...potatoes,
      appliance: 'пасатор',
    });
    expect(await readRecipe(archived.id)).toEqual({
      ...archived,
      appliance: 'sous vide',
    });
    expect(await readRecipe(unknown.id)).toEqual(unknown);
    expect(await readRecipe(none.id)).toEqual(none);
  });
});

describe('the migration to a short name and a description', () => {
  /** An appliance as it was before: everything in its name. */
  async function old(name: string): Promise<string> {
    const response = await inject('POST', '/api/appliances', { name });
    expect(response.statusCode).toBe(201);
    return response.json().appliance.id;
  }

  async function migrated(id: string) {
    const found = (await list()).find((appliance) => appliance.id === id);
    return [found?.name, found?.description];
  }

  it.each([
    ['грил (Tefal GC712) — до 6 порции', 'грил', 'Tefal GC712; до 6 порции'],
    ['грил (Tefal GC712)', 'грил', 'Tefal GC712'],
    ['грил — до 6 порции', 'грил', 'до 6 порции'],
    ['грил', 'грил', null],
    [
      'грил — до 6 порции (по 100 г) — без риба',
      'грил',
      'до 6 порции (по 100 г) — без риба',
    ],
    [
      'грил (Tefal (2024)) — до 6 порции (по 100 г)',
      'грил',
      'Tefal (2024); до 6 порции (по 100 г)',
    ],
    ['грил (Tefal) до 6 порции', 'грил', 'Tefal; до 6 порции'],
    ['грил (Tefal — до 6 порции', 'грил', 'Tefal — до 6 порции'],
    ['грил-тостер', 'грил-тостер', null],
  ])('splits „%s“', async (before, name, description) => {
    const id = await old(before);

    await rerunMigration(testDb(), '_seed_appliance_descriptions');

    expect(await migrated(id)).toEqual([name, description]);
  });

  it('keeps the whole names of appliances whose short ones are the same in any case', async () => {
    const ids = [];
    for (const name of [
      'грил (Tefal)',
      'Грил — за навън',
      'тостер',
      'Тостер (Bosch)',
      'уок (Ikea)',
    ]) {
      ids.push(await old(name));
    }

    await rerunMigration(testDb(), '_seed_appliance_descriptions');

    expect(await Promise.all(ids.map(migrated))).toEqual([
      ['грил (Tefal)', null],
      ['Грил — за навън', null],
      ['тостер', null],
      ['Тостер (Bosch)', null],
      ['уок', 'Ikea'],
    ]);
  });

  it('leaves the recipe at its appliance, as no edit of its', async () => {
    await old('грил (Tefal)');
    const before = await createRecipe('Картофи', 'грил (Tefal)');

    await rerunMigration(testDb(), '_seed_appliance_descriptions');

    expect(await readRecipe(before.id)).toEqual({
      ...before,
      appliance: 'грил',
    });
  });
});
