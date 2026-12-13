import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  type Tool as ListedTool,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { ServiceRefusal } from '../services/errors.js';
import { buildInstructions } from './instructions.js';
import type { Tool, ToolGroup, ToolSubject } from './tool.js';

export interface McpServerOptions {
  groups: ToolGroup[];
  db: Db;
  log: Pick<FastifyBaseLogger, 'info' | 'error'>;
}

/** Enough wrong fields for the chat to fix the call; the rest come with the next attempt. */
const MAX_ISSUES = 10;

const { localeError: inBulgarian } = z.locales.bg();

/**
 * The MCP server over `groups`, for one connection. Every call goes through {@link callTool}, so a tool only does its
 * work: validation, refusals and the log are the same for all. The low-level `Server` of the SDK, because `McpServer`
 * answers an invalid input in English and passes the message of any error on to the chat.
 */
export function createMcpServer({ groups, db, log }: McpServerOptions): Server {
  const tools = new Map(
    groups.flatMap((group) => group.tools).map((tool) => [tool.name, tool]),
  );
  const server = new Server(
    { name: 'family', title: 'Семейна платформа', version: '1.0.0' },
    { capabilities: { tools: {} }, instructions: buildInstructions(groups) },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...tools.values()].map(describeTool),
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const tool = tools.get(params.name);
    return tool
      ? callTool(tool, params.arguments ?? {}, { db, log })
      : refusal('Няма такъв инструмент. Вземи списъка с инструментите пак.');
  });
  return server;
}

function describeTool(tool: Tool): ListedTool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.input, {
      io: 'input',
    }) as ListedTool['inputSchema'],
    annotations: tool.annotations,
  };
}

/** Runs one call and logs the tool, how it ended and its record; never the e-mail, the token or any content. */
async function callTool(
  tool: Tool,
  args: unknown,
  { db, log }: Pick<McpServerOptions, 'db' | 'log'>,
): Promise<CallToolResult> {
  let subject: ToolSubject = {};
  const line = (outcome: 'ok' | 'refused' | 'failed') => ({
    tool: tool.name,
    outcome,
    ...subject,
  });

  const input = tool.input.safeParse(args, { error: inBulgarian });
  if (!input.success) {
    log.info(line('refused'), 'mcp tool');
    return refusal(invalidInput(input.error));
  }
  try {
    const data = await tool.run(
      {
        db,
        about: (record) => {
          subject = { ...subject, ...record };
        },
      },
      input.data,
    );
    log.info(line('ok'), 'mcp tool');
    return { content: [{ type: 'text', text: JSON.stringify(data) }] };
  } catch (error) {
    if (error instanceof ServiceRefusal) {
      log.info(line('refused'), 'mcp tool');
      const { message, details } = error;
      return refusal(
        Object.keys(details).length === 0
          ? message
          : `${message}\n${JSON.stringify(details)}`,
      );
    }
    log.error({ ...line('failed'), error: withoutContent(error) }, 'mcp tool');
    return refusal(
      'Грешка в платформата, не в заявката. Провери дали промяната е записана, преди да опиташ пак.',
    );
  }
}

function refusal(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

function invalidInput({ issues }: z.ZodError): string {
  const lines = issues
    .slice(0, MAX_ISSUES)
    .map(({ path, message }) =>
      path.length === 0 ? `- ${message}` : `- ${path.join('.')}: ${message}`,
    );
  return `Невалидни данни, нищо не е направено. Поправи и извикай пак:\n${lines.join('\n')}`;
}

/**
 * An unexpected error for the log without its message: that of a failed query carries the values, i.e. the content of
 * a recipe. The stack starts with the message, so only what follows it is kept.
 */
function withoutContent(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { name: typeof error };
  }
  const { name, message, stack = '', cause } = error;
  const start = stack.indexOf(message);
  return {
    name,
    code: (error as { code?: unknown }).code,
    at: start < 0 ? undefined : stack.slice(start + message.length).trim(),
    ...(cause === undefined ? {} : { cause: withoutContent(cause) }),
  };
}
