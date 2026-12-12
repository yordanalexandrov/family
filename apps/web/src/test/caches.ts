import { onTestFinished, vi } from 'vitest';

/**
 * Cache API в jsdom: само `open` и каквото ползва приложението (`keys`, `match`, `put`, `delete`), в
 * паметта на теста. Връща адресите в кеша `name`, без origin.
 */
export function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const href = (key: RequestInfo | URL) =>
    new URL(key instanceof Request ? key.url : key, window.location.href).href;

  function cacheOver(entries: Map<string, Response>) {
    return {
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      match: async (key: RequestInfo | URL) => entries.get(href(key))?.clone(),
      put: async (key: RequestInfo | URL, response: Response) => {
        entries.set(href(key), response);
      },
      delete: async (key: RequestInfo | URL) => entries.delete(href(key)),
    };
  }

  vi.stubGlobal('caches', {
    open: async (name: string) => {
      const entries = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, entries);
      return cacheOver(entries);
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  return {
    urls: (name: string) =>
      [...(stores.get(name)?.keys() ?? [])]
        .map((url) => url.replace(window.location.origin, ''))
        .sort(),
  };
}
