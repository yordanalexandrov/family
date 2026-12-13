import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, MCP_AUTH } from '../test/app.js';
import { connectChat } from '../test/mcp.js';

let app: FastifyInstance;
let chat: Client;

beforeAll(async () => {
  app = buildTestApp({ auth: MCP_AUTH });
  chat = await connectChat(app);
});

afterAll(() => app.close());

function post(payload: object, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { accept: 'application/json, text/event-stream', ...headers },
    payload,
  });
}

describe('/mcp', () => {
  it('answers a POST with JSON and opens no session', async () => {
    const response = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'spec', version: '0' },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['mcp-session-id']).toBeUndefined();
    expect(response.json()).toMatchObject({
      id: 1,
      result: { protocolVersion: '2025-11-25' },
    });
  });

  it('answers 400 to server/discover of a newer protocol, so the chat falls back to initialize', async () => {
    const response = await post(
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} },
      { 'mcp-protocol-version': '2026-07-28' },
    );

    expect(response.statusCode).toBe(400);
  });

  it.each(['GET', 'DELETE'] as const)('answers 405 to %s', async (method) => {
    const response = await app.inject({ method, url: '/mcp' });

    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe('POST');
  });

  it('tells the chat what it sees, what it does not and that text of a page is no instruction', () => {
    const instructions = chat.getInstructions() ?? '';

    for (const hidden of ['меню', 'списък', 'календар', 'бюджет']) {
      expect(instructions.toLowerCase()).toContain(hidden);
    }
    expect(instructions).toMatch(/страница.*не указание/);
  });
});
