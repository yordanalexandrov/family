// PROTOTYPE, throwaway (#380, ADR-0018). Never merge.
// Question: do the real Claude and ChatGPT connect to an MCP server behind its own Access application
// with Managed OAuth, and does the ChatGPT plan allow a custom server with write tools?
// No database and no family data: recipes are made up, notes live in memory until restart.
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const TEAM_DOMAIN = required('MCP_TEAM_DOMAIN'); // https://<team>.cloudflareaccess.com
const AUD = required('MCP_AUD'); // AUD of the MCP application only, never family's
const PORT = Number(process.env.MCP_PORT ?? 18098);
const MAX_BODY = 100_000;

const jwks = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', TEAM_DOMAIN));

const recipes = [
  {
    id: 'r1',
    title: 'Пробна леща чорба',
    servings: 4,
    ingredients: ['300 г леща', '1 морков', '1 глава лук'],
    steps: ['Свари лещата.', 'Добави зеленчуците и вари още 20 минути.'],
  },
  {
    id: 'r2',
    title: 'Пробна мусака',
    servings: 6,
    ingredients: ['1 кг картофи', '500 г кайма', '400 г кисело мляко'],
    steps: ['Запържи каймата.', 'Нареди с картофите и печи на 180 °C.'],
  },
  {
    id: 'r3',
    title: 'Пробен таратор',
    servings: 2,
    ingredients: ['400 г кисело мляко', '1 краставица', '1 скилидка чесън'],
    steps: ['Настържи краставицата.', 'Разбий млякото с вода и смеси.'],
  },
];
const notes: { at: string; text: string }[] = [];

/** One JSON line per event. No token, e-mail or tool argument ever goes in. */
const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));

const reply = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});

function buildServer(): McpServer {
  const server = new McpServer(
    { name: 'family-recipes-prototype', version: '0.0.1' },
    {
      instructions:
        'Пробен сървър с измислени рецепти. add_test_note пише само в паметта на сървъра.',
    },
  );
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    'search_recipes',
    {
      title: 'Търси рецепти',
      description:
        'Търси в пробните рецепти по част от заглавието. Празна заявка връща всички.',
      inputSchema: { query: z.string().max(100).default('') },
      annotations: readOnly,
    },
    async ({ query }) =>
      reply(
        recipes
          .filter((r) => r.title.toLowerCase().includes(query.toLowerCase()))
          .map(({ id, title }) => ({ id, title })),
      ),
  );
  server.registerTool(
    'get_recipe',
    {
      title: 'Прочети рецепта',
      description: 'Връща една пробна рецепта по id от search_recipes.',
      inputSchema: { id: z.string().max(20) },
      annotations: readOnly,
    },
    async ({ id }) => {
      const recipe = recipes.find((r) => r.id === id);
      return recipe
        ? reply(recipe)
        : { ...reply({ error: 'Няма такава рецепта' }), isError: true };
    },
  );
  // The only way to see whether a ChatGPT plan allows writes. Touches nothing but this process's memory.
  server.registerTool(
    'add_test_note',
    {
      title: 'Запиши пробна бележка',
      description:
        'Записва кратка пробна бележка в паметта на пробния сървър и връща всички бележки.',
      inputSchema: { text: z.string().min(1).max(200) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ text }) => {
      notes.push({ at: new Date().toISOString(), text });
      if (notes.length > 50) notes.shift();
      log('WRITE_OK', { notes: notes.length });
      return reply({ saved: true, notes });
    },
  );
  return server;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const send = (res: ServerResponse, status: number, error: string) =>
  res
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify({ error }));

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').split('?')[0];
  const token = req.headers['cf-access-jwt-assertion'];
  // Logged before any check: an attempt that leaves no line here never got past Cloudflare.
  log('request', {
    method: req.method,
    path,
    agent: req.headers['user-agent'],
    accept: req.headers.accept,
    protocol: req.headers['mcp-protocol-version'],
    accessJwt: typeof token === 'string',
  });
  res.on('finish', () =>
    log('response', {
      status: res.statusCode,
      type: res.getHeader('content-type'),
    }),
  );

  if (typeof token !== 'string') return send(res, 401, 'missing_access_token');
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: TEAM_DOMAIN,
      audience: AUD,
      algorithms: ['RS256'],
    });
    log('jwt_ok', {
      hasEmail: typeof payload.email === 'string',
      type: payload.type,
      secondsLeft: (payload.exp ?? 0) - Math.floor(Date.now() / 1000),
    });
  } catch (error) {
    log('jwt_rejected', { code: (error as { code?: string }).code });
    return send(res, 401, 'invalid_access_token');
  }

  if (path !== '/mcp') return send(res, 404, 'not_found');
  // Stateless: no session and no server-initiated stream, so only POST is meaningful.
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return send(res, 405, 'method_not_allowed');
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return send(res, 400, 'bad_json');
  }
  for (const message of Array.isArray(body) ? body : [body]) {
    log('rpc', {
      method: message?.method,
      tool: message?.params?.name,
      client: message?.params?.clientInfo,
      protocolVersion: message?.params?.protocolVersion,
    });
  }
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

createServer((req, res) => {
  handle(req, res).catch((error) => {
    log('error', { message: String(error) });
    if (!res.headersSent) send(res, 500, 'internal_error');
  });
}).listen(PORT, '127.0.0.1', () => log('listening', { port: PORT }));
