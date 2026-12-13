import type { Appliance } from '@family/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../../test/app.js';
import { connectChat, readTool } from '../../test/mcp.js';
import { DANI } from '../../test/users.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  await app.ready();
});

afterAll(() => app.close());

it('list_appliances gives every appliance and says which are on', async () => {
  for (const payload of [
    { name: 'Мултикукър (пробен)' },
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

  const { appliances } = await readTool<{ appliances: Appliance[] }>(
    chat,
    'list_appliances',
  );

  expect(appliances.slice(-2)).toEqual([
    { id: expect.any(String), name: 'Мултикукър (пробен)', enabled: true },
    { id: expect.any(String), name: 'Грил (пробен)', enabled: false },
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
