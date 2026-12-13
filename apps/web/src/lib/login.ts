/**
 * Адресът за нов вход, когато сесията на Cloudflare Access е изтекла; след входа api-то връща на текущия екран.
 * Презареждането не върши работа: service worker-ът отговаря с index.html от кеша и Access не вижда заявката, а
 * `/api/*` минава през мрежата (app/navigation-route.ts).
 */
export function loginHref(): string {
  const { pathname, search, hash } = window.location;
  return `/api/login?next=${encodeURIComponent(pathname + search + hash)}`;
}
