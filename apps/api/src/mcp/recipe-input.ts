import {
  AISLES,
  baseUnitSchema,
  COMPONENTS_MAX,
  createIngredientSchema,
  nutritionSchema,
  ovenPreparationSchema,
  PREPARATION_MAX,
  quantitySchema,
  RECIPE_KIND_LABELS_BG,
  recipeComponentSchema,
  recipeInputFieldsSchema,
  recipeKindSchema,
  TAG_LABELS_BG,
  textPreparationSchema,
  UNIT_LABELS_BG,
  unitSchema,
} from '@family/shared';
import { z } from 'zod';
import { legend } from './legend.js';

const shared = recipeInputFieldsSchema.shape;

const lineSchema = z
  .strictObject({
    name: z.string().trim().min(1).describe('Точното име от list_ingredients.'),
    quantity: quantitySchema.describe(
      'null, когато няма количество; при pinch винаги е null.',
    ),
    unit: unitSchema.describe(
      `${legend(UNIT_LABELS_BG)}. Чаша, скилидка, връзка и друга мярка превърни, а оригинала запиши в note.`,
    ),
    note: z
      .string()
      .nullish()
      .describe('Вид или обработка: „смлян“, „1 чаша“.'),
    component: z
      .string()
      .nullable()
      .default(null)
      .describe('Името на компонента от components; null за самата рецепта.'),
  })
  .refine(({ unit, quantity }) => unit !== 'pinch' || quantity === null, {
    path: ['quantity'],
    message: '„По вкус“ (pinch) е без количество: подай null.',
  });

const preparationSchema = z
  .array(
    z.discriminatedUnion('kind', [
      ovenPreparationSchema.strict(),
      textPreparationSchema.strict(),
    ]),
  )
  .max(PREPARATION_MAX)
  .refine((items) => items.filter(({ kind }) => kind === 'oven').length <= 1, {
    message:
      'Фурната е най-много една: остави първата температура, а смяната напиши в стъпката.',
  });

/**
 * The fields of a recipe as the external chat writes them, the shape `chatRecipe` gives: ingredients by name, lines that
 * point at their component by name and `null` for what the recipe does not have. Without defaults, so a tool that
 * changes only the given fields can take them as optional. The photos of the steps are not among them.
 */
export const recipeFields = {
  title: shared.title.describe('На български, без „рецепта“.'),
  kind: recipeKindSchema.describe(
    `Какво се получава: ${legend(RECIPE_KIND_LABELS_BG)}. Месо в марината или паста със сос е dish.`,
  ),
  servings: shared.servings.describe('За колко порции са количествата.'),
  yieldText: shared.yieldText.describe(
    'Добив с думи, ако казва нещо повече от порциите: „около 300 мл“, „2 буркана“.',
  ),
  tips: shared.tips.describe(
    'Кратки съвети: колко се пази, за какво става, какво се сменя.',
  ),
  prepMinutes: shared.prepMinutes
    .nullable()
    .describe('Общото време в минути с готвенето.'),
  tags: shared.tags.describe(
    `${legend(TAG_LABELS_BG)}. breakfast, lunch и dinner са само за dish; на друг вид се махат.`,
  ),
  appliance: shared.appliance
    .nullable()
    .describe(
      'Името на включен уред от list_appliances, ако рецептата е за него; null за фурна и котлон.',
    ),
  sourceUrl: z
    .url({ protocol: /^https?$/ })
    .nullish()
    .describe(
      'Страницата, от която е рецептата. Сос или гарнитура от същата страница са без линк, той е само на основната.',
    ),
  nutritionPer100g: nutritionSchema
    .strict()
    .nullish()
    .describe('Приблизително, на 100 г.'),
  preparation: preparationSchema.describe(
    'Нещата преди първата стъпка: загряване на фурната (degrees, fan: fan = с вентилатор, conventional = без), вадене от хладилника, накисване, мариноване, втасване. minutesBefore е колко минути преди готвенето.',
  ),
  components: z
    .array(recipeComponentSchema.strict())
    .max(COMPONENTS_MAX)
    .describe(
      'Само част за друг брой порции от рецептата (тесто за две пици към една). Обикновено е [].',
    ),
  ingredients: z.array(lineSchema),
  steps: z
    .array(z.strictObject({ text: z.string().trim().min(1) }))
    .min(1)
    .describe('По едно действие на стъпка.'),
  linkedRecipes: shared.linkedRecipes.describe(
    'Записани рецепти, които вървят с тази (гарнитура, сос, марината). Ползва се само id.',
  ),
};

/** `newIngredients` of a tool that writes a recipe: the only way a product is created. */
export const newIngredientsField = z
  .array(z.strictObject(createIngredientSchema.shape))
  .default([])
  .describe(
    `Продукти от ingredients, които ги няма в list_ingredients и не се купуват под друго име оттам. name е родово, с малки букви, в единствено число, без марка; unit е основната единица (${baseUnitSchema.options.join(', ')}); aisle е щандът (${AISLES.map(({ key, labelBg }) => `${key} = ${labelBg}`).join(', ')}).`,
  );
