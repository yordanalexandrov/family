import type { Ingredient } from '@family/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import seed from '../../db/seed/ingredients.json' with { type: 'json' };
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { connectChat, readTool } from '../../test/mcp.js';
import { DANI } from '../../test/users.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  await app.ready();
});

afterAll(() => app.close());

it('list_ingredients gives the whole registry, past the 50 of the search', async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/ingredients',
    headers: { 'x-acting-user': DANI.id },
    payload: { name: 'ябълков пробен оцет', unit: 'ml', aisle: 'spices' },
  });
  expect(response.statusCode).toBe(201);
  const chat = await connectChat(app);

  const { ingredients } = await readTool<{
    ingredients: Omit<Ingredient, 'id'>[];
  }>(chat, 'list_ingredients');

  expect(seed.ingredients.length).toBeGreaterThan(50);
  expect(ingredients).toHaveLength(seed.ingredients.length + 1);
  expect(ingredients).toContainEqual({
    name: 'ябълков пробен оцет',
    unit: 'ml',
    aisle: 'spices',
  });
});

it('list_ingredients only reads', async () => {
  const chat = await connectChat(app);

  const { tools } = await chat.listTools();

  expect(tools.find(({ name }) => name === 'list_ingredients')).toMatchObject({
    annotations: { readOnlyHint: true },
  });
});
