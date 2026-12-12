import type {
  LinkedRecipe,
  Recipe,
  RecipeInput,
  RecipeKind,
} from '@family/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { dani, server } from '../../test/msw';
import {
  chickenWithRice,
  chimichurri,
  linkTo,
  omelette,
  riceSide,
  toSummary,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const registry = [chickenWithRice, omelette, riceSide, chimichurri];

/** Регистърът с търсене по вид и заглавие, рецептата с тези връзки и записът ѝ; връща записаните тела. */
function serveForm(linkedRecipes: LinkedRecipe[], recipes = registry) {
  let stored: Recipe = { ...chickenWithRice, linkedRecipes };
  const saved: RecipeInput[] = [];
  server.use(
    http.get('/api/recipes', ({ request }) => {
      const search = new URL(request.url).searchParams;
      const q = (search.get('q') ?? '').toLowerCase();
      const kinds = search.getAll('kind') as RecipeKind[];
      return HttpResponse.json({
        recipes: recipes
          .filter(
            (recipe) =>
              recipe.title.toLowerCase().includes(q) &&
              (kinds.length === 0 || kinds.includes(recipe.kind)),
          )
          .map(toSummary),
      });
    }),
    http.get(`/api/recipes/${chickenWithRice.id}`, () =>
      HttpResponse.json({ recipe: stored }),
    ),
    http.put(`/api/recipes/${chickenWithRice.id}`, async ({ request }) => {
      const body = (await request.json()) as RecipeInput;
      saved.push(body);
      stored = { ...stored, title: body.title };
      return HttpResponse.json({ recipe: stored });
    }),
  );
  return saved;
}

async function openForm() {
  setUpDevice('phone', dani.id);
  renderApp(`/recipes/${chickenWithRice.id}/edit`);
  return within(await screen.findByRole('group', { name: 'Върви с' }));
}

function linkedTitles() {
  return within(screen.getByRole('list', { name: 'Върви с' }))
    .queryAllByRole('listitem')
    .map((item) => item.textContent);
}

/** Имената в резултатите от търсенето в листа. */
function options() {
  return within(screen.getByRole('list', { name: 'Рецепти' }))
    .queryAllByRole('button')
    .map((button) => button.textContent);
}

describe('„Върви с“ във формата (GLOSSARY: Свързана рецепта)', () => {
  it('предлага гарнитурите и заготовките, а ястие — при търсене по име; избраната влиза в списъка и се записва', async () => {
    const user = userEvent.setup();
    const saved = serveForm([]);
    const section = await openForm();

    await user.click(section.getByRole('button', { name: 'Добави рецепта' }));
    const sheet = within(
      screen.getByRole('dialog', { name: 'Добави към „Върви с“' }),
    );
    await waitFor(() =>
      expect(options()).toEqual(['Бял оризГарнитура', 'ЧимичуриСос']),
    );
    await user.type(
      sheet.getByRole('searchbox', { name: 'Търси рецепта' }),
      'омл',
    );
    await waitFor(() => expect(options()).toEqual(['Омлет']));
    await user.click(sheet.getByRole('button', { name: 'Омлет' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(linkedTitles()).toEqual(['Омлет']);
    await user.click(screen.getByRole('button', { name: 'Запази' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.linkedRecipes).toEqual([{ id: omelette.id }]);
  });

  it('търсенето не предлага самата рецепта и вече избраните', async () => {
    const user = userEvent.setup();
    serveForm([linkTo(riceSide)]);
    const section = await openForm();

    await user.click(section.getByRole('button', { name: 'Добави рецепта' }));
    await waitFor(() => expect(options()).toEqual(['ЧимичуриСос']));
    // „ориз“ е и в „Пиле с ориз“ (самата рецепта), и в „Бял ориз“ (вече избрана).
    await user.type(
      screen.getByRole('searchbox', { name: 'Търси рецепта' }),
      'ориз',
    );

    expect(
      await screen.findByText('Няма друга рецепта с това име.'),
    ).toBeInTheDocument();
  });

  it('листът на свързаната я мести и маха; записът праща новия ред', async () => {
    const user = userEvent.setup();
    const saved = serveForm([
      linkTo(riceSide),
      linkTo(chimichurri),
      linkTo(omelette),
    ]);
    const section = await openForm();
    expect(linkedTitles()).toEqual([
      'Бял оризГарнитура',
      'ЧимичуриСос',
      'Омлет',
    ]);

    await user.click(section.getByRole('button', { name: /Чимичури/ }));
    const sheet = within(
      screen.getByRole('dialog', { name: 'Свързана рецепта' }),
    );
    await user.click(sheet.getByRole('button', { name: 'По-нагоре' }));
    expect(sheet.getByRole('button', { name: 'По-нагоре' })).toBeDisabled();
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    await user.click(section.getByRole('button', { name: /Бял ориз/ }));
    await user.click(
      screen.getByRole('button', { name: 'Премахни от „Върви с“' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(linkedTitles()).toEqual(['ЧимичуриСос', 'Омлет']);
    await user.click(screen.getByRole('button', { name: 'Запази' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.linkedRecipes).toEqual([
      { id: chimichurri.id },
      { id: omelette.id },
    ]);
  });

  it('махната и последната праща [], за да я махне и api-то', async () => {
    const user = userEvent.setup();
    const saved = serveForm([linkTo(riceSide)]);
    const section = await openForm();

    await user.click(section.getByRole('button', { name: /Бял ориз/ }));
    await user.click(
      screen.getByRole('button', { name: 'Премахни от „Върви с“' }),
    );
    await user.click(screen.getByRole('button', { name: 'Запази' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.linkedRecipes).toEqual([]);
  });

  it('архивирана свързана е обозначена и остава при запис', async () => {
    const user = userEvent.setup();
    const saved = serveForm([
      { ...linkTo(riceSide), archivedAt: '2026-12-01T10:00:00.000Z' },
    ]);
    await openForm();

    expect(linkedTitles()).toEqual(['Бял оризГарнитураАрхивирана']);
    await user.click(screen.getByRole('button', { name: 'Запази' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.linkedRecipes).toEqual([{ id: riceSide.id }]);
  });

  it('с пет избрани няма „Добави рецепта“', async () => {
    serveForm(
      [1, 2, 3, 4, 5].map((n) => ({
        ...linkTo(riceSide),
        id: `bbbbbbbb-0000-4000-8000-00000000010${n}`,
        title: `Гарнитура ${n}`,
      })),
    );
    const section = await openForm();

    expect(linkedTitles()).toHaveLength(5);
    expect(
      section.queryByRole('button', { name: 'Добави рецепта' }),
    ).not.toBeInTheDocument();
  });
});
