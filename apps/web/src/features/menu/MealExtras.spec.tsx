import type { Meal, MealPlan } from '@family/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { chimichurri, extraOf, riceSide } from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const [, , moussaka] = dinnerRecipes;

/** Мусака с бял ориз и чимичури (за 2 порции, колкото е ястието). */
const withExtras = (overrides: Partial<Meal> = {}): Partial<Meal> => ({
  recipeId: moussaka.id,
  recipe: { title: moussaka.title, archivedAt: null, rating: null },
  extras: [extraOf(riceSide), extraOf(chimichurri)],
  ...overrides,
});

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
