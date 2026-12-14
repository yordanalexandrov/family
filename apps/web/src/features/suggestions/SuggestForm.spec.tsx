import type { RecipeSuggestParams } from '@family/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { seedAppliances, serveAppliances } from '../../test/appliances';
import {
  planFor,
  servePlans,
  serveThreads,
  thisWeek,
  threadLine,
} from '../../test/menu';
import { dani, poli, server } from '../../test/msw';
import { renderApp, setUpDevice } from '../../test/render';
import { doneRequest, pendingRequest, requestId } from '../../test/suggestions';

/** Записва телата на `POST …/requests`; заявката веднага е `pending`. */
function serveRequests() {
  const sent: RecipeSuggestParams[] = [];
  server.use(
    http.get('/api/recipe-suggestions/requests', () =>
      HttpResponse.json({ requests: [doneRequest] }),
    ),
    http.post('/api/recipe-suggestions/requests', async ({ request }) => {
      sent.push((await request.json()) as RecipeSuggestParams);
      return HttpResponse.json({ request: pendingRequest }, { status: 202 });
    }),
    http.get(`/api/recipe-suggestions/requests/${requestId}`, () =>
      HttpResponse.json({ request: pendingRequest, suggestions: [] }),
    ),
  );
  return sent;
}

describe('SuggestForm', () => {
  it('няколко слота, интервала и тага и подсказка → правилното тяло и към заявката', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const sent = serveRequests();

    renderApp('/recipes/suggest');

    await user.click(await screen.findByRole('button', { name: 'Обяд' }));
    await user.click(screen.getByRole('button', { name: 'Вечеря' }));
    await user.click(screen.getByRole('button', { name: 'до 15 мин' }));
    await user.click(screen.getByRole('button', { name: '30–45 мин' }));
    await user.click(screen.getByRole('button', { name: '45–60 мин' }));
    // Второ натискане маха избора.
    await user.click(screen.getByRole('button', { name: '45–60 мин' }));
    await user.click(screen.getByRole('button', { name: 'бързо' }));
    await user.click(screen.getByRole('button', { name: 'подходящо за дете' }));
    expect(screen.getByRole('button', { name: 'Обяд' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Подсказка' }),
      '  нещо с пиле ',
    );
    expect(screen.getByText('14/200')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Поискай предложения' }),
    );

    expect(await screen.findByText(/Търся рецепти/)).toBeInTheDocument();
    expect(sent).toEqual([
      {
        slots: ['lunch', 'dinner'],
        times: ['0-15', '30-45'],
        tags: ['quick', 'kid_friendly'],
        hint: 'нещо с пиле',
      },
    ]);
  });

  it('от ястие в менюто: вечерята е избрана и заявката е за ястието, докато не е махнато', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const sent = serveRequests();
    const mealId = 'eeeeeeee-0000-4000-8000-000000000003';

    renderApp(
      `/recipes/suggest?slots=${encodeURIComponent('["dinner"]')}&mealId=${mealId}&mealDate=2026-11-04`,
    );

    expect(
      await screen.findByRole('region', { name: 'Агентът ще вземе предвид' }),
    ).toHaveTextContent('ср 4.11');
    expect(screen.getByRole('button', { name: 'Вечеря' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(
      screen.getByRole('button', { name: 'Поискай предложения' }),
    );

    expect(await screen.findByText(/Търся рецепти/)).toBeInTheDocument();
    expect(sent).toEqual([{ slots: ['dinner'], mealId }]);
  });

  it('от ястие: картата показва ястието и коментарите, а разгъването и системните редове', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRequests();
    const plan = planFor(thisWeek, {
      2: {
        recipeId: 'a0000000-0000-4000-8000-000000000003',
        recipe: { title: 'Мусака', archivedAt: null, rating: null },
      },
    });
    const mealId = plan.meals[2]?.id ?? '';
    servePlans({ [thisWeek]: plan });
    serveThreads(plan, {
      [mealId]: [
        threadLine(mealId, 1, {
          kind: 'system',
          body: 'смени рецептата на Мусака',
        }),
        threadLine(mealId, 2, {
          authorUserId: poli.id,
          body: 'без патладжан този път',
        }),
        threadLine(mealId, 3, { body: 'нещо по-леко' }),
      ],
    });

    renderApp(
      `/recipes/suggest?slots=${encodeURIComponent('["dinner"]')}&mealId=${mealId}&mealDate=2026-11-04`,
    );

    const card = await screen.findByRole('region', {
      name: 'Агентът ще вземе предвид',
    });
    expect(await within(card).findByText('Мусака')).toBeInTheDocument();
    expect(card).toHaveTextContent('Вечеря · ср 4.11 · сега: Мусака');
    const lines = await within(card).findByRole('list', {
      name: 'Разговор по ястието',
    });
    expect(
      within(lines)
        .getAllByRole('listitem')
        .map((line) => line.querySelector('.thread__body')?.textContent),
    ).toEqual(['без патладжан този път', 'нещо по-леко']);
    expect(lines).toHaveTextContent('Поли');
    expect(within(card).queryByText(/смени рецептата/)).toBeNull();

    const toggle = within(card).getByRole('button', {
      name: 'Целият разговор (+1)',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(within(lines).getAllByRole('listitem')).toHaveLength(3);
    expect(
      within(card).getByText('Дани смени рецептата на Мусака'),
    ).toBeInTheDocument();

    await user.click(
      within(card).getByRole('button', { name: 'Само коментарите' }),
    );
    expect(within(card).queryByText(/смени рецептата/)).toBeNull();
  });

  it('от ястие без разговор: „Още няма коментари.“ и без разгъване', async () => {
    setUpDevice('phone', dani.id);
    serveRequests();
    const plan = planFor(thisWeek);
    servePlans({ [thisWeek]: plan });
    serveThreads(plan);

    renderApp(
      `/recipes/suggest?slots=${encodeURIComponent('["dinner"]')}&mealId=${plan.meals[2]?.id}&mealDate=2026-11-04`,
    );

    const card = await screen.findByRole('region', {
      name: 'Агентът ще вземе предвид',
    });
    expect(
      await within(card).findByText('Още няма коментари.'),
    ).toBeInTheDocument();
    expect(
      within(card).queryByRole('button', { name: /Целият разговор/ }),
    ).toBeNull();
  });

  it('„Махни“ праща заявката без ястието', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const sent = serveRequests();

    renderApp(
      `/recipes/suggest?slots=${encodeURIComponent('["dinner"]')}&mealId=eeeeeeee-0000-4000-8000-000000000003&mealDate=2026-11-04`,
    );
    await user.click(
      await screen.findByRole('button', {
        name: 'Без коментарите по ястието',
      }),
    );

    expect(
      screen.queryByRole('region', { name: 'Агентът ще вземе предвид' }),
    ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Поискай предложения' }),
    );
    expect(await screen.findByText(/Търся рецепти/)).toBeInTheDocument();
    expect(sent).toEqual([{ slots: ['dinner'] }]);
  });

  it('без слот не праща; без време, тагове и подсказка праща само слота', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const sent = serveRequests();

    renderApp('/recipes/suggest');
    const submit = await screen.findByRole('button', {
      name: 'Поискай предложения',
    });
    expect(submit).toBeDisabled();
    // Слотовете не са сред таговете.
    expect(
      screen.getByRole('group', { name: 'Тагове' }).textContent,
    ).not.toMatch(/закуска|обяд|вечеря/);

    await user.click(screen.getByRole('button', { name: 'Закуска' }));
    await user.click(submit);

    await screen.findByText(/Търся рецепти/);
    expect(sent).toEqual([{ slots: ['breakfast'] }]);
  });

  it('над бутона е редът с включените уреди и води към тях в Настройки', async () => {
    setUpDevice('phone', dani.id);
    serveRequests();
    serveAppliances(
      seedAppliances.map((appliance) => {
        if (appliance.name === 'sous vide') {
          return { ...appliance, enabled: false };
        }
        // Име, запазено цяло, защото краткото съвпада с друго.
        return appliance.name === 'пасатор'
          ? { ...appliance, name: 'пасатор (Bosch)' }
          : appliance;
      }),
    );

    renderApp('/recipes/suggest');

    const line = await screen.findByText(/^Уреди:/);
    expect(line).toHaveTextContent(
      'Уреди: air fryer, мултикукър, вакуум машина, кухненски робот ×2, пасатор (Bosch) — предпочитани',
    );
    expect(
      screen.getByRole('link', { name: 'Промени уредите' }),
    ).toHaveAttribute('href', '/settings#appliances');
  });

  it('без включени уреди редът го казва', async () => {
    setUpDevice('phone', dani.id);
    serveRequests();
    serveAppliances(
      seedAppliances.map((appliance) => ({ ...appliance, enabled: false })),
    );

    renderApp('/recipes/suggest');

    expect(await screen.findByText('Уреди: няма включени')).toBeInTheDocument();
  });

  it('под формата са последните заявки с линк към тях', async () => {
    setUpDevice('phone', dani.id);
    const limits: (string | null)[] = [];
    serveRequests();
    server.use(
      http.get('/api/recipe-suggestions/requests', ({ request }) => {
        limits.push(new URL(request.url).searchParams.get('limit'));
        return HttpResponse.json({ requests: [doneRequest] });
      }),
    );

    renderApp('/recipes/suggest');

    const link = await screen.findByRole('link', { name: /вечеря/ });
    expect(link).toHaveTextContent('готова');
    expect(link).toHaveAttribute('href', `/recipes/suggest/${requestId}`);
    expect(limits).toEqual(['10']);
  });

  it('503 openclaw_unavailable показва, че AI не е наличен', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRequests();
    server.use(
      http.post('/api/recipe-suggestions/requests', () =>
        HttpResponse.json(
          {
            error: 'openclaw_unavailable',
            message: 'OpenClaw is not configured',
          },
          { status: 503 },
        ),
      ),
    );

    renderApp('/recipes/suggest');
    await user.click(await screen.findByRole('button', { name: 'Обяд' }));
    await user.click(
      screen.getByRole('button', { name: 'Поискай предложения' }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'AI не е на разположение в момента',
    );
  });

  it('регистърът има бутон „Поискай предложения“', async () => {
    setUpDevice('phone', dani.id);
    server.use(
      http.get('/api/recipes', () => HttpResponse.json({ recipes: [] })),
    );

    renderApp('/recipes');

    expect(
      await screen.findByRole('link', { name: 'Поискай предложения' }),
    ).toHaveAttribute('href', '/recipes/suggest');
  });
});
