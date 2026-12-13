import type { FastifyRequest } from 'fastify';

/**
 * Whether a request targets the API (`/api/*`), the part behind Access and the acting user.
 * Judged by the matched route, not the raw URL: the router decodes `/%61pi/users` to `/api/users`,
 * the raw URL keeps it encoded. Unmatched requests (404) fall back to the raw URL.
 */
export function isApiRequest(request: FastifyRequest): boolean {
  return (request.routeOptions.url ?? request.url).startsWith('/api/');
}

/** The path of the external chat (GLOSSARY: Външен чат, ADR-0018). */
export const MCP_PATH = '/mcp';

/**
 * Whether a request targets the MCP server, behind an Access application of its own. Judged by the matched route like
 * {@link isApiRequest}; without the route (no MCP audience) the path is an ordinary 404.
 */
export function isMcpRequest(request: FastifyRequest): boolean {
  return request.routeOptions.url === MCP_PATH;
}
