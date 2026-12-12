/*
 * Service worker-ът на PWA-то (vite-plugin-pwa, injectManifest). Кешът е както при предишния generateSW; известията
 * (епик Напомняния #110) само свързват събитията с решенията в app/push-handlers.ts.
 */
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkOnly } from 'workbox-strategies';
import { NAVIGATION_DENYLIST } from './app/navigation-route';
import {
  type AppWindow,
  onNotificationClick,
  onPush,
  type PushWorker,
} from './app/push-handlers';
import {
  isShareTarget,
  receiveShare,
} from './features/recipe-import/shared-photo';
import { stepPhotoResponse } from './features/recipes-at-hand/photos';

declare const self: ServiceWorkerGlobalScope;

// „Сподели → Семейство“: share target-ът е POST, който сървърът няма; поема се тук, преди маршрутите на Workbox (те и
// без това са само за GET).
self.addEventListener('fetch', (event) => {
  if (isShareTarget(event.request, self.location.origin)) {
    event.respondWith(receiveShare(event.request, self.location.origin));
  }
});

// Сглобените файлове, включително Inter (woff2), за да работи приложението офлайн.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Навигация към api/healthz и към Cloudflare Access (/cdn-cgi/) не е страница на приложението.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: NAVIGATION_DENYLIST,
  }),
);

// Снимките на рецептите под ръка (GLOSSARY) са на устройството; другите снимки на стъпки идват от мрежата.
registerRoute(
  ({ url, sameOrigin }) =>
    sameOrigin && url.pathname.startsWith('/api/step-photos/'),
  ({ request }) => stepPhotoResponse(request, (photo) => self.fetch(photo)),
);

// Останалото /api/* само от мрежата, без кеш. Потокът `/api/events` (SSE) не минава през service worker-а изобщо: браузърът
// го отваря директно, без посредник, който да го буферира или прекъсне.
registerRoute(
  ({ url, sameOrigin }) =>
    sameOrigin &&
    url.pathname.startsWith('/api/') &&
    url.pathname !== '/api/events',
  new NetworkOnly(),
);

// Новата версия чака: поема, когато приложението прати SKIP_WAITING („Обнови“ или връщане след дълго скриване,
// app/app-update.ts). След активиране clientsClaim поема отворените страници; техният `controllerchange` ги презарежда.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
clientsClaim();

const worker: PushWorker = {
  origin: self.location.origin,
  badge: self.navigator,
  showNotification: (title, options) =>
    self.registration.showNotification(title, options),
  windows: async () =>
    (await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    })) satisfies readonly AppWindow[],
  openWindow: (url) => self.clients.openWindow(url),
  fetch: (url, init) => self.fetch(url, init),
};

self.addEventListener('push', (event) => {
  event.waitUntil(onPush(worker, event.data));
});

self.addEventListener('notificationclick', (event) => {
  event.waitUntil(
    onNotificationClick(worker, event.notification, event.action),
  );
});
