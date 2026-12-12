import type { Meal, MealExtra, MealPlan, Recipe } from '@family/shared';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCaches } from '../../test/caches';
import { MockEventSource, source } from '../../test/events';
import { nextWeek, planFor, servePlans, thisWeek } from '../../test/menu';
import { dani, fixtureNow, server } from '../../test/msw';
import { goOffline } from '../../test/network';
import {
  chickenWithRice,
  chimichurri,
  extraOf,
  linkTo,
  omelette,
  riceSide,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';
import { stepPhotoIds } from '../../test/step-photos';
import { RECIPE_PHOTOS_CACHE, stepPhotoResponse } from './photos';

/** Индексите на дните в `planFor`: `fixtureNow` е сряда. */
const WEDNESDAY = 2;
const THURSDAY = 3;
const FRIDAY = 4;

const OFFLINE = /^Няма връзка със сървъра · данни от/;

const soup: Recipe = {
  ...omelette,
  id: 'bbbbbbbb-0000-4000-8000-000000000005',
  title: 'Леща чорба',
};

const withPhotos: Recipe = {
  ...chickenWithRice,
  steps: [
    { text: 'Нарежи пилето.', photoId: stepPhotoIds[0] },
    { text: 'Задуши с лука.', photoId: stepPhotoIds[1] },
  ],
};

function dinner(recipe: Recipe, ...extras: MealExtra[]): Partial<Meal> {
  return {
    recipeId: recipe.id,
    recipe: { title: recipe.title, archivedAt: null, rating: null },
    extras,
  };
}

/** `GET /api/recipes/:id` от `recipes` (промяна в масива се вижда при следващата заявка); връща поисканите id-та. */
function serveRecipes(recipes: Recipe[]) {
  const asked: string[] = [];
  server.use(
    http.get('/api/recipes/:id', ({ params }) => {
      asked.push(String(params.id));
      const recipe = recipes.find(({ id }) => id === params.id);
      return recipe
        ? HttpResponse.json({ recipe })
        : HttpResponse.json(
            { error: 'not_found', message: 'Няма такава рецепта' },
            { status: 404 },
          );
    }),
  );
  return asked;
}

/** `GET /api/step-photos/:id`: снимка, чието тяло е адресът ѝ. */
function servePhotos() {
  const asked: string[] = [];
  server.use(
    http.get('/api/step-photos/:id', ({ request }) => {
      const { pathname, search } = new URL(request.url);
      asked.push(pathname + search);
      return new HttpResponse(pathname + search, {
        headers: { 'content-type': 'image/jpeg' },
      });
    }),
  );
  return asked;
}

/** Рецептите, които устройството държи. */
function kept(): string[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith('family.recipesAtHand.'))
    .map((key) => key.replace('family.recipesAtHand.', ''))
    .sort();
}

