import type {
  ApproveSuggestionInput,
  ImportedSuggestion,
  ImportPart,
  Ingredient,
  Recipe,
  RecipeImportDetail,
  RecipeRevisionRequest,
} from '@family/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  chimichurriPart,
  doneImport,
  importedSuggestion,
  importId,
} from '../../test/imports';
import { dani, server } from '../../test/msw';
import {
  chicken,
  chimichurri,
  omelette,
  riceSide,
  salt,
  toSummary,
} from '../../test/recipes';
import { renderApp, setUpDevice } from '../../test/render';

const { payload } = importedSuggestion;

/** Редовете на основната без новия продукт: тя е готова за одобрение. */
const linkedLines = payload.ingredients.filter(
  (line) => line.ingredientId !== null,
);

/** Част без нови продукти: готова за одобрение, както е дошла. */
const ricePart: ImportPart = {
  ...chimichurriPart,
  id: 'dddddddd-0000-4000-8000-000000000022',
  title: 'Ориз с масло',
  kind: 'side',
  yieldText: null,
  tips: null,
  preparation: [],
  ingredients: chimichurriPart.ingredients.filter(
    (line) => line.ingredientId !== null,
  ),
  steps: [{ text: 'Сварете ориза.' }],
};

/** Ред на основната със същия нов продукт като в частта „Чимичури“. */
function vinegarLine(name: string): (typeof linkedLines)[number] {
  return {
    ingredientId: null,
    newProduct: { name, unit: 'ml', aisle: 'spices' },
    quantity: 1,
    unit: 'tbsp',
    note: null,
    component: null,
  };
}

const importedId = 'bbbbbbbb-0000-4000-8000-000000000020';

