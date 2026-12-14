import type { Appliance, ListedAppliance, Recipe } from '@family/shared';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { callTool, connectChat, readTool } from '../../test/mcp.js';
import { DANI } from '../../test/users.js';

const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  await app.ready();
});

afterAll(() => app.close());

it('list_appliances gives every appliance and says which are on', async () => {
  for (const payload of [
    { name: 'Мултикукър (пробен)', description: 'Ninja; на пара' },
    { name: 'Грил (пробен)', enabled: false },
  ]) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/appliances',
      headers: { 'x-acting-user': DANI.id },
      payload,
    });
    expect(response.statusCode).toBe(201);
  }
  const chat = await connectChat(app);

  const { appliances } = await readTool<{ appliances: ListedAppliance[] }>(
    chat,
    'list_appliances',
  );

  expect(appliances.slice(-2)).toEqual([
    {
      id: expect.any(String),
      name: 'Мултикукър (пробен)',
      description: 'Ninja; на пара',
      enabled: true,
      recipeCount: 0,
    },
    {
      id: expect.any(String),
      name: 'Грил (пробен)',
      description: null,
      enabled: false,
      recipeCount: 0,
    },
  ]);
  // The seeded ones are there too.
  expect(appliances.length).toBeGreaterThan(2);
});

it('list_appliances only reads', async () => {
  const chat = await connectChat(app);

  const { tools } = await chat.listTools();

  expect(tools.find(({ name }) => name === 'list_appliances')).toMatchObject({
    annotations: { readOnlyHint: true },
  });
});

/** A new appliance, added from the chat. */
async function addAppliance(
  chat: Client,
  name: string,
  enabled?: boolean,
): Promise<Appliance> {
  const { appliance } = await readTool<{ appliance: Appliance }>(
    chat,
    'add_appliance',
    { name, ...(enabled === undefined ? {} : { enabled }) },
  );
  return appliance;
}

async function listAppliances(chat: Client): Promise<ListedAppliance[]> {
  const { appliances } = await readTool<{ appliances: ListedAppliance[] }>(
    chat,
    'list_appliances',
  );
  return appliances;
}

/** A recipe for `appliance`, made in the app. */
async function createRecipe(
  title: string,
  appliance?: string,
): Promise<Recipe> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/recipes',
    headers: { 'x-acting-user': DANI.id },
    payload: {
      title,
      servings: 4,
      steps: [{ text: 'Изпечи.' }],
      tags: ['breakfast'],
      ingredients: [],
      appliance,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json().recipe;
}

async function archiveRecipe(id: string): Promise<Recipe> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/recipes/${id}/archive`,
    headers: { 'x-acting-user': DANI.id },
  });
  expect(response.statusCode).toBe(200);
  return getRecipe(id);
}

async function getRecipe(id: string): Promise<Recipe> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/recipes/${id}`,
    headers: { 'x-acting-user': DANI.id },
  });
  expect(response.statusCode).toBe(200);
  return response.json().recipe;
}

describe('add_appliance', () => {
  it('adds an appliance, on unless said otherwise', async () => {
    const chat = await connectChat(app);

    const waffleMaker = await addAppliance(chat, '  вафленик (пробен)  ');
    const grill = await addAppliance(chat, 'грил (пробен)', false);

    expect(waffleMaker).toMatchObject({
      name: 'вафленик (пробен)',
      enabled: true,
    });
    expect(grill).toMatchObject({ name: 'грил (пробен)', enabled: false });
    expect((await listAppliances(chat)).slice(-2)).toEqual([
      { ...waffleMaker, recipeCount: 0 },
      { ...grill, recipeCount: 0 },
    ]);
  });

  it('refuses a name the household has in any case and names the appliance', async () => {
    const chat = await connectChat(app);
    const existing = await addAppliance(chat, 'Вафленик (пробен)', false);

    const answer = await callTool(chat, 'add_appliance', {
      name: 'ВАФЛЕНИК (пробен)',
    });

    expect(answer.refused).toBe(true);
    expect(answer.text).toContain('„Вафленик (пробен)“');
    expect(answer.text).toContain(existing.id);
    expect(await listAppliances(chat)).toContainEqual({
      ...existing,
      recipeCount: 0,
    });
  });
});

describe('the description of an appliance', () => {
  it('is added, changed and cleared without touching the rest, and update_appliance gives the appliance as it was', async () => {
    const chat = await connectChat(app);
    const { appliance: added } = await readTool<{ appliance: Appliance }>(
      chat,
      'add_appliance',
      { name: 'вафленик', description: ' Tefal; 2 гофрети ' },
    );
    expect(added).toMatchObject({
      name: 'вафленик',
      description: 'Tefal; 2 гофрети',
    });
    const update = (change: object) =>
      readTool(chat, 'update_appliance', { applianceId: added.id, ...change });

    const longer = { ...added, description: 'Tefal SW853; 2 гофрети' };
    expect(await update({ description: longer.description })).toEqual({
      appliance: longer,
      previous: added,
    });
    const renamed = { ...longer, name: 'гофретник' };
    expect(await update({ name: 'гофретник' })).toEqual({
      appliance: renamed,
      previous: longer,
    });
    const cleared = { ...renamed, description: null };
    expect(await update({ description: null })).toEqual({
      appliance: cleared,
      previous: renamed,
    });
    expect(await listAppliances(chat)).toContainEqual({
      ...cleared,
      recipeCount: 0,
    });
  });
});