describe('Рецепти под ръка', () => {
  let reconnect: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixtureNow);
    setUpDevice('phone', dani.id);
  });

  afterEach(() => {
    reconnect?.();
    reconnect = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Приложението е отворено с мрежа, после презаредено без нея на `path`. */
  function reloadOffline(path: string) {
    cleanup();
    reconnect = goOffline();
    return renderApp(path);
  }

  it('днешната рецепта се отваря без мрежа с надписа за офлайн, и в Готвене', async () => {
    const user = userEvent.setup();
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    serveRecipes([chickenWithRice]);
    renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));

    reloadOffline(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('heading', { name: chickenWithRice.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
    expect(screen.getByText('пилешко филе')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Готви' }));

    expect(await screen.findByText('Стъпка 1 от 2')).toBeInTheDocument();
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
  });

  it('снимките на стъпките ѝ са на устройството, в пълен размер и като миниатюри', async () => {
    const stored = fakeCaches();
    const asked = servePhotos();
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(withPhotos) }),
    });
    serveRecipes([withPhotos]);

    renderApp('/');

    const photos = [
      `/api/step-photos/${stepPhotoIds[0]}`,
      `/api/step-photos/${stepPhotoIds[0]}?w=240`,
      `/api/step-photos/${stepPhotoIds[1]}`,
      `/api/step-photos/${stepPhotoIds[1]}?w=240`,
    ];
    await waitFor(() =>
      expect(stored.urls(RECIPE_PHOTOS_CACHE)).toEqual(photos),
    );
    // Ново отваряне не ги тегли пак.
    cleanup();
    const recipes = serveRecipes([withPhotos]);
    renderApp('/');
    await waitFor(() => expect(recipes).toHaveLength(1));
    expect(asked).toHaveLength(photos.length);
  });

  it('и при сървър, който не отговаря, се отваря запазената, само за четене', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    serveRecipes([chickenWithRice]);
    renderApp(`/recipes/${chickenWithRice.id}`);
    expect(
      await screen.findByRole('link', { name: 'Редактирай' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    cleanup();
    server.use(
      http.get(
        '/api/recipes/:id',
        () => new HttpResponse(null, { status: 502 }),
      ),
    );

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(await screen.findByText(OFFLINE)).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Редактирай' }),
    ).not.toBeInTheDocument();
  });

  it('рецепта, която не е за днес или утре, без мрежа не се отваря', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(chickenWithRice),
        [FRIDAY]: dinner(omelette),
      }),
    });
    serveRecipes([chickenWithRice, omelette]);
    const { router } = renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    // Отварянето ѝ с мрежа не я прави рецепта под ръка.
    await act(() => router.navigate({ to: `/recipes/${omelette.id}` }));
    await screen.findByRole('heading', { name: omelette.title });
    expect(kept()).toEqual([chickenWithRice.id]);

    reloadOffline(`/recipes/${omelette.id}`);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Няма връзка със сървъра',
    );
  });

  it('в неделя утрешната рецепта е от менюто на следващата седмица', async () => {
    vi.setSystemTime(new Date('2026-11-08T10:00:00+02:00'));
    servePlans({
      [thisWeek]: planFor(thisWeek, { 6: dinner(chickenWithRice) }),
      [nextWeek]: planFor(nextWeek, { 0: dinner(omelette) }),
    });
    serveRecipes([chickenWithRice, omelette]);

    renderApp('/');

    await waitFor(() =>
      expect(kept()).toEqual([chickenWithRice.id, omelette.id]),
    );
  });

  it('една рецепта за двата дни се взима и пази веднъж', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(chickenWithRice),
        [THURSDAY]: dinner(chickenWithRice),
      }),
    });
    const asked = serveRecipes([chickenWithRice]);

    renderApp('/');

    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    expect(asked).toEqual([chickenWithRice.id]);
  });

  it('промяна на менюто от друго устройство сменя рецептите и снимките', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    MockEventSource.instances = [];
    const stored = fakeCaches();
    servePhotos();
    const plans: Record<string, MealPlan> = {
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(withPhotos),
        [THURSDAY]: dinner(omelette),
      }),
    };
    servePlans(plans);
    serveRecipes([withPhotos, omelette, soup]);
    renderApp('/');
    await waitFor(() =>
      expect(stored.urls(RECIPE_PHOTOS_CACHE)).toHaveLength(4),
    );
    expect(kept()).toEqual([withPhotos.id, omelette.id]);

    plans[thisWeek] = planFor(thisWeek, {
      [WEDNESDAY]: dinner(soup),
      [THURSDAY]: dinner(omelette),
    });
    act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));

    await waitFor(() => expect(kept()).toEqual([omelette.id, soup.id]));
    await waitFor(() => expect(stored.urls(RECIPE_PHOTOS_CACHE)).toEqual([]));
  });

  it('при нов ден вчерашната се маха, а новата утрешна идва', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-04T23:59:30+02:00'));
    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(chickenWithRice),
        [THURSDAY]: dinner(omelette),
        [FRIDAY]: dinner(soup),
      }),
    });
    serveRecipes([chickenWithRice, omelette, soup]);
    renderApp('/');
    await waitFor(() =>
      expect(kept()).toEqual([chickenWithRice.id, omelette.id]),
    );

    await act(() => vi.advanceTimersByTimeAsync(60_000));

    await waitFor(() => expect(kept()).toEqual([omelette.id, soup.id]));
  });

  it('при нов ден без мрежа нищо не се маха', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-04T23:59:30+02:00'));
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    serveRecipes([chickenWithRice]);
    renderApp(`/recipes/${chickenWithRice.id}/cook`);
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    reconnect = goOffline();

    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(await screen.findByText('Стъпка 1 от 2')).toBeInTheDocument();
    expect(kept()).toEqual([chickenWithRice.id]);
  });

  it('недостъпна рецепта не маха запазените', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    serveRecipes([chickenWithRice]);
    renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    cleanup();

    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(omelette),
        [THURSDAY]: dinner(soup),
      }),
    });
    const asked = serveRecipes([omelette]);
    renderApp('/');

    await waitFor(() => expect(kept()).toContain(omelette.id));
    expect(asked).toContain(soup.id);
    expect(kept()).toEqual([chickenWithRice.id, omelette.id]);
  });

  it('прясно отворената рецепта обновява запазената', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    const recipes = [chickenWithRice];
    serveRecipes(recipes);
    const { router } = renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));

    // Редактирана е, без менюто да се е сменило.
    recipes[0] = { ...chickenWithRice, title: 'Пиле с булгур' };
    vi.setSystemTime(new Date(fixtureNow.getTime() + 60_000));
    await act(() => router.navigate({ to: `/recipes/${chickenWithRice.id}` }));
    await screen.findByRole('heading', { name: 'Пиле с булгур' });

    reloadOffline(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Пиле с булгур' }),
    ).toBeInTheDocument();
  });

  it('допълненията към днешното и утрешното ястие също са под ръка, и готовите', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(chickenWithRice, {
          ...extraOf(chimichurri),
          ready: true,
        }),
        [THURSDAY]: dinner(omelette, extraOf(riceSide)),
        [FRIDAY]: dinner(omelette, extraOf(soup)),
      }),
    });
    serveRecipes([chickenWithRice, omelette, riceSide, chimichurri, soup]);

    renderApp('/');

    await waitFor(() =>
      expect(kept()).toEqual([
        chickenWithRice.id,
        omelette.id,
        riceSide.id,
        chimichurri.id,
      ]),
    );
  });

  it('свързаната рецепта се отваря без мрежа от линка в основната, и в Готвене, със снимките си', async () => {
    const user = userEvent.setup();
    const stored = fakeCaches();
    servePhotos();
    const main: Recipe = {
      ...chickenWithRice,
      linkedRecipes: [linkTo(chimichurri)],
    };
    const sauce: Recipe = {
      ...chimichurri,
      steps: [{ text: 'Накълцай магданоза.', photoId: stepPhotoIds[0] }],
    };
    servePlans({
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(main, extraOf(sauce)),
      }),
    });
    serveRecipes([main, sauce]);
    renderApp('/');
    await waitFor(() =>
      expect(stored.urls(RECIPE_PHOTOS_CACHE)).toEqual([
        `/api/step-photos/${stepPhotoIds[0]}`,
        `/api/step-photos/${stepPhotoIds[0]}?w=240`,
      ]),
    );

    reloadOffline(`/recipes/${main.id}`);
    await user.click(await screen.findByRole('link', { name: /Чимичури/ }));

    expect(
      await screen.findByRole('heading', { name: sauce.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Готви' }));

    expect(await screen.findByText('Накълцай магданоза.')).toBeInTheDocument();
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
  });

  it('добавено, махнато и сменено с рецептата допълнение обновява запазеното', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    MockEventSource.instances = [];
    const stored = fakeCaches();
    servePhotos();
    const sauce: Recipe = {
      ...chimichurri,
      steps: [{ text: 'Накълцай магданоза.', photoId: stepPhotoIds[0] }],
    };
    const plans: Record<string, MealPlan> = {};
    const changeDinner = (meal: Partial<Meal>) => {
      plans[thisWeek] = planFor(thisWeek, { [WEDNESDAY]: meal });
    };
    const signal = () =>
      act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));
    changeDinner(dinner(chickenWithRice));
    servePlans(plans);
    serveRecipes([chickenWithRice, omelette, riceSide, sauce]);
    renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));

    changeDinner(dinner(chickenWithRice, extraOf(sauce)));
    signal();
    await waitFor(() =>
      expect(stored.urls(RECIPE_PHOTOS_CACHE)).toHaveLength(2),
    );
    expect(kept()).toEqual([chickenWithRice.id, sauce.id]);

    changeDinner(dinner(chickenWithRice));
    signal();
    await waitFor(() => expect(stored.urls(RECIPE_PHOTOS_CACHE)).toEqual([]));
    expect(kept()).toEqual([chickenWithRice.id]);

    changeDinner(dinner(chickenWithRice, extraOf(sauce)));
    signal();
    await waitFor(() =>
      expect(stored.urls(RECIPE_PHOTOS_CACHE)).toHaveLength(2),
    );

    changeDinner(dinner(omelette, extraOf(riceSide)));
    signal();
    await waitFor(() => expect(kept()).toEqual([omelette.id, riceSide.id]));
    await waitFor(() => expect(stored.urls(RECIPE_PHOTOS_CACHE)).toEqual([]));
  });

  it('допълнение към няколко ястия се взима веднъж и остава, докато поне едно го иска', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    MockEventSource.instances = [];
    const plans: Record<string, MealPlan> = {
      [thisWeek]: planFor(thisWeek, {
        [WEDNESDAY]: dinner(chickenWithRice, extraOf(chimichurri)),
        [THURSDAY]: dinner(omelette, extraOf(chimichurri)),
      }),
    };
    servePlans(plans);
    const asked = serveRecipes([chickenWithRice, omelette, chimichurri]);
    renderApp('/');
    await waitFor(() =>
      expect(kept()).toEqual([chickenWithRice.id, omelette.id, chimichurri.id]),
    );
    expect(asked.filter((id) => id === chimichurri.id)).toHaveLength(1);

    plans[thisWeek] = planFor(thisWeek, {
      [THURSDAY]: dinner(omelette, extraOf(chimichurri)),
    });
    act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));
    await waitFor(() => expect(kept()).toEqual([omelette.id, chimichurri.id]));

    plans[thisWeek] = planFor(thisWeek, { [THURSDAY]: dinner(omelette) });
    act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));
    await waitFor(() => expect(kept()).toEqual([omelette.id]));
  });

  it('kiosk също ги държи, TV — не', async () => {
    servePlans({
      [thisWeek]: planFor(thisWeek, { [WEDNESDAY]: dinner(chickenWithRice) }),
    });
    serveRecipes([chickenWithRice]);
    localStorage.clear();
    setUpDevice('kiosk');
    renderApp('/');
    await waitFor(() => expect(kept()).toEqual([chickenWithRice.id]));
    cleanup();

    localStorage.clear();
    setUpDevice('tv');
    const asked = servePlans({});
    renderApp('/');
    await screen.findByText('Родителска среща');

    expect(asked).toEqual([]);
    expect(kept()).toEqual([]);
  });
});

