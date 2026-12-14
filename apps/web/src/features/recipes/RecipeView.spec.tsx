import type { Recipe } from '@family/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiError, dani, server } from '../../test/msw';
import {
  chickenWithRice,
  chimichurri,
  linkTo,
  riceSide,
  serveRating,
  sourcePhotoIds,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

function serveRecipe(recipe: Recipe = chickenWithRice) {
  server.use(
    http.get(`/api/recipes/${recipe.id}`, () => HttpResponse.json({ recipe })),
  );
}

describe('RecipeView', () => {
  it('показва продуктите по щандове с количество и единица, и номерираните стъпки', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Пиле с ориз' }),
    ).toBeInTheDocument();
    expect(screen.getByText('4 порции')).toBeInTheDocument();
    expect(screen.getByText('45 мин')).toBeInTheDocument();

    const meat = screen.getByRole('list', { name: 'Месо и колбаси' });
    expect(within(meat).getByRole('listitem')).toHaveTextContent(
      'пилешко филе500 г',
    );
    expect(
      within(screen.getByRole('list', { name: 'Плод и зеленчук' })).getByRole(
        'listitem',
      ),
    ).toHaveTextContent('лук2 бр.');
    expect(
      within(
        screen.getByRole('list', { name: 'Подправки, сосове и бакалия' }),
      ).getByRole('listitem'),
    ).toHaveTextContent('солпо вкус');

    const steps = within(
      screen.getByRole('list', { name: 'Стъпки' }),
    ).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      'Нарежи пилето.',
      'Задуши с лука.',
    ]);

    expect(screen.getByRole('link', { name: 'Източник' })).toHaveAttribute(
      'href',
      'https://recepti.example/pile-s-oriz',
    );
    expect(
      screen.getByText(/≈ хранителна стойност на 100 г/),
    ).toHaveTextContent('150 kcal');
    expect(screen.getByRole('link', { name: 'Редактирай' })).toHaveAttribute(
      'href',
      `/recipes/${chickenWithRice.id}/edit`,
    );
  });

  it('свързаните рецепти са линкове с вида си и обозначение за архивирана; докосване отваря рецептата', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRecipe({
      ...chickenWithRice,
      linkedRecipes: [
        linkTo(riceSide),
        { ...linkTo(chimichurri), archivedAt: '2026-12-01T10:00:00.000Z' },
      ],
    });
    serveRecipe(riceSide);

    renderApp(`/recipes/${chickenWithRice.id}`);

    const links = within(
      await screen.findByRole('region', { name: 'Върви с' }),
    ).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Бял оризГарнитура',
      'ЧимичуриСосАрхивирана',
    ]);

    await user.click(links[0] as HTMLElement);

    expect(
      await screen.findByRole('heading', { name: 'Бял ориз', level: 1 }),
    ).toBeInTheDocument();
    // Без свързани рецепти секцията я няма.
    expect(
      screen.queryByRole('region', { name: 'Върви с' }),
    ).not.toBeInTheDocument();
  });

  it('показва компонента като заглавие с порциите му над редовете му', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe({
      ...chickenWithRice,
      components: [
        { name: 'Песто', servings: 5 },
        { name: 'Сос', servings: 1 },
      ],
      ingredients: chickenWithRice.ingredients.map((line, index) => ({
        ...line,
        component: index === 0 ? null : index - 1,
      })),
    });

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Песто · за 5 порции' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Песто · за 5 порции' }))
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual(['лук2 бр.']);
    expect(
      within(screen.getByRole('list', { name: 'Сос · за 1 порция' }))
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual(['солпо вкус']);
    // Главните редове са по щандове, без тези на компонентите.
    expect(
      within(screen.getByRole('list', { name: 'Месо и колбаси' }))
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual(['пилешко филе500 г']);
    expect(
      screen.queryByRole('list', { name: 'Плод и зеленчук' }),
    ).not.toBeInTheDocument();
  });

  it('показва подготовката над продуктите, с иконите на видовете и надписите', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe({
      ...chickenWithRice,
      preparation: [
        { kind: 'oven', degrees: 200, fan: 'fan', rack: 'middle' },
        { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
        { kind: 'fridge', text: 'извади пилето', minutesBefore: 30 },
      ],
    });

    renderApp(`/recipes/${chickenWithRice.id}`);

    const heading = await screen.findByRole('heading', { name: 'Подготовка' });
    const items = within(
      screen.getByRole('list', { name: 'Подготовка' }),
    ).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      '🔥200° · с вентилатор · средна скара',
      '💧накисни боба · от вечерта',
      '🧊извади пилето · 30 мин преди',
    ]);
    expect(
      within(items[0] as HTMLElement).getByRole('img', { name: 'Фурна' }),
    ).toBeInTheDocument();
    // Разделът е над продуктите.
    const products = screen.getByRole('heading', { name: 'Продукти' });
    expect(
      heading.compareDocumentPosition(products) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('рецепта без подготовка няма раздел „Подготовка“', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Продукти' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Подготовка' }),
    ).not.toBeInTheDocument();
  });

  it('стъпка със снимка има миниатюра, която се отваря на цял екран', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const photoId = 'eeeeeeee-1111-4000-8000-000000000001';
    serveRecipe({
      ...chickenWithRice,
      steps: [{ text: 'Нарежи пилето.' }, { text: 'Задуши с лука.', photoId }],
    });

    renderApp(`/recipes/${chickenWithRice.id}`);

    const steps = within(
      await screen.findByRole('list', { name: 'Стъпки' }),
    ).getAllByRole('listitem');
    expect(within(steps[0] as HTMLElement).queryByRole('img')).toBeNull();
    const thumbnail = within(steps[1] as HTMLElement).getByRole('img', {
      name: 'Снимката на стъпка 2',
    });
    expect(thumbnail.getAttribute('src')).toMatch(
      new RegExp(`^/api/step-photos/${photoId}\\?w=\\d+$`),
    );

    await user.click(
      screen.getByRole('button', { name: 'Снимката на стъпка 2 на цял екран' }),
    );
    const viewer = screen.getByRole('dialog', { name: 'Снимката на стъпка 2' });
    expect(within(viewer).getByRole('img')).toHaveAttribute(
      'src',
      `/api/step-photos/${photoId}`,
    );

    await user.click(within(viewer).getByRole('button', { name: 'Затвори' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('на TV стъпките са без снимки', async () => {
    setUpDevice('tv');
    serveRecipe({
      ...chickenWithRice,
      steps: [
        {
          text: 'Нарежи пилето.',
          photoId: 'eeeeeeee-1111-4000-8000-000000000001',
        },
      ],
    });

    renderApp(`/recipes/${chickenWithRice.id}`);

    const steps = await screen.findByRole('list', { name: 'Стъпки' });
    expect(steps).toHaveTextContent('Нарежи пилето.');
    expect(within(steps).queryByRole('img')).toBeNull();
  });

  describe('Източник (GLOSSARY: Източник на рецепта)', () => {
    const pastedText =
      'Пиле с ориз\n\nПродукти:\n- 500 г пиле\n\nНарежи пилето.';

    it('само с текст „Източник“ отваря лист с текста, със запазените редове', async () => {
      const user = userEvent.setup();
      setUpDevice('phone', dani.id);
      serveRecipe({
        ...chickenWithRice,
        sourceUrl: undefined,
        sourceText: pastedText,
      });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await user.click(await screen.findByRole('button', { name: 'Източник' }));

      const sheet = screen.getByRole('dialog', { name: 'Източник' });
      expect(within(sheet).getByRole('blockquote').textContent).toBe(
        pastedText,
      );
      expect(within(sheet).queryByRole('link')).toBeNull();
    });

    it('с текст и линк листът с текста съдържа и линка, който се отваря в нов таб', async () => {
      const user = userEvent.setup();
      setUpDevice('phone', dani.id);
      serveRecipe({ ...chickenWithRice, sourceText: pastedText });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await user.click(await screen.findByRole('button', { name: 'Източник' }));

      const sheet = screen.getByRole('dialog', { name: 'Източник' });
      expect(within(sheet).getByRole('blockquote').textContent).toBe(
        pastedText,
      );
      const link = within(sheet).getByRole('link', {
        name: 'https://recepti.example/pile-s-oriz',
      });
      expect(link).toHaveAttribute(
        'href',
        'https://recepti.example/pile-s-oriz',
      );
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('със снимки „Източник“ ги отваря на цял екран една след друга, с номер „1/3“', async () => {
      const user = userEvent.setup();
      setUpDevice('phone', dani.id);
      serveRecipe({
        ...chickenWithRice,
        sourceUrl: undefined,
        sourcePhotos: [...sourcePhotoIds],
      });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await user.click(await screen.findByRole('button', { name: 'Източник' }));

      const viewer = screen.getByRole('dialog', {
        name: 'Снимките на източника',
      });
      const shown = () => within(viewer).getByRole('img');
      expect(shown()).toHaveAttribute(
        'src',
        `/api/source-photos/${sourcePhotoIds[0]}`,
      );
      expect(viewer).toHaveTextContent('1/3');
      const previous = within(viewer).getByRole('button', {
        name: 'Предишна снимка',
      });
      const next = within(viewer).getByRole('button', {
        name: 'Следваща снимка',
      });
      expect(previous).toBeDisabled();

      await user.click(next);
      expect(viewer).toHaveTextContent('2/3');
      expect(shown()).toHaveAttribute(
        'src',
        `/api/source-photos/${sourcePhotoIds[1]}`,
      );
      await user.keyboard('{ArrowRight}');
      expect(viewer).toHaveTextContent('3/3');
      expect(shown()).toHaveAttribute(
        'src',
        `/api/source-photos/${sourcePhotoIds[2]}`,
      );
      expect(next).toBeDisabled();
      await user.keyboard('{ArrowLeft}');
      await user.click(previous);
      expect(viewer).toHaveTextContent('1/3');

      await user.click(within(viewer).getByRole('button', { name: 'Затвори' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('една снимка е без номер и без превъртане', async () => {
      const user = userEvent.setup();
      setUpDevice('phone', dani.id);
      serveRecipe({
        ...chickenWithRice,
        sourceUrl: undefined,
        sourcePhotos: [sourcePhotoIds[0] as string],
      });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await user.click(await screen.findByRole('button', { name: 'Източник' }));

      const viewer = screen.getByRole('dialog', {
        name: 'Снимките на източника',
      });
      expect(within(viewer).getByRole('img')).toHaveAttribute(
        'src',
        `/api/source-photos/${sourcePhotoIds[0]}`,
      );
      expect(viewer).not.toHaveTextContent('1/1');
      expect(
        within(viewer).queryByRole('button', { name: 'Следваща снимка' }),
      ).toBeNull();
    });

    it('само с линк „Източник“ е връзка, която се отваря в нов таб', async () => {
      setUpDevice('phone', dani.id);
      serveRecipe();

      renderApp(`/recipes/${chickenWithRice.id}`);

      const link = await screen.findByRole('link', { name: 'Източник' });
      expect(link).toHaveAttribute('target', '_blank');
      expect(screen.queryByRole('button', { name: 'Източник' })).toBeNull();
    });

    it('без линк и без текст няма „Източник“', async () => {
      setUpDevice('phone', dani.id);
      serveRecipe({ ...chickenWithRice, sourceUrl: undefined });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await screen.findByRole('heading', { name: 'Пиле с ориз' });
      expect(screen.queryByText('Източник')).toBeNull();
    });

    it('на TV източник не се показва', async () => {
      setUpDevice('tv');
      serveRecipe({
        ...chickenWithRice,
        sourceText: pastedText,
        sourcePhotos: [...sourcePhotoIds],
      });

      renderApp(`/recipes/${chickenWithRice.id}`);

      await screen.findByRole('heading', { name: 'Пиле с ориз' });
      expect(screen.queryByText('Източник')).toBeNull();
    });
  });

  it('рецепта, която не е ястие, показва вида си и пак се оценява и готви', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    const marinade: Recipe = {
      ...chickenWithRice,
      title: 'Марината за пиле',
      kind: 'marinade',
      tags: ['quick'],
    };
    serveRecipe(marinade);
    const calls = serveRating([marinade]);

    renderApp(`/recipes/${marinade.id}`);

    expect(await screen.findByText('Марината')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Готви' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '4 от 5' }));
    await expect.poll(() => calls).toEqual([{ id: marinade.id, rating: 4 }]);
  });

  it('показва добива до порциите, а съветите в отделна секция', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe({
      ...chickenWithRice,
      yieldText: 'около 300 мл',
      tips: 'До 4 дни в хладилник.\nСтава и за риба.',
    });

    renderApp(`/recipes/${chickenWithRice.id}`);

    const servings = await screen.findByText('4 порции');
    expect(servings.nextElementSibling).toHaveTextContent(
      'Добив: около 300 мл',
    );
    expect(
      within(screen.getByRole('region', { name: 'Съвети' })).getByText(
        /До 4 дни в хладилник\.\s+Става и за риба\./,
      ),
    ).toBeInTheDocument();
  });

  it('без добив и съвети няма място за тях', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    await screen.findByRole('heading', { name: 'Пиле с ориз' });
    expect(screen.queryByText(/Добив/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Съвети' }),
    ).not.toBeInTheDocument();
  });

  it('ястието е без значка за вида', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    await screen.findByRole('heading', { name: 'Пиле с ориз' });
    expect(screen.queryByText('Ястие')).not.toBeInTheDocument();
  });

  it('рецепта за наш уред показва значка с цялото му име', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe({ ...chickenWithRice, appliance: 'грил (Tefal)' });

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(await screen.findByText('🔌 грил (Tefal)')).toBeInTheDocument();
  });

  it('рецепта без уред няма значка', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    await screen.findByRole('heading', { name: 'Пиле с ориз' });
    expect(screen.queryByText(/🔌/)).not.toBeInTheDocument();
  });

  it('дълго време се чете в часове: 225 мин са „3 ч 45 мин“', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe({ ...chickenWithRice, prepMinutes: 225 });

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(await screen.findByText('3 ч 45 мин')).toBeInTheDocument();
  });

  it('„Архивирай“ праща заявката и предлага „Върни“', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRecipe();
    let archived = false;
    server.use(
      http.post(`/api/recipes/${chickenWithRice.id}/archive`, () => {
        archived = true;
        return HttpResponse.json({
          recipe: {
            ...chickenWithRice,
            archivedAt: '2026-10-25T10:00:00.000Z',
          },
        });
      }),
    );

    renderApp(`/recipes/${chickenWithRice.id}`);
    await user.click(await screen.findByRole('button', { name: 'Архивирай' }));

    expect(
      await screen.findByRole('button', { name: 'Върни' }),
    ).toBeInTheDocument();
    expect(archived).toBe(true);
    expect(screen.getByText('Архивирана')).toBeInTheDocument();
  });

  it('звездите под заглавието поставят оценката, а натискане на същата звезда я маха', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRecipe();
    const calls = serveRating();

    renderApp(`/recipes/${chickenWithRice.id}`);
    const stars = await screen.findByRole('group', { name: 'Оценка' });
    expect(stars).toHaveAccessibleDescription('Неоценена');

    await user.click(within(stars).getByRole('button', { name: '4 от 5' }));

    expect(
      within(stars).getByRole('button', { name: '4 от 5' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => calls)
      .toEqual([{ id: chickenWithRice.id, rating: 4 }]);

    await user.click(within(stars).getByRole('button', { name: '2 от 5' }));
    await user.click(within(stars).getByRole('button', { name: '2 от 5' }));

    await expect.poll(() => calls.length).toBe(3);
    expect(calls.at(-1)).toEqual({ id: chickenWithRice.id, rating: null });
    expect(stars).toHaveAccessibleDescription('Неоценена');
    for (const star of within(stars).getAllByRole('button')) {
      expect(star).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('при грешка оценката се връща', async () => {
    const user = userEvent.setup();
    setUpDevice('phone', dani.id);
    serveRecipe({ ...chickenWithRice, rating: 3 });
    server.use(
      http.put('/api/recipes/:id/rating', () =>
        apiError(404, 'not_found', 'Няма такава рецепта'),
      ),
    );

    renderApp(`/recipes/${chickenWithRice.id}`);
    const stars = await screen.findByRole('group', { name: 'Оценка' });
    await user.click(within(stars).getByRole('button', { name: '5 от 5' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Няма такава рецепта',
    );
    expect(
      within(stars).getByRole('button', { name: '3 от 5' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it.each(['kiosk', 'tv'] as const)(
    'на %s без избран потребител рецептата няма бутони за писане, а оценката е само за четене',
    async (mode) => {
      setUpDevice(mode);
      serveRecipe({ ...chickenWithRice, rating: 4 });

      renderApp(`/recipes/${chickenWithRice.id}`);

      expect(
        await screen.findByRole('heading', { name: 'Пиле с ориз' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Оценка 4 от 5' })).toBeVisible();
      expect(screen.queryByRole('group', { name: 'Оценка' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Редактирай' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Архивирай' })).toBeNull();
      // „Как мина?“ работи и без действащ потребител, но не на TV.
      expect(
        screen.queryAllByRole('button').map((button) => button.textContent),
      ).toEqual(mode === 'kiosk' ? ['Как мина?'] : []);
    },
  );

  it.each(['phone', 'kiosk'] as const)(
    'на %s „Как мина?“ отваря листа с текущата оценка, а „Пропусни“ го затваря',
    async (mode) => {
      const user = userEvent.setup();
      setUpDevice(mode, mode === 'phone' ? dani.id : undefined);
      serveRecipe({ ...chickenWithRice, rating: 4 });

      const { router } = renderApp(`/recipes/${chickenWithRice.id}`);
      await user.click(
        await screen.findByRole('button', { name: 'Как мина?' }),
      );
      const sheet = await screen.findByRole('dialog', { name: 'Как мина?' });
      expect(
        within(within(sheet).getByRole('group', { name: 'Оценка' })).getByRole(
          'button',
          { name: '4 от 5' },
        ),
      ).toHaveAttribute('aria-pressed', 'true');

      await user.click(within(sheet).getByRole('button', { name: 'Пропусни' }));

      expect(screen.queryByRole('dialog', { name: 'Как мина?' })).toBeNull();
      expect(router.state.location.pathname).toBe(
        `/recipes/${chickenWithRice.id}`,
      );
    },
  );

  it('kiosk не предлага писане и когато телефонът е оставил потребител в паметта', async () => {
    setUpDevice('kiosk', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    await screen.findByRole('heading', { name: 'Пиле с ориз' });
    expect(screen.queryByRole('group', { name: 'Оценка' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Редактирай' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Архивирай' })).toBeNull();
  });

  it('с избран потребител рецептата предлага оценка, „Редактирай“ и „Архивирай“', async () => {
    setUpDevice('phone', dani.id);
    serveRecipe();

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(
      await screen.findByRole('group', { name: 'Оценка' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Редактирай' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Архивирай' })).toBeVisible();
  });

  it('за непозната рецепта показва съобщението от api', async () => {
    setUpDevice('phone', dani.id);
    server.use(
      http.get('/api/recipes/:id', () =>
        apiError(404, 'not_found', 'Няма такава рецепта'),
      ),
    );

    renderApp(`/recipes/${chickenWithRice.id}`);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Няма такава рецепта',
    );
  });
});
