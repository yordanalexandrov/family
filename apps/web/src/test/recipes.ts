import type {
  Ingredient,
  LinkedRecipe,
  MealExtra,
  Recipe,
  RecipeKind,
  RecipeSummary,
} from '@family/shared';
import { HttpResponse, http } from 'msw';
import { apiError, server } from './msw';

// Фикстури за регистъра рецепти (#24): продукти от seed-а и две рецепти.
export const chicken: Ingredient = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'пилешко филе',
  unit: 'g',
  aisle: 'meat',
};

export const onion: Ingredient = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  name: 'лук',
  unit: 'pcs',
  aisle: 'produce',
};

export const salt: Ingredient = {
  id: 'aaaaaaaa-0000-4000-8000-000000000003',
  name: 'сол',
  unit: 'g',
  aisle: 'spices',
};

export const ingredients = [chicken, onion, salt];

export const chickenWithRice: Recipe = {
  id: 'bbbbbbbb-0000-4000-8000-000000000001',
  title: 'Пиле с ориз',
  kind: 'dish',
  servings: 4,
  prepMinutes: 45,
  tags: ['lunch', 'kid_friendly'],
  steps: [{ text: 'Нарежи пилето.' }, { text: 'Задуши с лука.' }],
  sourceUrl: 'https://recepti.example/pile-s-oriz',
  nutritionPer100g: { kcal: 150, proteinG: 12, fatG: 5, carbsG: 14 },
  preparation: [],
  components: [],
  linkedRecipes: [],
  ingredients: [
    {
      ingredientId: chicken.id,
      quantity: 500,
      unit: 'g',
      component: null,
      ingredient: chicken,
    },
    {
      ingredientId: onion.id,
      quantity: 2,
      unit: 'pcs',
      component: null,
      ingredient: onion,
    },
    {
      ingredientId: salt.id,
      quantity: null,
      unit: 'pinch',
      component: null,
      ingredient: salt,
    },
  ],
  yieldText: null,
  tips: null,
  sourceText: null,
  sourcePhotos: [],
  archivedAt: null,
  rating: null,
  createdAt: '2026-10-20T10:00:00.000Z',
  updatedAt: '2026-10-20T10:00:00.000Z',
  openRevision: null,
};

export const omelette: Recipe = {
  id: 'bbbbbbbb-0000-4000-8000-000000000002',
  title: 'Омлет',
  kind: 'dish',
  servings: 2,
  prepMinutes: 10,
  tags: ['breakfast', 'quick'],
  steps: [{ text: 'Разбий яйцата.' }, { text: 'Изпържи.' }],
  preparation: [],
  components: [],
  linkedRecipes: [],
  ingredients: [],
  yieldText: null,
  tips: null,
  sourceText: null,
  sourcePhotos: [],
  archivedAt: null,
  rating: null,
  createdAt: '2026-10-21T10:00:00.000Z',
  updatedAt: '2026-10-21T10:00:00.000Z',
  openRevision: null,
};

/** Гарнитура и сос за „Върви с“ (GLOSSARY: Свързана рецепта). */
export const riceSide: Recipe = {
  ...omelette,
  id: 'bbbbbbbb-0000-4000-8000-000000000003',
  title: 'Бял ориз',
  kind: 'side',
  tags: [],
};

export const chimichurri: Recipe = {
  ...omelette,
  id: 'bbbbbbbb-0000-4000-8000-000000000004',
  title: 'Чимичури',
  kind: 'sauce',
  tags: [],
};

/** Рецептата като допълнение към ястие (GLOSSARY: Допълнение към ястие), неготова; заготовката е за една доза, колкото стига за двама. */
export function extraOf(recipe: Recipe): MealExtra {
  const { id, title, kind, archivedAt, servings } = recipe;
  return {
    recipeId: id,
    title,
    kind,
    archivedAt,
    servings,
    batches:
      kind === 'side' || kind === 'dish' ? null : { count: 1, chosen: false },
    ready: false,
  };
}

/** Рецептата, както я носи друга, с която е свързана. */
export function linkTo(recipe: Recipe): LinkedRecipe {
  const { id, title, kind, archivedAt } = recipe;
  return { id, title, kind, archivedAt };
}

export function toSummary(recipe: Recipe): RecipeSummary {
  const {
    id,
    title,
    kind,
    servings,
    prepMinutes,
    tags,
    archivedAt,
    rating,
    openRevision,
  } = recipe;
  return {
    id,
    title,
    kind,
    servings,
    prepMinutes,
    tags,
    archivedAt,
    rating,
    openRevision,
  };
}

/**
 * `GET /api/recipes/:id` от `recipes` (промяна в масива се вижда при следващата заявка); връща поисканите id-та по ред.
 */
export function serveRecipes(recipes: readonly Recipe[]) {
  const asked: string[] = [];
  server.use(
    http.get('/api/recipes/:id', ({ params }) => {
      asked.push(String(params.id));
      const recipe = recipes.find(({ id }) => id === params.id);
      return recipe
        ? HttpResponse.json({ recipe })
        : apiError(404, 'not_found', 'Няма такава рецепта');
    }),
  );
  return asked;
}

/** `GET /api/recipes` върху `recipes` като api: по заглавие (`q`) и по вид (`kind`). */
export function serveRecipeSearch(recipes: readonly Recipe[]) {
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
  );
}

/** Една заявка за оценка: `rating: null` е `DELETE`. */
export interface RatingCall {
  id: string;
  rating: number | null;
}

/**
 * `PUT`/`DELETE /api/recipes/:id/rating`: връща рецептата (по `recipes`, иначе `chickenWithRice` с този id) с новата
 * оценка и вика `onRate`, за да може фикстурата на менюто да я запомни. Връща заявките по ред.
 */
export function serveRating(
  recipes: Recipe[] = [],
  onRate: (call: RatingCall) => void = () => {},
) {
  const calls: RatingCall[] = [];
  const answer = (id: string, rating: number | null) => {
    calls.push({ id, rating });
    onRate({ id, rating });
    const base = recipes.find((recipe) => recipe.id === id) ?? {
      ...chickenWithRice,
      id,
    };
    return HttpResponse.json({ recipe: { ...base, rating } });
  };
  server.use(
    http.put<{ id: string }, { rating: number }>(
      '/api/recipes/:id/rating',
      async ({ params, request }) =>
        answer(params.id, (await request.json()).rating),
    ),
    http.delete<{ id: string }>('/api/recipes/:id/rating', ({ params }) =>
      answer(params.id, null),
    ),
  );
  return calls;
}

/**
 * Ids of the stored photos of a recipe source (GLOSSARY: Източник на рецепта): the parts of a long screenshot, in
 * order.
 */
export const sourcePhotoIds = [
  'ffffffff-2222-4000-8000-000000000001',
  'ffffffff-2222-4000-8000-000000000002',
  'ffffffff-2222-4000-8000-000000000003',
];