describe('снимките през service worker-а', () => {
  const url = `/api/step-photos/${stepPhotoIds[0]}`;

  const throughWorker = (path: string) =>
    stepPhotoResponse(
      new Request(new URL(path, window.location.href)),
      (photo) => fetch(photo),
    );

  async function keepFullPhoto() {
    fakeCaches();
    const cache = await caches.open(RECIPE_PHOTOS_CACHE);
    await cache.put(url, new Response('запазена'));
  }

  it('запазената снимка не пита мрежата', async () => {
    await keepFullPhoto();
    const asked = servePhotos();

    const response = await throughWorker(url);

    expect(await response.text()).toBe('запазена');
    expect(asked).toEqual([]);
  });

  it('незапазена ширина идва от мрежата, а без нея е снимката в пълен размер', async () => {
    await keepFullPhoto();
    servePhotos();
    const online = await throughWorker(`${url}?w=1024`);
    expect(await online.text()).toBe(`${url}?w=1024`);

    server.use(http.get('/api/step-photos/:id', () => HttpResponse.error()));
    const offline = await throughWorker(`${url}?w=1024`);
    expect(await offline.text()).toBe('запазена');

    server.use(
      http.get(
        '/api/step-photos/:id',
        () => new HttpResponse(null, { status: 502 }),
      ),
    );
    const failing = await throughWorker(`${url}?w=1024`);
    expect(await failing.text()).toBe('запазена');
  });

  it('снимка, която не е под ръка, без мрежа остава грешка', async () => {
    await keepFullPhoto();
    server.use(http.get('/api/step-photos/:id', () => HttpResponse.error()));

    await expect(
      throughWorker(`/api/step-photos/${stepPhotoIds[1]}`),
    ).rejects.toThrow();
  });
});
