import {
  PREP_TIME_LABELS_BG,
  prepTimeRangeSchema,
  RECIPE_KIND_LABELS_BG,
  type Recipe,
  recipeKindSchema,
  TAG_LABELS_BG,
  tagSchema,
} from '@family/shared';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { InvalidReferenceError, NotFoundError } from '../../services/errors.js';
import {
  findNamedIngredients,
  unknownIngredientLines,
} from '../../services/ingredient-names.js';
import {
  findRecipes,
  getRecipe,
  setRecipeArchived,
} from '../../services/recipes.js';
import { chatRecipe } from '../chat-recipe.js';
import { legend } from '../legend.js';
import {
  defineTool,
  READ_ONLY,
  type Tool,
  type ToolGroup,
  WRITES,
} from '../tool.js';
import { createRecipeTool } from './create-recipe.js';

const recipeIdInput = z.strictObject({ recipeId: z.uuid() });

/** GLOSSARY: Регистър рецепти. */
export const recipeTools: ToolGroup = {
  topic: 'Рецепти',
  instructions: `Нова рецепта записвай с \`create_recipe\` без въпрос, ако човекът я е видял цялата в чата и каже „запиши я“; иначе първо я покажи. Пиши на български, в метрични единици; вид, тагове, добив, съвети и подготовка попълни по описанията на полетата.

Сос, марината, гарнитура или заготовка в нея:
- Става и за други ястия, със свои продукти и стъпки (песто, пюре): потърси я и предложи записаната, иначе питай дали да е отделна рецепта. Първо запиши нея, после основната с \`linkedRecipes\`.
- Вплетена е в ястието (заливка на мусака, крем на торта): остава в рецептата.
- Остава, но е за друг брой порции (тесто за две пици): компонент.

„Какво имаме с …“: \`search_recipes\` с \`ingredients\`; покажи намереното накратко.

Преди архивиране назови рецептата и изчакай „да“. Връщането от архива е без въпрос. Рецепта не се изтрива.`,
  tools: [
    defineTool({
      name: 'search_recipes',
      title: 'Търсене на рецепти',
      description:
        'Рецептите в регистъра, които отговарят на всички подадени филтри; без филтър са всичките. Връща id, заглавие, вид, порции, време в минути, тагове, оценка (1–5 или null) и дали е архивирана. Цялата рецепта дава get_recipe. Ако няма нищо, опитай и с includeArchived: true, преди да кажеш, че рецептата я няма.',
      input: z.strictObject({
        title: z.string().trim().optional().describe('Част от заглавието.'),
        ingredients: z
          .array(z.string().trim().min(1))
          .max(10)
          .default([])
          .describe(
            'Имена от list_ingredients; рецептата съдържа всички, и в компонент.',
          ),
        kinds: z
          .array(recipeKindSchema)
          .default([])
          .describe(`Някой от видовете: ${legend(RECIPE_KIND_LABELS_BG)}.`),
        tags: z
          .array(tagSchema)
          .default([])
          .describe(
            `${legend(TAG_LABELS_BG)}. От закуска, обяд и вечеря стига един, от другите трябват всички.`,
          ),
        times: z
          .array(prepTimeRangeSchema)
          .default([])
          .describe(
            `Времето е в някой от интервалите: ${legend(PREP_TIME_LABELS_BG)}. Рецепта без време не излиза.`,
          ),
        includeArchived: z
          .boolean()
          .default(false)
          .describe('И архивираните рецепти.'),
      }),
      annotations: READ_ONLY,
      run: async (
        { db },
        { title, ingredients, kinds, tags, times, includeArchived },
      ) => ({
        recipes: (
          await findRecipes(db, {
            q: title,
            ingredientIds: await searchedIngredients(db, ingredients),
            kind: kinds,
            tag: tags,
            time: times,
            includeArchived,
            sort: 'title',
          })
        ).map(
          ({ openRevision: _, archivedAt, prepMinutes = null, ...recipe }) => ({
            ...recipe,
            prepMinutes,
            archived: archivedAt !== null,
          }),
        ),
      }),
    }),
    defineTool({
      name: 'get_recipe',
      title: 'Рецепта',
      description:
        'Цялата рецепта по id от search_recipes. `null` значи, че рецептата го няма. Ред с `component` е на компонента с това име, с `null` е на самата рецепта. Стъпка с `photoId` има снимка. `linkedRecipes` са отделни рецепти, които вървят с нея; чети ги по тяхното id. `updatedAt` е версията, която си прочел.',
      input: recipeIdInput,
      annotations: READ_ONLY,
      run: async ({ db, about }, { recipeId }) => {
        about({ recipeId });
        return { recipe: chatRecipe(await known(getRecipe(db, recipeId))) };
      },
    }),
    createRecipeTool,
    archiveTool({
      name: 'archive_recipe',
      title: 'Архивиране на рецепта',
      description:
        'Скрива рецептата от регистъра и от предложенията, без да я трие; unarchive_recipe я връща. Първо назови рецептата и изчакай „да“.',
      archived: true,
    }),
    archiveTool({
      name: 'unarchive_recipe',
      title: 'Връщане от архива',
      description:
        'Връща архивирана рецепта в регистъра. Намира се със search_recipes с includeArchived: true.',
      archived: false,
    }),
  ],
};

/** The two directions of GLOSSARY: Архивиране, which differ only in their texts and in `archived`. */
function archiveTool({
  archived,
  ...texts
}: Pick<Tool, 'name' | 'title' | 'description'> & { archived: boolean }): Tool {
  return defineTool({
    ...texts,
    input: recipeIdInput,
    annotations: { ...WRITES, idempotentHint: true },
    run: async ({ db, about }, { recipeId }) => {
      about({ recipeId });
      const { title } = await known(setRecipeArchived(db, recipeId, archived));
      return { recipe: { id: recipeId, title, archived } };
    },
  });
}

/** The recipe of a call by id; the refusal for an unknown one says how to find the right id. */
async function known(recipe: Promise<Recipe>): Promise<Recipe> {
  try {
    return await recipe;
  } catch (error) {
    throw error instanceof NotFoundError
      ? new NotFoundError(
          'Няма рецепта с това id. Намери я със search_recipes, с includeArchived: true, ако може да е архивирана.',
        )
      : error;
  }
}

/** The ids of the ingredients to search by; an unknown name is refused, or it would look like „нямаме такава рецепта“. */
async function searchedIngredients(
  db: Db,
  names: readonly string[],
): Promise<string[]> {
  const { byName, unknown } = await findNamedIngredients(db, names);
  if (unknown.length > 0) {
    throw new InvalidReferenceError(
      `Няма такива продукти в списъка ни, затова не е търсено. Извикай пак с точното име (всички са в list_ingredients) или без продукта:\n${unknownIngredientLines(unknown)}`,
    );
  }
  return [...byName.values()].map(({ id }) => id);
}
