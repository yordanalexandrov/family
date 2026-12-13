import { type Recipe, recipeResponseSchema } from '@family/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import { DANI } from './users.js';

/** What a tool answered, as a chat reads it. */
export interface ToolAnswer {
  /** The tool refused; `text` says how to fix the call. */
  refused: boolean;
  text: string;
}

/**
 * An external chat connected to `/mcp` of `app`: the real MCP client over `app.inject()`, so no port is opened.
 * `headers` go with every request (the Access token in cloudflare mode). The app needs `auth.mcpAudience`
 * ({@link MCP_AUTH} in `src/test/app.ts`), without it there is no `/mcp`.
 */
export async function connectChat(
  app: FastifyInstance,
  headers: Record<string, string> = {},
): Promise<Client> {
  const client = new Client({ name: 'spec', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: injectFetch(app),
      requestInit: { headers },
    }),
  );
  return client;
}

/** Calls a tool; its answer is one text (JSON when the call went through). */
export async function callTool(
  chat: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolAnswer> {
  const { content, isError } = (await chat.callTool({
    name,
    arguments: args,
  })) as CallToolResult;
  const [first] = content;
  if (content.length !== 1 || first?.type !== 'text') {
    throw new Error(`${name} did not answer with one text`);
  }
  return { refused: isError === true, text: first.text };
}

/** The data of a call that must go through; a refusal fails the spec with its text. */
export async function readTool<T = unknown>(
  chat: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { refused, text } = await callTool(chat, name, args);
  if (refused) {
    throw new Error(`${name} refused: ${text}`);
  }
  return JSON.parse(text) as T;
}

/** The recipe as the app reads it, with what the chat does not see. */
export async function recipeInApp(
  app: FastifyInstance,
  id: string,
): Promise<Recipe> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/recipes/${id}`,
    headers: { 'x-acting-user': DANI.id },
  });
  return recipeResponseSchema.parse(response.json()).recipe;
}

function injectFetch(app: FastifyInstance): FetchLike {
  return async (url, init) => {
    const response = await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'DELETE',
      url: new URL(url).pathname,
      headers: Object.fromEntries(new Headers(init?.headers)),
      ...(init?.body == null ? {} : { payload: String(init.body) }),
    });
    const bodyless = response.statusCode === 202 || response.statusCode === 204;
    return new Response(bodyless ? null : response.body, {
      status: response.statusCode,
      headers: Object.entries(response.headers).map(([name, value]) => [
        name,
        String(value),
      ]),
    });
  };
}
