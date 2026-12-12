import type { Meal, MealPlan, Recipe } from '@family/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEventSource, source } from '../../test/events';
import {
  dinnerRecipes,
  lastWeek,
  pendingRework,
  planFor,
  serveMealExtras,
  servePlans,
  serveWeekRework,
  thisWeek,
} from '../../test/menu';
import { apiError, dani, fixtureNow, poli, server } from '../../test/msw';
import {
  chimichurri,
  extraOf,
  omelette,
  riceSide,
  serveRecipeSearch,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const [, , moussaka] = dinnerRecipes;

/** Мусака с бял ориз и чимичури (за 2 порции, колкото е ястието). */
const withExtras = (overrides: Partial<Meal> = {}): Partial<Meal> => ({
  recipeId: moussaka.id,
  recipe: { title: moussaka.title, archivedAt: null, rating: null },
  extras: [extraOf(riceSide), extraOf(chimichurri)],
  ...overrides,
});

const salad: Recipe = {
  ...riceSide,
  id: 'bbbbbbbb-0000-4000-8000-000000000011',
  title: 'Зелена салата',
};

const dressing: Recipe = {
  ...chimichurri,
  id: 'bbbbbbbb-0000-4000-8000-000000000012',
  title: 'Дресинг',
};

/** Мусаката като рецепта от регистъра: основната на ястието. */
const main: Recipe = { ...omelette, id: moussaka.id, title: moussaka.title };

/** Листът на ястието от деня `day` (0 = понеделник), отворен от адреса, и редът „Към ястието“ в него. */
async function openRow(plan: MealPlan, day: number) {
  servePlans({ [plan.weekStart]: plan });
  renderApp(`/menu?week=${plan.weekStart}&meal=${plan.meals[day]?.id}`);
  const user = userEvent.setup();
  const sheet = await screen.findByRole('dialog');
  const row = within(sheet).getByRole('button', { name: /^Към ястието/ });
  return { user, sheet, row };
}

async function openExtras(plan: MealPlan, day = 3) {
  const { user, sheet, row } = await openRow(plan, day);
  await user.click(row);
  const view = within(sheet).getByRole('region', { name: 'Към ястието' });
  const extra = (title: string) => {
    const item = within(view)
      .getAllByRole('listitem')
      .find((li) => within(li).queryByText(title));
    if (!item) {
      throw new Error(`няма допълнение ${title}`);
    }
    return within(item);
  };
  return { user, sheet, view, extra };
}

/** Под-изгледът само се чете: без бутони освен „Назад“ и без отметки. */
function expectReadOnly(view: HTMLElement) {
  expect(
    within(view)
      .getAllByRole('button')
      .map((button) => button.textContent),
  ).toEqual(['‹ Назад']);
  expect(within(view).queryByRole('checkbox')).toBeNull();
}

describe('MealSheet: „Към ястието“ (ADR-0019)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixtureNow);
    setUpDevice('phone', dani.id);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('редът показва накратко допълненията и отваря под-изгледа им с вида на всяко', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    const { user, sheet, row } = await openRow(plan, 3);
    expect(row).toHaveTextContent('бял ориз, чимичури');

    await user.click(row);

    const view = within(sheet).getByRole('region', { name: 'Към ястието' });
    const items = within(view).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/Бял ориз.*Гарнитура/);
    expect(items[1]).toHaveTextContent(/Чимичури.*Сос/);
    await user.click(within(view).getByRole('button', { name: 'Назад' }));
    expect(
      within(sheet).getByRole('button', { name: /^Към ястието/ }),
    ).toBeInTheDocument();
  });

  it('− / + сменят дозите само на заготовка; броят по порциите пак се смята', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    const requests = serveMealExtras(plan);
    const { user, extra } = await openExtras(plan);
    const path = `/api/menu/meals/${plan.meals[3]?.id}/extras/${chimichurri.id}`;
    expect(
      extra('Бял ориз').queryByRole('button', { name: /дози/ }),
    ).toBeNull();
    const sauce = extra('Чимичури');
    const fewer = sauce.getByRole('button', {
      name: 'По-малко дози: Чимичури',
    });
    expect(sauce.getByRole('status')).toHaveTextContent('1 доза');
    expect(fewer).toBeDisabled();

    await user.click(
      sauce.getByRole('button', { name: 'Повече дози: Чимичури' }),
    );
    expect(sauce.getByRole('status')).toHaveTextContent('2 дози');
    await user.click(fewer);

    expect(sauce.getByRole('status')).toHaveTextContent('1 доза');
    await vi.waitFor(() =>
      expect(requests).toEqual([
        { method: 'PUT', path, body: { batches: 2 } },
        // 1 е колкото се смята за порциите: дозите пак ги следват.
        { method: 'PUT', path, body: { batches: null } },
      ]),
    );
  });

  it('бързи натискания се броят едно по едно, до 9', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    const requests = serveMealExtras(plan);
    const { user, extra } = await openExtras(plan);
    const more = extra('Чимичури').getByRole('button', {
      name: 'Повече дози: Чимичури',
    });

    for (let press = 0; press < 10; press += 1) {
      await user.click(more);
    }

    expect(extra('Чимичури').getByRole('status')).toHaveTextContent('9 дози');
    expect(more).toBeDisabled();
    await vi.waitFor(() =>
      expect(requests.map(({ body }) => body)).toEqual(
        [2, 3, 4, 5, 6, 7, 8, 9].map((batches) => ({ batches })),
      ),
    );
  });

  describe('докато натисканията още се записват', () => {
    beforeEach(() => {
      MockEventSource.instances = [];
      vi.stubGlobal('EventSource', MockEventSource);
    });

    afterEach(() => vi.unstubAllGlobals());

    it('сигналът от първото не връща брояча и следващото продължава от видяното', async () => {
      const plan = planFor(thisWeek, { 3: withExtras() });
      const requests = serveMealExtras(plan);
      const written: (() => void)[] = [];
      server.use(
        // Без отговор минава към `serveMealExtras`, щом тестът я пусне.
        http.put('/api/menu/meals/:id/extras/:recipeId', async () => {
          await new Promise<void>((resolve) => written.push(resolve));
        }),
      );
      const { user, extra } = await openExtras(plan);
      source().open();
      const count = () => extra('Чимичури').getByRole('status');
      const more = extra('Чимичури').getByRole('button', { name: /^Повече/ });
      await user.click(more);
      await user.click(more);
      await user.click(more);
      await vi.waitFor(() => expect(written).toHaveLength(1));

      written[0]?.();
      await vi.waitFor(() => expect(written).toHaveLength(2));
      act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));
      // Колкото да дойде планът, ако се презареди: времето е истинско, спрян е само `Date`.
      await act(() => delay(100));

      expect(count()).toHaveTextContent('4 дози');
      await user.click(more);
      expect(count()).toHaveTextContent('5 дози');
      for (const next of [1, 2, 3]) {
        await vi.waitFor(() => expect(written).toHaveLength(next + 1));
        written[next]?.();
      }
      await vi.waitFor(() =>
        expect(requests.map(({ body }) => body)).toEqual(
          [2, 3, 4, 5].map((batches) => ({ batches })),
        ),
      );
    });

    it('промяна от другия телефон междувременно се вижда, щом се запишат', async () => {
      const plan = planFor(thisWeek, { 3: withExtras() });
      serveMealExtras(plan);
      let write = () => {};
      server.use(
        http.put('/api/menu/meals/:id/extras/:recipeId', async () => {
          await new Promise<void>((resolve) => {
            write = resolve;
          });
        }),
      );
      const { user, extra } = await openExtras(plan);
      source().open();
      await user.click(
        extra('Чимичури').getByRole('button', { name: /^Повече/ }),
      );
      plan.meals = plan.meals.map((meal, day) =>
        day === 4 ? { ...meal, note: 'На гости' } : meal,
      );

      act(() => source().send({ type: 'menu.changed', weekStart: thisWeek }));
      await act(() => delay(100));
      write();

      expect(await screen.findByText('На гости')).toBeInTheDocument();
      expect(extra('Чимичури').getByRole('status')).toHaveTextContent('2 дози');
    });
  });

  it('сметнати над 9 дози слизат направо на 9', async () => {
    const plan = planFor(thisWeek, {
      3: withExtras({
        servings: { [dani.id]: 12, [poli.id]: 12 },
        extras: [
          { ...extraOf(chimichurri), batches: { count: 12, chosen: false } },
        ],
      }),
    });
    const requests = serveMealExtras(plan);
    const { user, extra } = await openExtras(plan);
    const sauce = extra('Чимичури');
    expect(sauce.getByRole('button', { name: /^Повече/ })).toBeDisabled();

    await user.click(sauce.getByRole('button', { name: /^По-малко/ }));

    expect(sauce.getByRole('status')).toHaveTextContent('9 дози');
    await vi.waitFor(() =>
      expect(requests.map(({ body }) => body)).toEqual([{ batches: 9 }]),
    );
  });

  it('„Вече е направено“ се отбелязва и маха за всяко допълнение', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    const requests = serveMealExtras(plan);
    const { user, extra } = await openExtras(plan);
    const ready = extra('Бял ориз').getByRole('checkbox', {
      name: /^Вече е направено/,
    });
    expect(ready).not.toBeChecked();

    await user.click(ready);
    expect(ready).toBeChecked();
    await user.click(ready);

    expect(ready).not.toBeChecked();
    await vi.waitFor(() =>
      expect(requests.map(({ body }) => body)).toEqual([
        { ready: true },
        { ready: false },
      ]),
    );
  });

  it('„Махни“ маха допълнението, а без нито едно под-изгледът е празен', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    const requests = serveMealExtras(plan);
    const { user, sheet, view, extra } = await openExtras(plan);

    await user.click(
      extra('Бял ориз').getByRole('button', { name: 'Махни Бял ориз' }),
    );
    expect(within(view).queryByText('Бял ориз')).toBeNull();
    await user.click(
      extra('Чимичури').getByRole('button', { name: 'Махни Чимичури' }),
    );

    expect(within(view).getByText('Няма нищо към ястието.')).toBeVisible();
    const base = `/api/menu/meals/${plan.meals[3]?.id}/extras`;
    await vi.waitFor(() =>
      expect(requests).toEqual([
        { method: 'DELETE', path: `${base}/${riceSide.id}` },
        { method: 'DELETE', path: `${base}/${chimichurri.id}` },
      ]),
    );
    await user.click(within(view).getByRole('button', { name: 'Назад' }));
    expect(
      within(sheet).getByRole('button', { name: /^Към ястието/ }),
    ).toHaveTextContent('няма');
  });

  it('при отказ показва съобщението на api-то и връща допълнението', async () => {
    const plan = planFor(thisWeek, { 3: withExtras() });
    server.use(
      http.delete('/api/menu/meals/:id/extras/:recipeId', () =>
        apiError(
          409,
          'conflict',
          'AI преработва менюто. Изчакай го.',
          'menu_reworking',
        ),
      ),
    );
    const { user, sheet, extra } = await openExtras(plan);

    await user.click(
      extra('Бял ориз').getByRole('button', { name: 'Махни Бял ориз' }),
    );

    expect(
      await within(sheet).findByText('AI преработва менюто. Изчакай го.'),
    ).toBeVisible();
    expect(extra('Бял ориз').getByRole('checkbox')).not.toBeChecked();
  });

  it('ястие с рецепта без допълнения има празен под-изглед, а без рецепта няма такъв ред', async () => {
    const plan = planFor(thisWeek, {
      3: withExtras({ extras: [] }),
      4: { note: 'ядем навън' },
    });
    const { user, sheet, view } = await openExtras(plan);
    expect(within(view).getByText('Няма нищо към ястието.')).toBeVisible();
    await user.click(within(sheet).getByRole('button', { name: 'Готово' }));

    await user.click(screen.getByRole('button', { name: /ядем навън/ }));

    const friday = screen.getByRole('dialog', { name: 'петък, 6 ноември' });
    expect(within(friday).queryByText('Към ястието')).toBeNull();
  });

  describe('„Добави“', () => {
    beforeEach(() =>
      serveRecipeSearch([
        dressing,
        salad,
        main,
        { ...omelette, title: 'Зелен омлет' },
        riceSide,
        chimichurri,
      ]),
    );

    const add = (view: HTMLElement) =>
      within(view).queryByRole('button', { name: 'Добави' });

    async function openSearch(plan: MealPlan) {
      const opened = await openExtras(plan);
      await opened.user.click(
        within(opened.view).getByRole('button', { name: 'Добави' }),
      );
      const search = within(opened.sheet).getByRole('region', {
        name: 'Добави към ястието',
      });
      const options = () =>
        within(within(search).getByRole('list', { name: 'Рецепти' }))
          .queryAllByRole('button')
          .map((button) => button.textContent);
      return { ...opened, search, options };
    }

    const extraTitles = (sheet: HTMLElement) =>
      within(within(sheet).getByRole('region', { name: 'Към ястието' }))
        .getAllByRole('listitem')
        .map((li) => li.querySelector('.meal-extra__title')?.textContent);

    it('салатата донася дресинга си и двете се виждат', async () => {
      const plan = planFor(thisWeek, {
        3: withExtras({ extras: [extraOf(chimichurri)] }),
      });
      const requests = serveMealExtras(plan, {
        [salad.id]: [extraOf(salad), extraOf(dressing)],
      });
      const { user, sheet, search, options } = await openSearch(plan);
      expect(within(search).getByRole('searchbox')).toHaveFocus();
      // Без закаченото чимичури и без ястия.
      await waitFor(() =>
        expect(options()).toEqual([
          'ДресингСос',
          'Зелена салатаГарнитура',
          'Бял оризГарнитура',
        ]),
      );

      await user.click(
        within(search).getByRole('button', { name: /Зелена салата/ }),
      );

      await waitFor(() =>
        expect(extraTitles(sheet)).toEqual([
          'Чимичури',
          'Зелена салата',
          'Дресинг',
        ]),
      );
      expect(requests).toEqual([
        {
          method: 'PUT',
          path: `/api/menu/meals/${plan.meals[3]?.id}/extras/${salad.id}`,
          body: {},
        },
      ]);
    });

    it('избраната се вижда веднага, преди отговора', async () => {
      const plan = planFor(thisWeek, { 3: withExtras({ extras: [] }) });
      server.use(
        http.put('/api/menu/meals/:id/extras/:recipeId', async () => {
          await delay('infinite');
        }),
      );
      const { user, sheet, search } = await openSearch(plan);

      await user.click(
        await within(search).findByRole('button', { name: /Дресинг/ }),
      );

      await waitFor(() => expect(extraTitles(sheet)).toEqual(['Дресинг']));
      expect(within(sheet).getByRole('status')).toHaveTextContent('1 доза');
    });

    it('ястие излиза при търсене по име, след гарнитурите; основната я няма', async () => {
      const plan = planFor(thisWeek, { 3: withExtras() });
      const { user, search, options } = await openSearch(plan);
      const box = within(search).getByRole('searchbox', {
        name: 'Търси рецепта',
      });

      await user.type(box, 'зелен');
      await waitFor(() =>
        expect(options()).toEqual(['Зелена салатаГарнитура', 'Зелен омлет']),
      );
      await user.clear(box);
      await user.type(box, moussaka.title);

      expect(
        await within(search).findByText('Няма друга рецепта с това име.'),
      ).toBeVisible();
    });

    it('„Назад“ от търсенето връща към допълненията, после към прегледа', async () => {
      const plan = planFor(thisWeek, { 3: withExtras() });
      const { user, sheet, search } = await openSearch(plan);

      await user.click(within(search).getByRole('button', { name: 'Назад' }));
      expect(extraTitles(sheet)).toEqual(['Бял ориз', 'Чимичури']);
      await user.click(within(sheet).getByRole('button', { name: 'Добави' }));
      window.history.back();
      await waitFor(() =>
        expect(extraTitles(sheet)).toEqual(['Бял ориз', 'Чимичури']),
      );
      window.history.back();

      expect(
        await within(sheet).findByRole('button', { name: /^Към ястието/ }),
      ).toBeVisible();
    });

    it('при отказ показва съобщението на api-то и маха избраната', async () => {
      const plan = planFor(thisWeek, { 3: withExtras() });
      server.use(
        http.put('/api/menu/meals/:id/extras/:recipeId', () =>
          apiError(409, 'conflict', 'Към ястието вече има 10 допълнения.'),
        ),
      );
      const { user, sheet, search } = await openSearch(plan);

      await user.click(
        await within(search).findByRole('button', { name: /Дресинг/ }),
      );

      expect(
        await within(sheet).findByText('Към ястието вече има 10 допълнения.'),
      ).toBeVisible();
      expect(extraTitles(sheet)).toEqual(['Бял ориз', 'Чимичури']);
    });

    it('при 10 допълнения вместо „Добави“ пише защо го няма', async () => {
      const plan = planFor(thisWeek, {
        3: withExtras({
          extras: Array.from({ length: 10 }, (_, n) => ({
            ...extraOf(riceSide),
            recipeId: `bbbbbbbb-0000-4000-8000-0000000001${10 + n}`,
            title: `Гарнитура ${n + 1}`,
          })),
        }),
      });
      const { user, view, extra } = await openExtras(plan);
      serveMealExtras(plan);
      expect(add(view)).toBeNull();
      expect(
        within(view).getByText(/^Към ястието има 10 допълнения/),
      ).toBeVisible();

      await user.click(
        extra('Гарнитура 3').getByRole('button', { name: /^Махни/ }),
      );

      expect(add(view)).toBeVisible();
    });
  });

  describe('само за четене', () => {
    const decided = () =>
      withExtras({
        extras: [
          { ...extraOf(riceSide), ready: true },
          {
            ...extraOf(chimichurri),
            batches: { count: 3, chosen: true },
          },
        ],
      });

    async function expectDecidedReadOnly(plan: MealPlan, day: number) {
      const { view, extra } = await openExtras(plan, day);
      expectReadOnly(view);
      expect(extra('Бял ориз').getByText('Вече е направено')).toBeVisible();
      expect(extra('Чимичури').getByText('3 дози')).toBeVisible();
      expect(extra('Чимичури').queryByText('Вече е направено')).toBeNull();
    }

    it('на минал ден', () =>
      expectDecidedReadOnly(planFor(thisWeek, { 0: decided() }), 0));

    it('в минала седмица', () =>
      expectDecidedReadOnly(planFor(lastWeek, { 3: decided() }), 3));

    it('докато AI преработва менюто', () => {
      serveWeekRework(pendingRework);
      return expectDecidedReadOnly(planFor(thisWeek, { 3: decided() }), 3);
    });

    it('на устройство без действащ потребител (kiosk)', () => {
      setUpDevice('kiosk');
      return expectDecidedReadOnly(planFor(thisWeek, { 3: decided() }), 3);
    });
  });
});