describe('update_appliance', () => {
  it('turns an appliance off and on again', async () => {
    const chat = await connectChat(app);
    const added = await addAppliance(chat, 'вафленик (пробен)');

    for (const enabled of [false, true]) {
      const { appliance } = await readTool<{ appliance: Appliance }>(
        chat,
        'update_appliance',
        { applianceId: added.id, enabled },
      );

      expect(appliance).toEqual({ ...added, enabled });
      expect(await listAppliances(chat)).toContainEqual({
        ...appliance,
        recipeCount: 0,
      });
    }
  });

  it('refuses an appliance it does not know and says where the ids are', async () => {
    const chat = await connectChat(app);

    const answer = await callTool(chat, 'update_appliance', {
      applianceId: UNKNOWN_ID,
      enabled: false,
    });

    expect(answer.refused).toBe(true);
    expect(answer.text).toMatch(/Няма уред.*list_appliances/);
  });

  it('refuses a call that changes nothing', async () => {
    const chat = await connectChat(app);
    const added = await addAppliance(chat, 'вафленик (пробен)');

    const answer = await callTool(chat, 'update_appliance', {
      applianceId: added.id,
    });

    expect(answer.refused).toBe(true);
    expect(answer.text).toContain('`description`');
  });

  it('shows the new name in the recipes for the appliance, the archived too, as no edit of theirs', async () => {
    const chat = await connectChat(app);
    const added = await addAppliance(chat, 'вафленик (пробен)');
    const waffles = await createRecipe('Гофрети', added.name);
    const archived = await archiveRecipe(
      (await createRecipe('Стари гофрети', added.name)).id,
    );
    const others = [
      await createRecipe('Пържени картофи', 'air fryer'),
      await createRecipe('Палачинки'),
    ];
    const name = 'вафленик (пробен) — 2 гофрети';

    const answer = await readTool(chat, 'update_appliance', {
      applianceId: added.id,
      name,
    });

    expect(answer).toEqual({
      appliance: { ...added, name },
      previous: added,
    });
    expect(await listAppliances(chat)).toContainEqual({
      ...added,
      name,
      recipeCount: 2,
    });
    // `updatedAt` is the one from before.
    for (const recipe of [waffles, archived]) {
      expect(await getRecipe(recipe.id)).toEqual({
        ...recipe,
        appliance: name,
      });
    }
    for (const recipe of others) {
      expect(await getRecipe(recipe.id)).toEqual(recipe);
    }
  });

  it('refuses a name another appliance has in any case, and changes nothing', async () => {
    const chat = await connectChat(app);
    const taken = await addAppliance(chat, 'Грил (пробен)');
    const added = await addAppliance(chat, 'вафленик (пробен)');
    const waffles = await createRecipe('Гофрети', added.name);

    const answer = await callTool(chat, 'update_appliance', {
      applianceId: added.id,
      name: 'ГРИЛ (пробен)',
      enabled: false,
    });

    expect(answer.refused).toBe(true);
    expect(answer.text).toContain('„Грил (пробен)“');
    expect(answer.text).toContain(taken.id);
    expect(await listAppliances(chat)).toContainEqual({
      ...added,
      recipeCount: 1,
    });
    expect(await getRecipe(waffles.id)).toEqual(waffles);
  });

  it('changes only the case of the name an appliance has', async () => {
    const chat = await connectChat(app);
    const added = await addAppliance(chat, 'вафленик (пробен)');
    const waffles = await createRecipe('Гофрети', added.name);

    const answer = await readTool(chat, 'update_appliance', {
      applianceId: added.id,
      name: 'Вафленик (Пробен)',
    });

    expect(answer).toEqual({
      appliance: { ...added, name: 'Вафленик (Пробен)' },
      previous: added,
    });
    expect((await getRecipe(waffles.id)).appliance).toBe('Вафленик (Пробен)');
  });
});

describe('delete_appliance', () => {
  it('removes the appliance and says how many recipes are left without one', async () => {
    const chat = await connectChat(app);
    const added = await addAppliance(chat, 'вафленик (пробен)');
    const waffles = await createRecipe('Гофрети', added.name);

    const answer = await readTool(chat, 'delete_appliance', {
      applianceId: added.id,
    });

    expect(answer).toEqual({ deleted: { ...added, recipeCount: 1 } });
    expect((await listAppliances(chat)).map(({ id }) => id)).not.toContain(
      added.id,
    );
    const { appliance: _removed, ...rest } = waffles;
    expect(await getRecipe(waffles.id)).toEqual(rest);
  });

  it('refuses an appliance it does not know', async () => {
    const chat = await connectChat(app);

    const answer = await callTool(chat, 'delete_appliance', {
      applianceId: UNKNOWN_ID,
    });

    expect(answer.refused).toBe(true);
    expect(answer.text).toMatch(/Няма уред.*list_appliances/);
  });

  it('is the only one marked destructive', async () => {
    const chat = await connectChat(app);

    const { tools } = await chat.listTools();

    const destructive = (name: string) =>
      tools.find((tool) => tool.name === name)?.annotations?.destructiveHint;
    expect(destructive('delete_appliance')).toBe(true);
    expect(destructive('add_appliance')).toBe(false);
    expect(destructive('update_appliance')).toBe(false);
  });
});

it('only deleting waits for a yes, with the number of recipes; renaming does not', async () => {
  const chat = await connectChat(app);

  const instructions = chat.getInstructions() ?? '';

  expect(instructions).toMatch(
    /Преди изтриване назови уреда и колко рецепти остават без него .*„да“/,
  );
  expect(instructions).toMatch(/преименувай.* без въпрос/);
});

it('the instructions and the tools ask for a short name and a separate description', async () => {
  const chat = await connectChat(app);

  const { tools } = await chat.listTools();

  expect(chat.getInstructions()).toMatch(/Името е кратко.*`description`/);
  const texts = JSON.stringify([chat.getInstructions(), tools]);
  expect(texts).not.toContain('вид (модел)');
});
