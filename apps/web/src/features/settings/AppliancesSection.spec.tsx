import type { ListedAppliance } from '@family/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { seedAppliances, serveAppliances } from '../../test/appliances';
import { apiError, dani, server } from '../../test/msw';
import { chickenWithRice } from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

async function findSection() {
  return screen.findByRole('region', { name: 'Уреди' });
}

const sousVide = seedAppliances[2];

/** Уредите по seed-а, а sous vide с подменени полета. */
function withChange(change: Partial<ListedAppliance>): ListedAppliance[] {
  return seedAppliances.map((a) =>
    a.id === sousVide?.id ? { ...a, ...change } : a,
  );
}

/** Отваря редакцията на sous vide. */
async function openForm(user: UserEvent, section: HTMLElement) {
  await user.click(
    await within(section).findByRole('button', {
      name: 'Редактирай sous vide',
    }),
  );
  return within(section).getByRole('form', { name: 'sous vide' });
}

describe('Настройки → Уреди', () => {
  beforeEach(() => {
    setUpDevice('phone', dani.id);
  });

  it('показва уредите с превключвател; изключването праща PUT и остава изключено', async () => {
    const api = serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const switches = await within(section).findAllByRole('switch');
    expect(switches).toHaveLength(6);
    const toggle = within(section).getByRole('switch', { name: 'sous vide' });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    await waitFor(() =>
      expect(api.requests).toEqual([
        {
          method: 'PUT',
          path: `/api/appliances/${sousVide?.id}`,
          body: { enabled: false },
        },
      ]),
    );
    expect(api.appliances[2]?.enabled).toBe(false);
  });

  it('описанието е под името; уред без описание е само с името', async () => {
    serveAppliances();
    renderApp('/settings');

    const section = await findSection();
    const robot = await within(section).findByRole('switch', {
      name: 'кухненски робот ×2',
    });
    expect(robot).toHaveAccessibleDescription(
      'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
    );
    expect(
      within(section).getByText('само за сухи продукти', { exact: false }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole('switch', { name: 'пасатор' }),
    ).not.toHaveAccessibleDescription();
  });

  it('редът показва „📖 Упътване“ само за уред с упътване', async () => {
    serveAppliances(withChange({ manual: 'яйца: 63 °C' }));
    renderApp('/settings');

    const section = await findSection();
    expect(
      await within(section).findByRole('button', {
        name: 'Редактирай sous vide',
      }),
    ).toHaveAccessibleDescription('📖 Упътване');
    expect(within(section).getAllByText('📖 Упътване')).toHaveLength(1);
  });

  it('докосване на текста отваря редакция с данните на уреда, без да го превключва', async () => {
    const api = serveAppliances(
      withChange({ description: 'Anova; до 95 °C', manual: 'яйца: 63 °C' }),
    );
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    await user.click(await within(section).findByText('Anova; до 95 °C'));

    const form = within(section).getByRole('form', { name: 'sous vide' });
    expect(within(form).getByLabelText('Име')).toHaveValue('sous vide');
    expect(within(form).getByLabelText('Описание (по избор)')).toHaveValue(
      'Anova; до 95 °C',
    );
    expect(within(form).getByLabelText('Упътване (по избор)')).toHaveValue(
      'яйца: 63 °C',
    );
    expect(api.requests).toEqual([]);
  });

  it('с клавиатура: редакцията се отваря с Enter, а „Откажи“ връща фокуса на реда без промяна', async () => {
    const api = serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const open = () =>
      within(section).getByRole('button', { name: 'Редактирай sous vide' });
    await within(section).findByRole('switch', { name: 'sous vide' });
    open().focus();
    await user.keyboard('{Enter}');

    const form = within(section).getByRole('form', { name: 'sous vide' });
    expect(form).toHaveFocus();
    await user.type(within(form).getByLabelText('Име'), ' 2');
    await user.click(within(form).getByRole('button', { name: 'Откажи' }));

    expect(form).not.toBeInTheDocument();
    expect(open()).toHaveFocus();
    await user.tab();
    expect(
      within(section).getByRole('switch', { name: 'sous vide' }),
    ).toHaveFocus();
    expect(api.requests).toEqual([]);
  });

  it('„Запази“ праща само промененото; изчистеното описание се маха', async () => {
    const api = serveAppliances(withChange({ description: 'Anova' }));
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    await user.clear(within(form).getByLabelText('Описание (по избор)'));
    await user.type(
      within(form).getByLabelText('Упътване (по избор)'),
      'яйца: 63 °C{Enter}пържола: 56 °C',
    );
    await user.click(within(form).getByRole('button', { name: 'Запази' }));

    expect(
      await within(section).findByRole('button', {
        name: 'Редактирай sous vide',
      }),
    ).toHaveAccessibleDescription('📖 Упътване');
    expect(within(section).queryByText('Anova')).not.toBeInTheDocument();
    expect(api.requests).toEqual([
      {
        method: 'PUT',
        path: `/api/appliances/${sousVide?.id}`,
        body: { description: null, manual: 'яйца: 63 °C\nпържола: 56 °C' },
      },
    ]);
  });

  it('„Запази“ без промяна само затваря', async () => {
    const api = serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    await user.click(within(form).getByRole('button', { name: 'Запази' }));

    expect(form).not.toBeInTheDocument();
    expect(api.requests).toEqual([]);
  });

  it('заето име е грешка под полето, а написаното остава', async () => {
    serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    const name = within(form).getByLabelText('Име');
    await user.clear(name);
    await user.type(name, 'Пасатор');
    await user.type(
      within(form).getByLabelText('Упътване (по избор)'),
      'яйца: 63 °C',
    );
    await user.click(within(form).getByRole('button', { name: 'Запази' }));

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription('Този уред вече е в списъка'),
    );
    expect(name).toBeInvalid();
    expect(name).toHaveFocus();
    expect(name).toHaveValue('Пасатор');
    expect(within(form).getByLabelText('Упътване (по избор)')).toHaveValue(
      'яйца: 63 °C',
    );

    await user.type(name, ' 2');
    expect(name).toBeValid();
  });

  it('празно име и твърде дълго упътване са грешки под полетата и не се пращат', async () => {
    const api = serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    const name = within(form).getByLabelText('Име');
    const manual = within(form).getByLabelText('Упътване (по избор)');
    await user.clear(name);
    await user.click(manual);
    await user.paste('а'.repeat(4001));
    await user.click(within(form).getByRole('button', { name: 'Запази' }));

    expect(name).toHaveAccessibleDescription('Въведи име');
    expect(manual).toHaveAccessibleDescription('До 4000 знака, сега са 4001');
    expect(manual).toHaveValue('а'.repeat(4001));
    expect(api.requests).toEqual([]);
  });

  it('новото име се вижда в рецептата без презареждане', async () => {
    const api = serveAppliances();
    server.use(
      http.get(`/api/recipes/${chickenWithRice.id}`, () =>
        HttpResponse.json({
          recipe: { ...chickenWithRice, appliance: api.appliances[2]?.name },
        }),
      ),
    );
    const user = userEvent.setup();
    const { router } = renderApp(`/recipes/${chickenWithRice.id}`);
    await screen.findByText('🔌 sous vide');

    await act(() => router.navigate({ to: '/settings' }));
    const section = await findSection();
    const form = await openForm(user, section);
    const name = within(form).getByLabelText('Име');
    await user.clear(name);
    await user.type(name, 'бавна вана');
    await user.click(within(form).getByRole('button', { name: 'Запази' }));
    await within(section).findByRole('switch', { name: 'бавна вана' });

    await act(() =>
      router.navigate({
        to: '/recipes/$id',
        params: { id: chickenWithRice.id },
      }),
    );
    expect(await screen.findByText('🔌 бавна вана')).toBeInTheDocument();
  });

  it('„Добави уред“ отваря празна форма без „Махни уреда“; новият е последен и включен', async () => {
    const api = serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    await user.click(
      within(section).getByRole('button', { name: 'Добави уред' }),
    );
    const form = within(section).getByRole('form', { name: 'Нов уред' });
    const name = within(form).getByLabelText('Име');
    expect(name).toHaveFocus();
    expect(name).toHaveValue('');
    expect(
      within(form).queryByRole('button', { name: 'Махни уреда' }),
    ).not.toBeInTheDocument();

    await user.type(name, 'хлебопекарна');
    await user.type(
      within(form).getByLabelText('Описание (по избор)'),
      'Tefal; до 1 кг',
    );
    await user.click(within(form).getByRole('button', { name: 'Запази' }));

    const added = await within(section).findByRole('switch', {
      name: 'хлебопекарна',
    });
    expect(added).toBeChecked();
    expect(within(section).getAllByRole('switch').at(-1)).toBe(added);
    expect(api.requests).toEqual([
      {
        method: 'POST',
        path: '/api/appliances',
        body: {
          name: 'хлебопекарна',
          description: 'Tefal; до 1 кг',
          manual: null,
        },
      },
    ]);
    expect(form).not.toBeInTheDocument();
    expect(
      within(section).getByRole('button', { name: 'Добави уред' }),
    ).toHaveFocus();
  });

  it('добавяне със заето име: грешката е под полето и формата остава', async () => {
    serveAppliances();
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    await user.click(
      within(section).getByRole('button', { name: 'Добави уред' }),
    );
    const form = within(section).getByRole('form', { name: 'Нов уред' });
    const name = within(form).getByLabelText('Име');
    await user.type(name, 'sous vide{Enter}');

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription('Този уред вече е в списъка'),
    );
    expect(name).toHaveValue('sous vide');
  });

  it('уред без рецепти се маха веднага и „Върни“ го връща със същото име, описание, упътване и състояние', async () => {
    const api = serveAppliances(
      withChange({
        enabled: false,
        description: 'Anova; до 95 °C',
        manual: 'яйца: 63 °C\nпържола: 56 °C',
      }),
    );
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    await user.click(within(form).getByRole('button', { name: 'Махни уреда' }));

    expect(await screen.findByText('Махнах sous vide')).toBeInTheDocument();
    expect(
      within(section).queryByRole('switch', { name: 'sous vide' }),
    ).not.toBeInTheDocument();
    // Формата с фокуса я няма: той остава в списъка, а не в началото на страницата.
    expect(
      within(section).getByRole('button', { name: 'Добави уред' }),
    ).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Върни' }));

    const back = await within(section).findByRole('switch', {
      name: 'sous vide',
    });
    expect(back).not.toBeChecked();
    expect(api.requests).toEqual([
      { method: 'DELETE', path: `/api/appliances/${sousVide?.id}` },
      {
        method: 'POST',
        path: '/api/appliances',
        body: {
          name: 'sous vide',
          description: 'Anova; до 95 °C',
          manual: 'яйца: 63 °C\nпържола: 56 °C',
          enabled: false,
          recipeIds: [],
        },
      },
    ]);
  });

  it('уред с рецепти първо предупреждава; „Откажи“ го оставя, „Махни“ го маха, а „Върни“ връща и рецептите', async () => {
    const recipeIds = [
      'c0000000-0000-4000-8000-000000000001',
      'c0000000-0000-4000-8000-000000000002',
    ];
    const api = serveAppliances(withChange({ recipeCount: 2 }), recipeIds);
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    const remove = () =>
      within(form).getByRole('button', { name: 'Махни уреда' });
    await user.click(remove());

    const warning = within(form).getByRole('alertdialog', {
      name: 'Махане на sous vide',
    });
    expect(warning).toHaveAccessibleDescription(
      '2 рецепти остават без уред. Ако само не го ползваш сега, можеш да го изключиш, без да го махаш.',
    );
    expect(
      within(warning).getByRole('button', { name: 'Откажи' }),
    ).toHaveFocus();
    await user.click(within(warning).getByRole('button', { name: 'Откажи' }));
    expect(warning).not.toBeInTheDocument();
    expect(remove()).toHaveFocus();
    expect(api.requests).toEqual([]);

    await user.click(remove());
    await user.click(within(form).getByRole('button', { name: 'Махни' }));
    await user.click(await screen.findByRole('button', { name: 'Върни' }));

    await within(section).findByRole('switch', { name: 'sous vide' });
    expect(api.requests).toEqual([
      { method: 'DELETE', path: `/api/appliances/${sousVide?.id}` },
      {
        method: 'POST',
        path: '/api/appliances',
        body: expect.objectContaining({ name: 'sous vide', recipeIds }),
      },
    ]);
  });

  it('неуспешно „Върни“ може да се опита пак със същите данни', async () => {
    const recipeIds = ['c0000000-0000-4000-8000-000000000001'];
    const api = serveAppliances(
      withChange({ manual: 'яйца: 63 °C', enabled: false }),
      recipeIds,
    );
    server.use(
      http.post(
        '/api/appliances',
        () => apiError(500, 'internal_error', 'Сървърът не отговаря'),
        { once: true },
      ),
    );
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    await user.click(within(form).getByRole('button', { name: 'Махни уреда' }));
    await user.click(await screen.findByRole('button', { name: 'Върни' }));

    const toast = (await screen.findByText('Сървърът не отговаря'))
      .parentElement as HTMLElement;
    await user.click(within(toast).getByRole('button', { name: 'Върни' }));

    expect(
      await within(section).findByRole('switch', { name: 'sous vide' }),
    ).not.toBeChecked();
    expect(api.requests.at(-1)).toEqual({
      method: 'POST',
      path: '/api/appliances',
      body: {
        name: 'sous vide',
        description: null,
        manual: 'яйца: 63 °C',
        enabled: false,
        recipeIds,
      },
    });
  });

  it('една рецепта е в единствено число, а изключен уред не се подсеща за изключване', async () => {
    serveAppliances(withChange({ recipeCount: 1, enabled: false }));
    const user = userEvent.setup();
    renderApp('/settings');

    const section = await findSection();
    const form = await openForm(user, section);
    await user.click(within(form).getByRole('button', { name: 'Махни уреда' }));

    expect(within(form).getByRole('alertdialog')).toHaveAccessibleDescription(
      '1 рецепта остава без уред.',
    );
  });

  it('на kiosk няма карта „Уреди“', async () => {
    setUpDevice('kiosk');
    renderApp('/settings');

    await screen.findByRole('heading', { name: 'Настройки' });
    expect(
      screen.queryByRole('region', { name: 'Уреди' }),
    ).not.toBeInTheDocument();
  });
});
