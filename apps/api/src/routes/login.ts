import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

const querySchema = z.object({ next: z.string().optional().catch(undefined) });

/**
 * The way back in after the Cloudflare Access session expired. The PWA's service worker answers page navigations from
 * its cache, so a reload never reaches Access; a navigation here does, Access asks for the login, and once it lets the
 * request through this sends the browser back to the screen it came from.
 */
export const loginRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/api/login',
    { schema: { querystring: querySchema }, config: { actingUser: false } },
    async (request, reply) =>
      reply
        .header('cache-control', 'no-store')
        .redirect(localPath(request.query.next), 302),
  );
};

/** Any origin does: it only resolves `next` the way a browser would. */
const ORIGIN = 'http://app.invalid';

/** `next` when it is a path of this app, else `/`: the redirect must not lead to another site. */
function localPath(next: string | undefined): string {
  if (!next?.startsWith('/') || !URL.canParse(next, ORIGIN)) {
    return '/';
  }
  const url = new URL(next, ORIGIN);
  // `/.//evil.example` stays on the origin but normalizes to `//evil.example`, which a browser reads as another host.
  if (url.origin !== ORIGIN || url.pathname.startsWith('//')) {
    return '/';
  }
  return url.pathname + url.search + url.hash;
}
