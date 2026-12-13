import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { NotFoundError, refuse } from '../services/errors.js';
import { testDb } from '../test/db.js';
import { callTool } from '../test/mcp.js';
import { createMcpServer } from './server.js';
import { defineTool, READ_ONLY, type ToolGroup } from './tool.js';

const RECIPE_ID = '44444444-4444-4444-8444-444444444444';

/** One tool with every way a call can end; the specs of the real tools assert only their own refusals. */
const groups: ToolGroup[] = [
  {
    topic: 'Проба',
    instructions: 'Правило за пробата.',
    tools: [
      defineTool({
        name: 'probe',
        title: 'Проба',
        description: 'Пробен инструмент.',
        input: z.strictObject({
          id: z.uuid(),
          end: z.enum(['ok', 'missing', 'taken', 'bug']),
          note: z.string().max(40).default('без бележка'),
        }),
        annotations: READ_ONLY,
        async run(context, { id, end, note }) {
          context.about({ recipeId: id });
          if (end === 'missing') {
            throw new NotFoundError('Няма такава рецепта. Потърси я пак.');
          }
          if (end === 'taken') {
            throw refuse('appliance_exists', 'Вече го има.');
          }
          if (end === 'bug') {
            throw Object.assign(new Error(`select failed for ${note}`), {
              code: '42P01',
            });
          }
          return { note };
        },
      }),
    ],
  },
];

async function connect() {
  const log: { level: string; fields: object }[] = [];
  const server = createMcpServer({
    groups,
    db: testDb(),
    log: {
      info: (fields: object) => log.push({ level: 'info', fields }),
      error: (fields: object) => log.push({ level: 'error', fields }),
    },
  });
  const chat = new Client({ name: 'spec', version: '0' });
  const [chatSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await chat.connect(chatSide);
  return { chat, log };
}

it('lists a tool with its input schema and annotations, and its rules in the instructions', async () => {
  const { chat } = await connect();

  const { tools } = await chat.listTools();

  expect(tools).toMatchObject([
    {
      name: 'probe',
      title: 'Проба',
      inputSchema: {
        type: 'object',
        // `note` has a default, so the chat may leave it out.
        required: ['id', 'end'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
  ]);
  expect(chat.getInstructions()).toContain('Правило за пробата.');
});

it('answers with the data as JSON and logs the tool and the record, not the content', async () => {
  const { chat, log } = await connect();

  const answer = await callTool(chat, 'probe', {
    id: RECIPE_ID,
    end: 'ok',
    note: 'тайна',
  });

  expect(answer).toEqual({ refused: false, text: '{"note":"тайна"}' });
  expect(log).toEqual([
    {
      level: 'info',
      fields: { tool: 'probe', outcome: 'ok', recipeId: RECIPE_ID },
    },
  ]);
});

it('turns a refusal of a service into an answer with its text', async () => {
  const { chat, log } = await connect();

  expect(
    await callTool(chat, 'probe', { id: RECIPE_ID, end: 'missing' }),
  ).toEqual({ refused: true, text: 'Няма такава рецепта. Потърси я пак.' });
  expect(log).toEqual([
    {
      level: 'info',
      fields: { tool: 'probe', outcome: 'refused', recipeId: RECIPE_ID },
    },
  ]);
});

it('adds the details of a refusal as JSON under its text', async () => {
  const { chat } = await connect();

  expect(
    await callTool(chat, 'probe', { id: RECIPE_ID, end: 'taken' }),
  ).toEqual({
    refused: true,
    text: 'Вече го има.\n{"code":"appliance_exists"}',
  });
});

it('refuses an invalid input in Bulgarian, naming every wrong field', async () => {
  const { chat, log } = await connect();

  const { refused, text } = await callTool(chat, 'probe', {
    id: 'няма',
    end: 'ok',
    ноте: 'x',
  });

  expect(refused).toBe(true);
  expect(text).toMatch(/Поправи/);
  expect(text).toMatch(/^- id: .*[а-я]/m);
  expect(text).toContain('ноте');
  expect(text).not.toMatch(/Invalid|Unrecognized/);
  expect(log).toEqual([
    { level: 'info', fields: { tool: 'probe', outcome: 'refused' } },
  ]);
});

it('refuses an unknown tool', async () => {
  const { chat } = await connect();

  const { refused, text } = await callTool(chat, 'delete_everything');

  expect(refused).toBe(true);
  expect(text).toMatch(/Няма такъв инструмент/);
});

it('tells the chat nothing about a bug and logs it without its message', async () => {
  const { chat, log } = await connect();

  const { refused, text } = await callTool(chat, 'probe', {
    id: RECIPE_ID,
    end: 'bug',
    note: 'тайна',
  });

  expect(refused).toBe(true);
  expect(text).not.toContain('select failed');
  expect(log).toMatchObject([
    {
      level: 'error',
      fields: {
        tool: 'probe',
        outcome: 'failed',
        recipeId: RECIPE_ID,
        error: { name: 'Error', code: '42P01' },
      },
    },
  ]);
  expect(JSON.stringify(log)).not.toContain('тайна');
  expect(JSON.stringify(log)).toContain('server.spec.ts');
});
