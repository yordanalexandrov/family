import type { Appliance, Recipe } from '@family/shared';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { callTool, connectChat, readTool } from '../../test/mcp.js';
import { DANI } from '../../test/users.js';

const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

/** An appliance as `list_appliances` gives it: whether it has a manual, without the text. */
type ChatAppliance = Omit<Appliance, 'manual'> & {
  hasManual: boolean;
  recipeCount: number;
};

function listed(
  { manual, ...appliance }: Appliance,
  recipeCount = 0,
): ChatAppliance {
  return { ...appliance, hasManual: manual !== null, recipeCount };
}

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  await app.ready();
});

afterAll(() => app.close());

it('list_appliances gives every appliance and says which are on', async () => {
  for (const payload of [
    {
      name: 'Мултикукър (пробен)',
      description: 'Ninja; на пара',
      manual: 'Steam: 10 мин',
    },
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

  const { appliances } = await readTool<{ appliances: ChatAppliance[] }>(
    chat,
    'list_appliances',
  );

  expect(appliances.slice(-2)).toEqual([
    {
      id: expect.any(String),
      name: 'Мултикукър (пробен)',
      description: 'Ninja; на пара',
      enabled: true,
      hasManual: true,
      recipeCount: 0,
    },
    {
      id: expect.any(String),
      name: 'Грил (пробен)',
      description: null,
      enabled: false,
      hasManual: false,
      recipeCount: 0,
    },
  ]);
  // The seeded ones are there too.
  expect(appliances.length).toBeGreaterThan(2);
});

it('list_appliances and get_appliance only read', async () => {
  const chat = await connectChat(app);

  const { tools } = await chat.listTools();

  for (const read of ['list_appliances', 'get_appliance']) {
    expect(tools.find(({ name }) => name === read)).toMatchObject({
      annotations: { readOnlyHint: true },
    });
  }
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

async function listAppliances(chat: Client): Promise<ChatAppliance[]> {
  const { appliances } = await readTool<{ appliances: ChatAppliance[] }>(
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
      listed(waffleMaker),
      listed(grill),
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
    expect(await listAppliances(chat)).toContainEqual(listed(existing));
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
    expect(await listAppliances(chat)).toContainEqual(listed(cleared));
  });
});

describe('the manual of an appliance', () => {
  const MANUAL = 'Bake: 160–200 °C\n\nриба: ниво 3, 10–12 мин';

  async function addWithManual(chat: Client): Promise<Appliance> {
    const { appliance } = await readTool<{ appliance: Appliance }>(
      chat,
      'add_appliance',
      { name: 'вафленик', description: 'Tefal', manual: ` ${MANUAL}\n` },
    );
    return appliance;
  }

  it('is stored with its new lines, replaced and cleared without touching the rest, and update_appliance gives the old one', async () => {
    const chat = await connectChat(app);
    const added = await addWithManual(chat);
    expect(added).toMatchObject({ description: 'Tefal', manual: MANUAL });
    const update = (change: object) =>
      readTool(chat, 'update_appliance', { applianceId: added.id, ...change });

    const replaced = { ...added, manual: `${MANUAL}\nпиле: ниво 2, 25 мин` };
    expect(await update({ manual: replaced.manual })).toEqual({
      appliance: replaced,
      previous: added,
    });
    const cleared = { ...added, manual: null };
    expect(await update({ manual: null })).toEqual({
      appliance: cleared,
      previous: replaced,
    });
    expect(await listAppliances(chat)).toContainEqual(listed(cleared));
  });

  it('is read whole with get_appliance, with the number of recipes, the archived too; the list has no text of it', async () => {
    const chat = await connectChat(app);
    const added = await addWithManual(chat);
    await createRecipe('Гофрети', added.name);
    await archiveRecipe((await createRecipe('Стари гофрети', added.name)).id);

    expect(
      await readTool(chat, 'get_appliance', { applianceId: added.id }),
    ).toEqual({ appliance: { ...added, recipeCount: 2 } });
    const list = await callTool(chat, 'list_appliances');
    expect(JSON.parse(list.text).appliances).toContainEqual(listed(added, 2));
    expect(list.text).not.toContain('Bake');
  });

  it('is refused when it is longer than 4000 characters, and nothing is written', async () => {
    const chat = await connectChat(app);
    const added = await addWithManual(chat);
    const manual = 'о'.repeat(4001);

    for (const [tool, input] of [
      ['add_appliance', { name: 'грил', manual }],
      ['update_appliance', { applianceId: added.id, enabled: false, manual }],
    ] as const) {
      const answer = await callTool(chat, tool, input);
      expect(answer.refused).toBe(true);
      expect(answer.text).toMatch(/manual: .*4000/);
    }

    const appliances = await listAppliances(chat);
    expect(appliances).toContainEqual(listed(added));
    expect(appliances.map(({ name }) => name)).not.toContain('грил');
  });

  it('is not in the refusal of a taken name', async () => {
    const chat = await connectChat(app);
    const added = await addWithManual(chat);

    const answer = await callTool(chat, 'add_appliance', { name: 'Вафленик' });

    expect(answer.refused).toBe(true);
    expect(answer.text).toContain(added.id);
    expect(answer.text).not.toContain('Bake');
  });
});

it('the log has the calls about a manual, not its text', async () => {
  const lines: string[] = [];
  const logged = buildTestApp({
    auth: MCP_AUTH,
    logger: { level: 'trace', stream: { write: (line) => lines.push(line) } },
  });
  try {
    const chat = await connectChat(logged);
    const { appliance } = await readTool<{ appliance: Appliance }>(
      chat,
      'add_appliance',
      { name: 'вафленик', manual: 'тайна' },
    );
    const applianceId = appliance.id;
    await readTool(chat, 'get_appliance', { applianceId });
    await readTool(chat, 'update_appliance', {
      applianceId,
      manual: 'друга тайна',
    });
    await callTool(chat, 'update_appliance', {
      applianceId,
      manual: 'тайна'.repeat(1000),
    });

    const calls = lines
      .map((line) => JSON.parse(line))
      .filter(({ msg }) => msg === 'mcp tool')
      .map(({ tool, outcome, applianceId }) => [tool, outcome, applianceId]);
    expect(calls).toEqual([
      ['add_appliance', 'ok', applianceId],
      ['get_appliance', 'ok', applianceId],
      ['update_appliance', 'ok', applianceId],
      ['update_appliance', 'refused', undefined],
    ]);
    expect(lines.join('')).not.toContain('тайна');
  } finally {
    await logged.close();
  }
});

it('get_appliance refuses an appliance it does not know and says where the ids are', async () => {
  const chat = await connectChat(app);

  const answer = await callTool(chat, 'get_appliance', {
    applianceId: UNKNOWN_ID,
  });

  expect(answer.refused).toBe(true);
  expect(answer.text).toMatch(/Няма уред.*list_appliances/);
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
      expect(await listAppliances(chat)).toContainEqual(listed(appliance));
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
    expect(await listAppliances(chat)).toContainEqual(
      listed({ ...added, name }, 2),
    );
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
    expect(await listAppliances(chat)).toContainEqual(listed(added, 1));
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

it('deleting waits for a yes, with the number of recipes; renaming does not', async () => {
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

describe('what the chat is told about a manual', () => {
  async function told(tool: string): Promise<string> {
    const { tools } = await (await connectChat(app)).listTools();
    return JSON.stringify(tools.find(({ name }) => name === tool));
  }

  it('the first one is stored at „запиши го“, replacing one waits for a yes to the difference', async () => {
    for (const tool of ['add_appliance', 'update_appliance']) {
      expect(await told(tool)).toMatch(/покажи.*„запиши го“/);
    }
    expect(await told('update_appliance')).toMatch(
      /замяна или махане на записано упътване.*get_appliance.*разлика.*„да“/,
    );
    const chat = await connectChat(app);
    expect(chat.getInstructions()).toMatch(/замяна на упътване.*„да“/);
  });

  it('it comes from the book of the exact model, in Bulgarian and °C, with nothing made up', async () => {
    for (const tool of ['add_appliance', 'update_appliance']) {
      const text = await told(tool);
      expect(text).toMatch(/книжката на точния модел/);
      expect(text).toMatch(/На български, в °C/);
      expect(text).toMatch(/не измисляй/);
    }
  });

  it('it is read before a recipe for the appliance, and the step has the function, degrees, level and time', async () => {
    for (const tool of ['create_recipe', 'update_recipe']) {
      expect(await told(tool)).toMatch(
        /get_appliance.*функцията, градусите, нивото и времето/,
      );
    }
    const chat = await connectChat(app);
    expect(chat.getInstructions()).toMatch(/упътването му \(`get_appliance`\)/);
  });
});