/** Преглед на внасяне с отделени части; `recipes` са рецептите в регистъра. */
async function review({
  parts,
  partDuplicates,
  ingredients = linkedLines,
  recipes = [],
}: {
  parts: ImportPart[];
  partDuplicates?: ImportedSuggestion['partDuplicates'];
  ingredients?: ImportedSuggestion['payload']['ingredients'];
  recipes?: Recipe[];
}) {
  const approved: ApproveSuggestionInput[] = [];
  const created: Ingredient[] = [];
  const registry = () => [chicken, salt, ...created];
  const api = {
    /** Рецептите със заглавие на част, както ги дава следващото четене на внасянето. */
    partDuplicates,
    /** Следващите четения на внасянето чакат това. */
    hold: Promise.resolve(),
  };
  server.use(
    http.get('/api/recipe-imports', () =>
      HttpResponse.json({ requests: [doneImport] }),
    ),
    http.get('/api/recipes', ({ request }) => {
      const search = new URL(request.url).searchParams;
      const q = (search.get('q') ?? '').toLocaleLowerCase('bg');
      return HttpResponse.json({
        recipes: recipes
          .filter(({ title }) => title.toLocaleLowerCase('bg').includes(q))
          .map(toSummary),
      });
    }),
    http.get(`/api/recipe-imports/${importId}`, async () => {
      await api.hold;
      return HttpResponse.json({
        request: doneImport,
        suggestion: {
          ...importedSuggestion,
          payload: { ...payload, ingredients, parts },
          ...(api.partDuplicates ? { partDuplicates: api.partDuplicates } : {}),
        },
        ingredients: [chicken, salt],
      } satisfies RecipeImportDetail);
    }),
    http.get('/api/ingredients', ({ request }) => {
      const q = new URL(request.url).searchParams.get('q') ?? '';
      return HttpResponse.json({
        ingredients: registry().filter(({ name }) => name.includes(q)),
      });
    }),
    http.post('/api/ingredients', async ({ request }) => {
      const input = (await request.json()) as Omit<Ingredient, 'id'>;
      const ingredient = {
        ...input,
        id: `aaaaaaaa-0000-4000-8000-0000000000${20 + created.length}`,
      };
      created.push(ingredient);
      return HttpResponse.json({ ingredient }, { status: 201 });
    }),
    http.post(
      `/api/recipe-suggestions/${importedSuggestion.id}/approve`,
      async ({ request }) => {
        approved.push((await request.json()) as ApproveSuggestionInput);
        return HttpResponse.json(
          {
            recipe: { ...omelette, id: importedId },
            suggestion: {
              ...importedSuggestion,
              status: 'approved',
              recipeId: importedId,
            },
          },
          { status: 201 },
        );
      },
    ),
    http.get(`/api/recipes/${importedId}`, () =>
      HttpResponse.json({ recipe: { ...omelette, id: importedId } }),
    ),
  );
  setUpDevice('phone', dani.id);
  renderApp(`/recipes/import/${importId}`);
  await screen.findByRole('button', { name: 'Одобри' });
  return { approved, created, api, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

const part = (name: string) => within(screen.getByRole('article', { name }));

const approve = (user: User) =>
  user.click(screen.getByRole('button', { name: 'Одобри' }));

/** Излиза от прегледа към „Внеси рецепта“ и го отваря пак от „Последни“: първо е от кеша, после се чете наново. */
async function reopen(user: User, whileAway: () => void) {
  await user.click(screen.getByRole('link', { name: '← Внеси рецепта' }));
  const link = await screen.findByRole('link', {
    name: new RegExp(payload.title),
  });
  whileAway();
  await user.click(link);
  await screen.findByRole('button', { name: 'Одобри' });
}

/** Отваря частта за редакция; връща листа ѝ. */
async function edit(user: User, name: string) {
  await user.click(
    part(name).getByRole('button', { name: `Редактирай „${name}“` }),
  );
  return within(screen.getByRole('dialog', { name: 'Отделена рецепта' }));
}

/** Създава новия продукт на реда „Свържи …“ в `scope` и затваря листа на реда. */
async function createProduct(
  user: User,
  scope: ReturnType<typeof within>,
  name: string,
) {
  await user.click(scope.getByRole('button', { name: `Свържи „${name}“` }));
  const line = within(screen.getByRole('dialog', { name: 'Продукт' }));
  await user.click(await line.findByRole('button', { name: 'Нов продукт' }));
  await user.click(line.getByRole('button', { name: 'Създай' }));
  await waitFor(() =>
    expect(
      line.queryByRole('button', { name: 'Създай' }),
    ).not.toBeInTheDocument(),
  );
  await user.click(line.getByRole('button', { name: 'Готово' }));
}

/** Поправката с AI на основната: отговорът ѝ (2 порции, пиле с нов винен оцет, една стъпка) е готов веднага. */
function answerRevision() {
  const revisionId = 'eeeeeeee-0000-4000-8000-000000000002';
  const request: RecipeRevisionRequest = {
    id: revisionId,
    suggestionId: importedSuggestion.id,
    instruction: 'за 2 порции, с малко оцет',
    applied: [],
    status: 'pending',
    requestedBy: dani.id,
    createdAt: '2026-11-01T10:00:00.000Z',
    stale: false,
  };
  server.use(
    http.post(
      `/api/recipe-suggestions/${importedSuggestion.id}/revisions`,
      () => HttpResponse.json({ request }, { status: 202 }),
    ),
    http.get(`/api/recipes/revisions/${revisionId}`, () =>
      HttpResponse.json({
        request: {
          ...request,
          status: 'done',
          finishedAt: '2026-11-01T10:00:40.000Z',
          revision: {
            changes: 'За 2 порции, с оцет.',
            servings: 2,
            prepMinutes: 40,
            ingredients: [
              {
                ingredient: chicken,
                quantity: 300,
                unit: 'g',
                component: null,
              },
              {
                newProduct: {
                  name: 'винен оцет',
                  unit: 'ml',
                  aisle: 'spices',
                },
                quantity: 1,
                unit: 'tbsp',
                component: null,
              },
            ],
            steps: [{ text: 'Изпечи пилето с оцета.' }],
            preparation: [],
            components: [],
            droppedPhotos: 0,
          },
        },
      }),
    ),
  );
  return { revisionId, instruction: request.instruction };
}

/** Отваря „Поправи с AI“ и праща указанието; връща листа. */
async function askRevision(user: User, instruction: string) {
  await user.click(screen.getByRole('button', { name: '✏️ Поправи с AI' }));
  const sheet = within(
    await screen.findByRole('dialog', { name: 'Поправи с AI' }),
  );
  await user.type(sheet.getByLabelText('Какво да се промени?'), instruction);
  await user.click(sheet.getByRole('button', { name: 'Изпрати' }));
  return sheet;
}

describe('Отделените части при преглед на внасяне', () => {
  it('„Нова рецепта“ е по подразбиране; редакцията се пази при затваряне и „Одобри“ я праща', async () => {
    const { approved, user } = await review({ parts: [ricePart] });
    const card = part('Ориз с масло');
    expect(card.getByText('Гарнитура')).toBeInTheDocument();
    expect(card.getByRole('radio', { name: 'Нова рецепта' })).toBeChecked();

    const sheet = await edit(user, 'Ориз с масло');
    const title = sheet.getByRole('textbox', { name: 'Заглавие' });
    await user.clear(title);
    await user.type(title, 'Ориз със зехтин');
    await user.type(sheet.getByRole('textbox', { name: 'Добив' }), 'една купа');
    // Източникът е на основната.
    expect(
      sheet.queryByRole('textbox', { name: 'Източник (линк)' }),
    ).not.toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Готово' }));

    expect(part('Ориз със зехтин').getByText(/една купа/)).toBeInTheDocument();
    const again = await edit(user, 'Ориз със зехтин');
    expect(again.getByRole('textbox', { name: 'Добив' })).toHaveValue(
      'една купа',
    );
    await user.click(again.getByRole('button', { name: 'Готово' }));
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.title).toBe('Пилешко филе със сумак');
    expect(approved[0]?.parts).toEqual([
      {
        partId: ricePart.id,
        choice: 'new',
        recipe: {
          title: 'Ориз със зехтин',
          kind: 'side',
          servings: 6,
          yieldText: 'една купа',
          tips: null,
          prepMinutes: 15,
          tags: [],
          preparation: [],
          components: [],
          linkedRecipes: [],
          ingredients: [
            {
              ingredientId: salt.id,
              quantity: null,
              unit: 'pinch',
              component: null,
            },
          ],
          steps: [{ text: 'Сварете ориза.' }],
        },
      },
    ]);
  });

  it('при рецепта със същото име „Ползвай моята“ е избрана с нея', async () => {
    const { approved, user } = await review({
      parts: [chimichurriPart],
      partDuplicates: {
        [chimichurriPart.id]: { id: chimichurri.id, title: chimichurri.title },
      },
      recipes: [chimichurri],
    });
    const card = part('Чимичури');
    expect(card.getByRole('radio', { name: 'Ползвай моята…' })).toBeChecked();
    expect(card.getByText('Ползва се „Чимичури“')).toBeInTheDocument();
    expect(
      card.queryByRole('button', { name: /Редактирай/ }),
    ).not.toBeInTheDocument();

    // Новият продукт на частта не спира одобрението: рецептата е вече записана.
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toEqual([
      {
        partId: chimichurriPart.id,
        choice: 'existing',
        recipeId: chimichurri.id,
      },
    ]);
  });

  it('рецепта със същото име, записана след първото отваряне, се избира и при преглед от кеша', async () => {
    const { approved, api, user } = await review({
      parts: [ricePart],
      recipes: [riceSide],
    });
    const radio = (name: string) =>
      part('Ориз с масло').getByRole('radio', { name });
    expect(radio('Нова рецепта')).toBeChecked();

    await reopen(user, () => {
      api.partDuplicates = {
        [ricePart.id]: { id: riceSide.id, title: ricePart.title },
      };
    });

    await waitFor(() => expect(radio('Ползвай моята…')).toBeChecked());
    await approve(user);
    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toEqual([
      { partId: ricePart.id, choice: 'existing', recipeId: riceSide.id },
    ]);
  });

  it('вече редактирана нова част остава нова, но рецептата, записана междувременно, предупреждава и спира', async () => {
    const { approved, api, user } = await review({
      parts: [ricePart],
      recipes: [riceSide],
    });
    let answer = () => {};
    await reopen(user, () => {
      api.partDuplicates = {
        [ricePart.id]: { id: riceSide.id, title: ricePart.title },
      };
      api.hold = new Promise((resolve) => {
        answer = resolve;
      });
    });
    const sheet = await edit(user, 'Ориз с масло');
    await user.type(sheet.getByRole('textbox', { name: 'Добив' }), 'една купа');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    answer();

    const card = part('Ориз с масло');
    expect(
      await card.findByText('Има рецепта със същото заглавие'),
    ).toBeInTheDocument();
    expect(card.getByRole('radio', { name: 'Нова рецепта' })).toBeChecked();
    expect(card.getByText(/една купа/)).toBeInTheDocument();
    await approve(user);
    expect(screen.getByRole('alert')).toHaveTextContent(
      '„Ориз с масло“: има рецепта със същото заглавие',
    );
    expect(approved).toEqual([]);
  });

  it('„Ползвай моята…“ търси в регистъра; изборът и редакцията се пазят при смяна напред-назад', async () => {
    const { approved, user } = await review({
      parts: [ricePart],
      recipes: [riceSide, chimichurri],
    });
    const radio = (name: string) =>
      part('Ориз с масло').getByRole('radio', { name });
    const sheet = await edit(user, 'Ориз с масло');
    await user.type(sheet.getByRole('textbox', { name: 'Добив' }), 'една купа');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));

    // Затворено без избор: остава „Нова рецепта“.
    await user.click(radio('Ползвай моята…'));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Затвори',
      }),
    );
    expect(radio('Нова рецепта')).toBeChecked();

    await user.click(radio('Ползвай моята…'));
    const picker = within(
      screen.getByRole('dialog', { name: 'Вместо „Ориз с масло“' }),
    );
    await user.type(
      picker.getByRole('searchbox', { name: 'Търси рецепта' }),
      'бял',
    );
    await waitFor(() =>
      expect(picker.getAllByRole('listitem')).toHaveLength(1),
    );
    await user.click(picker.getByRole('button', { name: /Бял ориз/ }));
    expect(radio('Ползвай моята…')).toBeChecked();
    expect(
      part('Ориз с масло').getByText('Ползва се „Бял ориз“'),
    ).toBeInTheDocument();

    await user.click(radio('Нова рецепта'));
    expect(
      part('Ориз с масло').getByText('Добив: една купа'),
    ).toBeInTheDocument();
    // Избраната вече рецепта се връща без ново търсене.
    await user.click(radio('Ползвай моята…'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(
      part('Ориз с масло').getByRole('button', { name: 'Смени' }),
    );
    await user.click(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: /Чимичури/,
      }),
    );
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toEqual([
      { partId: ricePart.id, choice: 'existing', recipeId: chimichurri.id },
    ]);
  });

  it('нов продукт, създаден в част, се свързва и в основната, и в другата част', async () => {
    const { approved, created, user } = await review({
      ingredients: [...linkedLines, vinegarLine('Винен оцет')],
      parts: [
        chimichurriPart,
        { ...chimichurriPart, id: ricePart.id, title: 'Марината' },
      ],
    });
    expect(
      screen.getByRole('button', { name: 'Свържи „Винен оцет“' }),
    ).toBeInTheDocument();
    expect(
      part('Марината').getByText('1 продукт за свързване'),
    ).toBeInTheDocument();

    const sheet = await edit(user, 'Чимичури');
    await createProduct(user, sheet, 'винен оцет');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));

    expect(
      screen.queryByRole('button', { name: /^Свържи/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/за свързване/)).not.toBeInTheDocument();
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(created).toHaveLength(1);
    const vinegar = created[0]?.id;
    expect(approved[0]?.ingredients.at(-1)?.ingredientId).toBe(vinegar);
    expect(
      approved[0]?.parts?.map(
        (decision) =>
          decision.choice === 'new' &&
          decision.recipe.ingredients.at(-1)?.ingredientId,
      ),
    ).toEqual([vinegar, vinegar]);
  });

  it('нов продукт, свързан в основната с друг от регистъра, не се иска пак в частта', async () => {
    const { approved, user } = await review({
      ingredients: [...linkedLines, vinegarLine('винен оцет')],
      parts: [chimichurriPart],
    });

    await user.click(
      screen.getByRole('button', { name: 'Свържи „винен оцет“' }),
    );
    const line = within(screen.getByRole('dialog', { name: 'Продукт' }));
    const product = line.getByRole('textbox', { name: 'Продукт' });
    await user.clear(product);
    await user.type(product, 'сол');
    await user.click(await line.findByRole('button', { name: 'сол' }));
    await user.click(line.getByRole('button', { name: 'Готово' }));
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toMatchObject([
      {
        choice: 'new',
        recipe: {
          ingredients: [{ ingredientId: salt.id }, { ingredientId: salt.id }],
        },
      },
    ]);
  });

  it('„Поправи с AI“ сменя само основната: изборът и редакцията на частите остават, свързаният продукт не се иска пак', async () => {
    const { approved, user } = await review({
      ingredients: linkedLines,
      parts: [chimichurriPart, ricePart],
      partDuplicates: {
        [ricePart.id]: { id: riceSide.id, title: riceSide.title },
      },
    });
    const { revisionId, instruction } = answerRevision();
    const sheet = await edit(user, 'Чимичури');
    await createProduct(user, sheet, 'винен оцет');
    const title = sheet.getByRole('textbox', { name: 'Заглавие' });
    await user.type(title, ' с оцет');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));

    const revise = await askRevision(user, instruction);
    await user.click(await revise.findByRole('button', { name: 'Приеми' }));
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]).toMatchObject({
      servings: 2,
      revisionId,
      steps: [{ text: 'Изпечи пилето с оцета.' }],
      ingredients: [
        { ingredientId: chicken.id },
        { ingredientId: 'aaaaaaaa-0000-4000-8000-000000000020' },
      ],
      parts: [
        {
          choice: 'new',
          recipe: {
            title: 'Чимичури с оцет',
            servings: 6,
            steps: chimichurriPart.steps,
          },
        },
        { choice: 'existing', recipeId: riceSide.id },
      ],
    });
  });

  it('нова част с името на записана рецепта предупреждава и спира одобрението; следва редактираното заглавие', async () => {
    const { approved, user } = await review({
      parts: [ricePart],
      partDuplicates: {
        [ricePart.id]: { id: riceSide.id, title: ricePart.title },
      },
      recipes: [chimichurri],
    });
    const warning = 'Има рецепта със същото заглавие';
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await user.click(
      part('Ориз с масло').getByRole('radio', { name: 'Нова рецепта' }),
    );
    expect(part('Ориз с масло').getByText(warning)).toBeInTheDocument();
    await approve(user);
    expect(screen.getByRole('alert')).toHaveTextContent(
      '„Ориз с масло“: има рецепта със същото заглавие',
    );

    const rename = async (from: string, to: string) => {
      const sheet = await edit(user, from);
      const title = sheet.getByRole('textbox', { name: 'Заглавие' });
      await user.clear(title);
      await user.type(title, to);
      await user.click(sheet.getByRole('button', { name: 'Готово' }));
    };
    await rename('Ориз с масло', 'Ориз с нещо');
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await rename('Ориз с нещо', 'чимичури');
    expect(part('чимичури').getByText(warning)).toBeInTheDocument();
    expect(approved).toEqual([]);
    await user.click(
      part('чимичури').getByRole('button', { name: 'Създай въпреки това' }),
    );
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toMatchObject([
      { choice: 'new', recipe: { title: 'чимичури' } },
    ]);
  });

  it('от предупреждението „Ползвай нея“ избира записаната рецепта', async () => {
    const { approved, user } = await review({
      parts: [chimichurriPart],
      recipes: [chimichurri],
      partDuplicates: {
        [chimichurriPart.id]: { id: chimichurri.id, title: chimichurri.title },
      },
    });
    await user.click(
      part('Чимичури').getByRole('radio', { name: 'Нова рецепта' }),
    );
    await user.click(
      part('Чимичури').getByRole('button', { name: 'Ползвай нея' }),
    );
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.parts).toMatchObject([
      { choice: 'existing', recipeId: chimichurri.id },
    ]);
  });

  it('непълна част спира одобрението: прегледът казва коя е и какво липсва', async () => {
    const { approved, user } = await review({
      parts: [ricePart, chimichurriPart],
    });
    const sheet = await edit(user, 'Ориз с масло');
    await user.clear(sheet.getByRole('textbox', { name: 'Порции' }));
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await approve(user);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      '„Ориз с масло“: Порциите са цяло число, поне 1',
    );
    // Лентата назовава първата и брои другите: на нисък екран не бива да закрие картата.
    expect(alert).toHaveTextContent('и още 1');
    expect(
      part('Чимичури').getByText('1 продукт за свързване'),
    ).toBeInTheDocument();
    expect(
      part('Ориз с масло').getByText('Порциите са цяло число, поне 1'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Редактирай „Ориз с масло“' }),
    ).toHaveFocus();
    expect(approved).toEqual([]);

    // Листът се отваря с отбелязаното поле.
    const again = await edit(user, 'Ориз с масло');
    const servings = again.getByRole('textbox', { name: 'Порции' });
    expect(servings).toBeInvalid();
    await user.type(servings, '4');
    await user.click(again.getByRole('button', { name: 'Готово' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /^„Чимичури“: 1 продукт за свързване$/,
    );

    const sauce = await edit(user, 'Чимичури');
    await createProduct(user, sauce, 'винен оцет');
    await user.click(sauce.getByRole('button', { name: 'Готово' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await approve(user);
    await waitFor(() => expect(approved).toHaveLength(1));
  });

  it('над 5 свързани рецепти прегледът иска да се махне някоя от „Върви с“, преди да прати', async () => {
    const fourth = { ...riceSide, id: ricePart.id, title: 'Салата' };
    const { approved, user } = await review({
      parts: [1, 2, 3, 4].map((n) => ({
        ...ricePart,
        id: `dddddddd-0000-4000-8000-00000000003${n}`,
        title: `Част ${n}`,
      })),
      recipes: [riceSide, fourth],
    });
    const limit = /най-много с 5 други, а с отделените стават 6/;
    const main = () => screen.getByRole('list', { name: 'Върви с' });
    for (const name of ['Бял ориз', 'Салата']) {
      await user.click(screen.getByRole('button', { name: 'Добави рецепта' }));
      await user.click(
        await within(screen.getByRole('dialog')).findByRole('button', {
          name: new RegExp(name),
        }),
      );
    }
    expect(within(main()).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(limit)).toBeInTheDocument();
    await approve(user);
    expect(screen.getByRole('alert')).toHaveTextContent(limit);
    expect(approved).toEqual([]);

    // Част, която ползва рецепта от „Върви с“, се брои веднъж.
    await user.click(
      part('Част 1').getByRole('radio', { name: 'Ползвай моята…' }),
    );
    await user.click(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: /Бял ориз/,
      }),
    );
    expect(screen.queryByText(limit)).not.toBeInTheDocument();
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]?.linkedRecipes).toHaveLength(2);
    expect(approved[0]?.parts).toHaveLength(4);
  });

  const keep = 'Остави в рецептата';
  const stepsOf = () =>
    within(screen.getByRole('list', { name: 'Стъпки' }))
      .getAllByRole('button')
      .map((step) => step.textContent);
  const productsOf = (list: string) =>
    within(screen.getByRole('list', { name: list }))
      .getAllByRole('listitem')
      .map((line) => line.textContent);

  it('„Остави в рецептата“ влива редактираната част във формата и „Одобри“ не я създава', async () => {
    const { approved, user } = await review({ parts: [chimichurriPart] });
    const sheet = await edit(user, 'Чимичури');
    await createProduct(user, sheet, 'винен оцет');
    const title = sheet.getByRole('textbox', { name: 'Заглавие' });
    await user.clear(title);
    await user.type(title, 'Зелен сос');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));

    await user.click(part('Зелен сос').getByRole('radio', { name: keep }));

    expect(stepsOf()).toEqual([
      'Накълцайте магданоза.',
      'Разбъркайте всичко.',
      'Овкусете пилето.',
      'Изпечете го 30 минути.',
    ]);
    expect(productsOf('Зелен сос')).toEqual([
      expect.stringContaining('сол'),
      expect.stringContaining('винен оцет'),
    ]);
    const card = part('Зелен сос');
    expect(card.getByText(/са в рецептата горе/)).toBeInTheDocument();
    expect(
      card.getByText(/Не влизат: времето, добивът, съветите/),
    ).toBeInTheDocument();
    expect(
      card.queryByRole('button', { name: /Редактирай/ }),
    ).not.toBeInTheDocument();
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]).toMatchObject({
      title: 'Пилешко филе със сумак',
      components: [{ name: 'Зелен сос', servings: 6 }],
      ingredients: [
        { ingredientId: chicken.id, component: null },
        { ingredientId: salt.id, component: null },
        { ingredientId: salt.id, component: 0 },
        { component: 0, quantity: 3, unit: 'tbsp' },
      ],
      steps: [...chimichurriPart.steps, ...payload.steps],
      preparation: chimichurriPart.preparation,
      parts: [{ partId: chimichurriPart.id, choice: 'merged' }],
    });
  });

  it('изборът се връща: рецептата остава с другите промени, а частта е със своите стойности', async () => {
    const { approved, user } = await review({ parts: [ricePart] });
    const radio = (name: string) =>
      part('Ориз с масло').getByRole('radio', { name });
    const before = productsOf('Продукти');
    await user.click(radio(keep));
    expect(stepsOf()[0]).toBe('Сварете ориза.');

    await user.click(screen.getByRole('button', { name: 'Сварете ориза.' }));
    const step = within(screen.getByRole('dialog', { name: 'Стъпка' }));
    await user.type(step.getByRole('textbox'), ' С масло.');
    await user.click(step.getByRole('button', { name: 'Готово' }));
    const title = screen.getByRole('textbox', { name: 'Заглавие' });
    await user.type(title, ' и ориз');
    expect(stepsOf()[0]).toBe('Сварете ориза. С масло.');

    // Затворено търсене не променя избора.
    await user.click(radio('Ползвай моята…'));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Затвори',
      }),
    );
    expect(radio(keep)).toBeChecked();
    expect(stepsOf()).toHaveLength(3);

    await user.click(radio('Нова рецепта'));
    expect(stepsOf()).toEqual(['Овкусете пилето.', 'Изпечете го 30 минути.']);
    expect(productsOf('Продукти')).toEqual(before);
    expect(title).toHaveValue('Пилешко филе със сумак и ориз');
    await approve(user);

    await waitFor(() => expect(approved).toHaveLength(1));
    expect(approved[0]).toMatchObject({
      components: [],
      parts: [
        {
          partId: ricePart.id,
          choice: 'new',
          recipe: { servings: 6, steps: ricePart.steps },
        },
      ],
    });
  });

  it('част, която не се събира, остава отделна; прегледът казва защо, докато не се оправи', async () => {
    const { user } = await review({
      parts: [
        { ...ricePart, title: 'Ориз с масло, магданоз и много кълцан чесън' },
      ],
    });
    const card = () => within(screen.getByRole('article'));
    await user.click(card().getByRole('radio', { name: keep }));

    expect(card().getByRole('alert')).toHaveTextContent(/до 40 знака/);
    expect(card().getByRole('radio', { name: 'Нова рецепта' })).toBeChecked();
    expect(stepsOf()).toHaveLength(2);

    const sheet = await edit(
      user,
      'Ориз с масло, магданоз и много кълцан чесън',
    );
    const title = sheet.getByRole('textbox', { name: 'Заглавие' });
    await user.clear(title);
    await user.type(title, 'Ориз');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    expect(card().queryByRole('alert')).not.toBeInTheDocument();
    await user.click(card().getByRole('radio', { name: keep }));
    expect(productsOf('Ориз')).toHaveLength(1);
  });

  it('след приета поправка слятата част остава без връщане, а другата се слива и връща', async () => {
    const { user } = await review({
      parts: [{ ...ricePart, title: 'Ориз' }, ricePart].map((item, n) => ({
        ...item,
        id: `dddddddd-0000-4000-8000-00000000004${n}`,
      })),
    });
    const { instruction } = answerRevision();
    await user.click(part('Ориз').getByRole('radio', { name: keep }));
    const revise = await askRevision(user, instruction);
    await user.click(await revise.findByRole('button', { name: 'Приеми' }));

    expect(stepsOf()).toEqual(['Изпечи пилето с оцета.']);
    expect(part('Ориз').queryByRole('radio')).not.toBeInTheDocument();
    expect(part('Ориз').getByText(/не може да се отдели/)).toBeInTheDocument();

    const other = part('Ориз с масло');
    await user.click(other.getByRole('radio', { name: keep }));
    expect(stepsOf()).toEqual(['Сварете ориза.', 'Изпечи пилето с оцета.']);
    await user.click(other.getByRole('radio', { name: 'Нова рецепта' }));
    expect(stepsOf()).toEqual(['Изпечи пилето с оцета.']);
  });

  it('част, слята докато поправката чака, пак е отделна след „Приеми“: поправката е без нея', async () => {
    const { user } = await review({ parts: [ricePart] });
    const { instruction } = answerRevision();
    const revise = await askRevision(user, instruction);
    await revise.findByRole('button', { name: 'Приеми' });
    await user.keyboard('{Escape}');
    await user.click(part('Ориз с масло').getByRole('radio', { name: keep }));
    expect(stepsOf()).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: '✏️ Поправи с AI' }));
    await user.click(
      await within(
        screen.getByRole('dialog', { name: 'Поправи с AI' }),
      ).findByRole('button', { name: 'Приеми' }),
    );

    expect(stepsOf()).toEqual(['Изпечи пилето с оцета.']);
    expect(
      part('Ориз с масло').getByRole('radio', { name: 'Нова рецепта' }),
    ).toBeChecked();
  });

  it('част, слята докато поправката чака, се връща към избора отпреди сливането, и с ръчно избраната рецепта', async () => {
    const saucePart = {
      ...ricePart,
      id: chimichurriPart.id,
      title: 'Чимичури',
    };
    const { approved, user } = await review({
      parts: [ricePart, saucePart],
      partDuplicates: {
        [saucePart.id]: { id: chimichurri.id, title: chimichurri.title },
      },
      recipes: [riceSide, chimichurri],
    });
    const radio = (name: string, choice: string) =>
      part(name).getByRole('radio', { name: choice });
    // И двете са различни от избора по подразбиране.
    await user.click(radio('Ориз с масло', 'Ползвай моята…'));
    await user.click(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: /Бял ориз/,
      }),
    );
    await user.click(radio('Чимичури', 'Нова рецепта'));
    const { instruction } = answerRevision();
    const revise = await askRevision(user, instruction);
    await revise.findByRole('button', { name: 'Приеми' });
    await user.keyboard('{Escape}');
    await user.click(radio('Ориз с масло', keep));
    await user.click(radio('Чимичури', keep));

    await user.click(screen.getByRole('button', { name: '✏️ Поправи с AI' }));
    await user.click(
      await within(
        screen.getByRole('dialog', { name: 'Поправи с AI' }),
      ).findByRole('button', { name: 'Приеми' }),
    );

    expect(radio('Ориз с масло', 'Ползвай моята…')).toBeChecked();
    expect(
      part('Ориз с масло').getByText('Ползва се „Бял ориз“'),
    ).toBeInTheDocument();
    expect(radio('Чимичури', 'Нова рецепта')).toBeChecked();
    expect(approved).toEqual([]);
  });

  it('„Не влизат“ назовава и таговете, и хранителната стойност, добавени в частта', async () => {
    const { user } = await review({ parts: [ricePart] });
    await user.click(part('Ориз с масло').getByRole('radio', { name: keep }));
    expect(part('Ориз с масло').getByText(/^Не влизат/)).toHaveTextContent(
      'Не влизат: времето.',
    );

    await user.click(
      part('Ориз с масло').getByRole('radio', { name: 'Нова рецепта' }),
    );
    const sheet = await edit(user, 'Ориз с масло');
    await user.click(sheet.getByRole('button', { name: 'бързо' }));
    await user.type(
      sheet.getByRole('textbox', { name: 'Енергия (kcal)', hidden: true }),
      '120',
    );
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    await user.click(part('Ориз с масло').getByRole('radio', { name: keep }));

    expect(part('Ориз с масло').getByText(/^Не влизат/)).toHaveTextContent(
      'Не влизат: времето, таговете, хранителната стойност.',
    );
  });
});
