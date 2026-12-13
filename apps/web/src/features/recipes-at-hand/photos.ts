/*
 * Снимките на рецептите под ръка в Cache API. Приложението ги пази (`keepPhotos`), а service worker-ът (`src/sw.ts`)
 * отговаря с тях на `<img>` (`stepPhotoResponse`), затова модулът не внася нищо от приложението.
 */

/** Кешът на снимките; ключът е адресът на снимката, както го иска `<img>`. */
export const RECIPE_PHOTOS_CACHE = 'family-recipes-at-hand';

/**
 * Прави кеша равен на `wanted()`: маха излишните снимки и тегли липсващите една по една (снимката зад адрес не се
 * сменя, затова запазена не се тегли пак). Неуспех на `fetchPhoto` спира и хвърля; вече изтегленото остава за следващия път.
 */
export async function keepPhotos(
  wanted: () => readonly string[],
  fetchPhoto: (url: string) => Promise<Response>,
): Promise<void> {
  // Само в сигурен контекст (https или localhost).
  if (typeof caches === 'undefined') {
    return;
  }
  const cache = await caches.open(RECIPE_PHOTOS_CACHE);
  const kept = (await cache.keys()).map((request) => request.url);
  // Четат се след ключовете: снимка, запазена междувременно за нова рецепта, не изглежда излишна.
  const urls = new Set(
    wanted().map((path) => new URL(path, location.href).href),
  );
  for (const url of kept) {
    if (!urls.has(url)) {
      await cache.delete(url);
    }
  }
  for (const url of urls) {
    if (kept.includes(url)) {
      continue;
    }
    await cache.put(url, await fetchPhoto(url));
  }
}

/**
 * Отговорът на service worker-а за снимка на стъпка: запазената, ако е под ръка, иначе от мрежата. Без мрежа ширина,
 * която не се пази (Готвене иска снимката по екрана си), получава запазената в пълен размер.
 */
export async function stepPhotoResponse(
  request: Request,
  fetchPhoto: (request: Request) => Promise<Response>,
): Promise<Response> {
  const cache = await caches.open(RECIPE_PHOTOS_CACHE);
  const kept = await cache.match(request.url);
  if (kept) {
    return kept;
  }
  const { origin, pathname } = new URL(request.url);
  const fullSize = () => cache.match(origin + pathname);
  try {
    const response = await fetchPhoto(request);
    return response.status >= 500 ? ((await fullSize()) ?? response) : response;
  } catch (error) {
    const full = await fullSize();
    if (!full) {
      throw error;
    }
    return full;
  }
}
