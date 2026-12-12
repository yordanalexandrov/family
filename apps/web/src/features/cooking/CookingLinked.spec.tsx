import type { Recipe } from '@family/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { dani, server } from '../../test/msw';
import {
  chickenWithRice,
  chimichurri,
  linkTo,
  riceSide,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const sauce: Recipe = {
  ...chimichurri,
  steps: [{ text: 'Накълцай магданоза.' }, { text: 'Разбъркай с олиото.' }],
};

const oldRice: Recipe = {
  ...riceSide,
  archivedAt: '2026-10-25T10:00:00.000Z',
};

const main: Recipe = {
  ...chickenWithRice,
  steps: [{ text: 'Нарежи пилето.' }, { text: 'Печи 40 мин.' }],
  preparation: [{ kind: 'oven', degrees: 200, fan: 'fan', rack: 'middle' }],
  components: [{ name: 'Песто', servings: 5 }],
  linkedRecipes: [linkTo(sauce), linkTo(oldRice)],
};

function serveRecipes(...recipes: Recipe[]) {
  server.use(
    ...recipes.map((recipe) =>
      http.get(`/api/recipes/${recipe.id}`, () =>
        HttpResponse.json({ recipe }),
      ),
    ),
  );
}

describe('Готвене: свързани рецепти', () => {
  it('са линкове към тяхното Готвене, архивираната с обозначение', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRecipes(main, sauce, oldRice);

    const { router } = renderApp(`/recipes/${main.id}/cook`);
    const links = within(
      await screen.findByRole('list', { name: 'Върви с' }),
    ).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Чимичури',
      'Бял ориз Архивирана',
    ]);

    await user.click(links[1] as HTMLElement);
    expect(
      await screen.findByRole('main', { name: 'Бял ориз' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/recipes/${oldRice.id}/cook`);
  });

  it('без свързани няма нищо ново на екрана', async () => {
    setUpDevice('phone', dani.id);
    serveRecipes(chickenWithRice);

    renderApp(`/recipes/${chickenWithRice.id}/cook`);
    await screen.findByText(/^Стъпка 1 от/);
    expect(screen.queryByText('Върви с')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Върви с' })).toBeNull();
  });

  it.each([
    ['phone', 'Затвори'],
    ['kiosk', 'Затвори'],
    ['kiosk', 'Готово'],
  ] as const)(
    '%s: „%s“ връща в Готвене на основната, както е било, с работещия таймер и без да пита',
    async (mode, exit) => {
      const user = userEvent.setup();
      setUpDevice(mode, mode === 'phone' ? dani.id : undefined);
      serveRecipes(main, sauce);

      // 3 порции идват от ястието, а четвъртата и петата са сменени на екрана.
      const { router } = renderApp(`/recipes/${main.id}/cook?servings=3`);
      await user.click(
        await screen.findByRole('button', { name: 'Една порция повече' }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Една порция повече' }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Песто: една порция повече' }),
      );
      await user.click(screen.getByRole('checkbox', { name: /^лук/ }));
      await user.click(screen.getByRole('button', { name: /200°/ }));
      await user.click(screen.getByRole('button', { name: 'Напред' }));
      await user.click(screen.getByRole('button', { name: 'Таймер 40 мин' }));

      await user.click(screen.getByRole('link', { name: 'Чимичури' }));
      // Своето начало, не докъдето е стигнала основната; таймерът ѝ се вижда и тук.
      const sauceView = await screen.findByRole('main', { name: 'Чимичури' });
      expect(within(sauceView).getByText('Стъпка 1 от 2')).toBeInTheDocument();
      expect(
        within(sauceView).getByText(`за ${sauce.servings} порции`),
      ).toBeInTheDocument();
      expect(
        within(sauceView).getByRole('button', { name: /Пиле с ориз.*40 мин/ }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Напред' }));
      await user.click(screen.getByRole('button', { name: exit }));
      if (exit === 'Готово') {
        await user.click(
          await screen.findByRole('button', { name: 'Пропусни' }),
        );
      }

      const back = await screen.findByRole('main', { name: main.title });
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(router.state.location.pathname).toBe(`/recipes/${main.id}/cook`);
      expect(within(back).getByText('Стъпка 2 от 2')).toBeInTheDocument();
      // Порциите на рецептата, после броячът на компонента.
      expect(
        within(back)
          .getAllByText(/^за \d+ порции$/)
          .map((counter) => counter.textContent),
      ).toEqual(['за 5 порции', 'за 6 порции']);
      expect(
        within(back).getByRole('button', { name: 'Използвани (1)' }),
      ).toBeInTheDocument();
      expect(
        within(back).getByRole('button', { name: /^Подготовка/ }),
      ).toBeInTheDocument();
      expect(
        within(back).getByRole('button', { name: /^Стъпка 2 · 40 мин/ }),
      ).toBeInTheDocument();
    },
  );

  it('взаимна връзка: линкът към основната също връща в започнатото ѝ Готвене', async () => {
    const user = userEvent.setup();
    setUpDevice('kiosk');
    serveRecipes(main, { ...sauce, linkedRecipes: [linkTo(main)] });

    const { router } = renderApp(`/recipes/${main.id}`);
    await user.click(await screen.findByRole('link', { name: 'Готви' }));
    await user.click(
      await screen.findByRole('button', { name: 'Една порция повече' }),
    );
    await user.click(screen.getByRole('link', { name: 'Чимичури' }));
    await screen.findByRole('main', { name: 'Чимичури' });
    await user.click(screen.getByRole('link', { name: main.title }));

    const back = await screen.findByRole('main', { name: main.title });
    expect(within(back).getAllByText(/^за \d+ порции$/)[0]).toHaveTextContent(
      'за 5 порции',
    );

    // Излизането оттам е от основната, не обратно в соса.
    await user.click(within(back).getByRole('button', { name: 'Затвори' }));
    await screen.findByRole('heading', { name: main.title, level: 1 });
    expect(router.state.location.pathname).toBe(`/recipes/${main.id}`);
  });

  it('свързана рецепта, която не се зарежда, също има път обратно', async () => {
    const user = userEvent.setup();
    setUpDevice('kiosk');
    serveRecipes(main);
    server.use(
      http.get(`/api/recipes/${sauce.id}`, () => HttpResponse.error()),
    );

    const { router } = renderApp(`/recipes/${main.id}/cook`);
    await user.click(await screen.findByRole('link', { name: 'Чимичури' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Затвори' }));

    await screen.findByRole('main', { name: main.title });
    expect(router.state.location.pathname).toBe(`/recipes/${main.id}/cook`);
  });
});
