import type { CookingExtra, CookingMeal } from '@family/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEventSource, source } from '../../test/events';
import { thisWeek } from '../../test/menu';
import { dani, dashboardWith, fixtureNow, server } from '../../test/msw';
import { chickenWithRice, chimichurri, riceSide } from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

// GLOSSARY: Допълнение към ястие. Допълненията под днешната вечеря, по режими.

const rice: CookingExtra = {
  recipeId: riceSide.id,
  title: riceSide.title,
  servings: 6,
  ready: false,
};
const sauce: CookingExtra = {
  recipeId: chimichurri.id,
  title: chimichurri.title,
  servings: 8,
  ready: false,
};

function respondWithExtras(extras: CookingMeal['extras']) {
  server.use(
    http.get('/api/dashboard', () =>
      HttpResponse.json(
        dashboardWith({
          cooking: {
            lunch: null,
            dinner: {
              title: chickenWithRice.title,
              recipeId: chickenWithRice.id,
              cookUserId: null,
              extras,
            },
          },
        }),
      ),
    ),
    ...[riceSide, chimichurri].map((recipe) =>
      http.get(`/api/recipes/${recipe.id}`, () =>
        HttpResponse.json({ recipe }),
      ),
    ),
  );
}

async function extras() {
  return within(await screen.findByRole('region', { name: 'Към вечерята' }));
}

describe('допълненията под днешната вечеря', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixtureNow);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('телефон', () => {
    beforeEach(() => setUpDevice('phone', dani.id));

    it('стоят в реда си; докосване отваря рецептата', async () => {
      const user = userEvent.setup();
      respondWithExtras([rice, sauce]);
      const { router } = renderApp('/');

      const links = (await extras()).getAllByRole('link');
      expect(links.map((link) => link.textContent)).toEqual([
        'Бял ориз',
        'Чимичури',
      ]);
      await user.click(
        (await extras()).getByRole('link', { name: 'Бял ориз' }),
      );

      expect(
        await screen.findByRole('heading', { name: 'Бял ориз' }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(`/recipes/${riceSide.id}`);
    });

    it('готовото личи като готово, другите — не', async () => {
      respondWithExtras([rice, { ...sauce, ready: true }]);
      renderApp('/');

      expect(
        (await extras()).getByRole('link', { name: 'Чимичури готово' }),
      ).toBeInTheDocument();
      expect(
        (await extras()).getByRole('link', { name: 'Бял ориз' }),
      ).toBeInTheDocument();
    });

    it('10 допълнения са всичките на екрана', async () => {
      respondWithExtras(
        Array.from({ length: 10 }, (_, index) => ({
          ...rice,
          recipeId: `bbbbbbbb-0000-4000-8000-0000000000a${index}`,
          title: `Гарнитура ${index + 1}`,
        })),
      );
      renderApp('/');

      expect((await extras()).getAllByRole('link')).toHaveLength(10);
    });

    it.each([
      ['без допълнения', []],
      ['в отговор отпреди допълненията', undefined],
    ])('%s вечерята е на екрана, а „Към вечерята“ го няма', async (_, none) => {
      respondWithExtras(none);
      renderApp('/');

      expect(
        await screen.findByText(chickenWithRice.title),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Към вечерята' }),
      ).not.toBeInTheDocument();
    });

    it('дашборд, запазен офлайн преди допълненията, още се показва', async () => {
      respondWithExtras(undefined);
      const first = renderApp('/');
      await screen.findByText(chickenWithRice.title);
      first.unmount();

      server.use(http.get('/api/dashboard', () => HttpResponse.error()));
      renderApp('/');

      expect(
        await screen.findByText(/Няма връзка със сървъра · данни от/),
      ).toBeInTheDocument();
      expect(screen.getByText(chickenWithRice.title)).toBeInTheDocument();
    });

    it('промяна от друго устройство (menu.changed) ги обновява', async () => {
      MockEventSource.instances = [];
      vi.stubGlobal('EventSource', MockEventSource);
      respondWithExtras([rice]);
      renderApp('/');
      await extras();
      source().open();
      respondWithExtras([{ ...rice, ready: true }, sauce]);

      act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));

      await waitFor(async () =>
        expect((await extras()).getAllByRole('link')).toHaveLength(2),
      );
      expect(
        (await extras()).getByRole('link', { name: 'Бял ориз готово' }),
      ).toBeInTheDocument();
    });
  });

  describe('kiosk', () => {
    beforeEach(() => setUpDevice('kiosk'));

    it('докосване отваря Готвене с порциите, които се правят', async () => {
      const user = userEvent.setup();
      respondWithExtras([rice, sauce]);
      const { router } = renderApp('/');

      await user.click(
        (await extras()).getByRole('link', { name: 'Чимичури' }),
      );

      expect(await screen.findByText('за 8 порции')).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(
        `/recipes/${chimichurri.id}/cook`,
      );
    });

    it('при 0 порции Готвене е с порциите на рецептата', async () => {
      const user = userEvent.setup();
      respondWithExtras([{ ...sauce, servings: 0 }]);
      renderApp('/');

      await user.click(
        (await extras()).getByRole('link', { name: 'Чимичури' }),
      );

      expect(
        await screen.findByText(`за ${chimichurri.servings} порции`),
      ).toBeInTheDocument();
    });
  });

  it('TV само показва: без връзки, готовото личи', async () => {
    setUpDevice('tv');
    respondWithExtras([rice, { ...sauce, ready: true }]);
    renderApp('/');

    const shown = await extras();
    expect(
      shown.getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(['Бял ориз', 'Чимичури ✓ готово']);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
