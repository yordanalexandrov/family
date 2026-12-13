import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../test/app.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = buildTestApp();
  await app.ready();
});

afterAll(() => app.close());

function login(query: string) {
  return app.inject({ method: 'GET', url: `/api/login${query}` });
}

describe('GET /api/login', () => {
  it.each(['/', '/recipes/abc/edit', '/menu?week=2026-W45#day-3'])(
    'sends the browser back to %s, without an acting user',
    async (next) => {
      const response = await login(`?next=${encodeURIComponent(next)}`);

      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(next);
      expect(response.headers['cache-control']).toBe('no-store');
    },
  );

  it.each([
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/x/..//evil.example',
    'javascript:alert(1)',
    'recipes',
    '',
  ])('sends the browser to / when next is %j', async (next) => {
    const response = await login(`?next=${encodeURIComponent(next)}`);

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/');
  });

  it.each(['', '?next=/a&next=/b'])(
    'sends the browser to / with the query %j',
    async (query) => {
      const response = await login(query);

      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('/');
    },
  );
});
