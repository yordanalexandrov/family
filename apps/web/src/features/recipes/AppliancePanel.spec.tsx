import type { ListedAppliance, Recipe } from '@family/shared';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { serveAppliances } from '../../test/appliances';
import { dani, server } from '../../test/msw';
import { chickenWithRice, serveRecipes } from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const MANUAL = 'Bake: 180–200 °C\nриба: ниво 3, 10–15 мин';

const airFryer: ListedAppliance = {
  id: 'a0000000-0000-4000-8000-000000000001',
  name: 'air fryer',
  description: 'Cosori, 5,5 л',
  manual: MANUAL,
  enabled: true,
  recipeCount: 1,
};

const fish: Recipe = {
  ...chickenWithRice,
  appliance: 'air fryer',
  steps: [{ text: 'Подправи.' }, { text: 'Печи на Bake 12 мин.' }],
};

let read: Promise<void>;

/** Рецептата и уредът ѝ на „сървъра“; kiosk е без действащ потребител. */
function setUp(
  mode: 'kiosk' | 'phone' | 'tv',
  appliance: Partial<ListedAppliance> = {},
) {
  setUpDevice(mode, mode === 'phone' ? dani.id : undefined);
  serveAppliances([{ ...airFryer, ...appliance }]);
  serveRecipes([fish]);
  read = new Promise((resolve) => {
    const onResponse = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === '/api/appliances') {
        server.events.removeListener('response:mocked', onResponse);
        resolve();
      }
    };
    server.events.on('response:mocked', onResponse);
  });
}

/** Отговорът на `GET /api/appliances` е дошъл и е изобразен: значката нямаше да остане само текст заради чакане. */
async function appliancesRead() {
  await act(async () => {
    await read;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

const RECIPE = `/recipes/${fish.id}`;
const COOKING = `${RECIPE}/cook`;
const BADGE = { name: 'air fryer' };

const closeButton = () =>
  within(screen.getByRole('dialog', BADGE)).getByRole('button', {
    name: 'Готово',
  });

describe('Панелът на уреда', () => {
  it('значката в рецептата отваря името, описанието и упътването с новите му редове', async () => {
    const user = userEvent.setup();
    setUp('phone');

    renderApp(RECIPE);
    await user.click(await screen.findByRole('button', BADGE));

    const panel = screen.getByRole('dialog', BADGE);
    expect(within(panel).getByText('Cosori, 5,5 л')).toBeInTheDocument();
    expect(
      within(panel).getByRole('heading', { name: 'Упътване' }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText(MANUAL, { normalizer: (text) => text }),
    ).toBeInTheDocument();
  });

  it('уред само с упътване и уред само с описание се отварят, без празна част', async () => {
    const user = userEvent.setup();
    setUp('phone', { description: null });
    const { unmount } = renderApp(RECIPE);
    await user.click(await screen.findByRole('button', BADGE));
    expect(
      within(screen.getByRole('dialog', BADGE)).getByText(/риба: ниво 3/),
    ).toBeInTheDocument();
    unmount();

    setUp('phone', { manual: null });
    renderApp(RECIPE);
    await user.click(await screen.findByRole('button', BADGE));
    const panel = screen.getByRole('dialog', BADGE);
    expect(within(panel).getByText('Cosori, 5,5 л')).toBeInTheDocument();
    expect(within(panel).queryByText('Упътване')).not.toBeInTheDocument();
  });

  it.each([
    ['рецептата', RECIPE],
    ['Готвене', COOKING],
  ])(
    'уред без описание и без упътване има значка в %s, но тя не се докосва',
    async (_screen, path) => {
      setUp('phone', { description: null, manual: null });

      renderApp(path);

      expect(await screen.findByText('🔌 air fryer')).toBeInTheDocument();
      await appliancesRead();
      expect(screen.queryByRole('button', BADGE)).not.toBeInTheDocument();
    },
  );

  it.each([
    ['рецептата', RECIPE],
    ['Готвене', COOKING],
  ])(
    'на kiosk без избран потребител се отваря от %s, и за изключен уред',
    async (_screen, path) => {
      const user = userEvent.setup();
      setUp('kiosk', { enabled: false });

      renderApp(path);
      await user.click(await screen.findByRole('button', BADGE));

      expect(
        within(screen.getByRole('dialog', BADGE)).getByText(/риба: ниво 3/),
      ).toBeInTheDocument();
    },
  );

  it.each([
    ['бутона', (user: UserEvent) => user.click(closeButton())],
    ['Escape', (user: UserEvent) => user.keyboard('{Escape}')],
    ['„назад“', async () => act(() => window.history.back())],
  ])(
    'затварянето с %s връща Готвене, както беше: стъпка, порции, таймер',
    async (_way, close) => {
      const user = userEvent.setup();
      setUp('kiosk');
      renderApp(COOKING);
      await user.click(
        await screen.findByRole('button', { name: 'Една порция повече' }),
      );
      await user.click(screen.getByRole('button', { name: 'Напред' }));
      await user.click(screen.getByRole('button', { name: 'Таймер 12 мин' }));
      const timers = () =>
        within(screen.getByRole('region', { name: 'Таймери' })).getAllByRole(
          'button',
        );
      expect(timers()).toHaveLength(1);

      await user.click(screen.getByRole('button', BADGE));
      expect(screen.getByRole('dialog', BADGE)).toBeInTheDocument();
      await close(user);

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(screen.getByText('Стъпка 2 от 2')).toBeInTheDocument();
      expect(screen.getByText('за 5 порции')).toBeInTheDocument();
      expect(timers()).toHaveLength(1);
    },
  );

  it('плъзгане настрани в панела не сменя стъпката под него', async () => {
    const user = userEvent.setup();
    setUp('kiosk');
    renderApp(COOKING);
    await user.click(await screen.findByRole('button', BADGE));

    const text = screen.getByText(/риба: ниво 3/);
    fireEvent.touchStart(text, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchEnd(text, {
      changedTouches: [{ clientX: 100, clientY: 100 }],
    });

    expect(screen.getByText('Стъпка 1 от 2')).toBeInTheDocument();
  });

  it('на TV значката е само текст: няма с какво да се докосне', async () => {
    setUp('tv');

    renderApp(RECIPE);

    expect(await screen.findByText('🔌 air fryer')).toBeInTheDocument();
    await appliancesRead();
    expect(screen.queryByRole('button', BADGE)).not.toBeInTheDocument();
  });
});
