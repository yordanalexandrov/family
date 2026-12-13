import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { FastifyPluginAsync } from 'fastify';
import { createMcpServer } from '../mcp/server.js';
import { TOOL_GROUPS } from '../mcp/tool-groups.js';
import { MCP_PATH } from '../plugins/scope.js';

/** The request headers the protocol reads; the Access token and the rest stay out of the MCP server. */
const PROTOCOL_HEADERS = ['accept', 'content-type', 'mcp-protocol-version'];

/**
 * The MCP server of the external chat (GLOSSARY: Външен чат, ADR-0018), registered only with an MCP audience.
 * Streamable HTTP without sessions: every POST gets its own server and one JSON answer, so nothing is kept between
 * requests and there is no stream to GET. A chat of a newer protocol first asks `server/discover`; the transport
 * answers its unknown `mcp-protocol-version` with 400 and the chat goes on with `initialize`.
 */
export const mcpRoutes: FastifyPluginAsync = async (app) => {
  app.post(MCP_PATH, async (request, reply) => {
    const server = createMcpServer({
      groups: TOOL_GROUPS,
      db: app.db,
      log: request.log,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(
        new Request(new URL(MCP_PATH, 'http://localhost'), {
          method: 'POST',
          headers: PROTOCOL_HEADERS.flatMap((name): [string, string][] => {
            const value = request.headers[name];
            return typeof value === 'string' ? [[name, value]] : [];
          }),
        }),
        { parsedBody: request.body },
      );
      return reply
        .code(response.status)
        .headers(Object.fromEntries(response.headers))
        .send(await response.text());
    } finally {
      await server.close();
    }
  });

  app.route({
    method: ['GET', 'DELETE'],
    url: MCP_PATH,
    handler: (_request, reply) =>
      reply.code(405).header('allow', 'POST').send(),
  });
};
