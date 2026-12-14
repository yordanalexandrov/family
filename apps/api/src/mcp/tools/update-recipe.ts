import { z } from 'zod';
import { updateNamedRecipe } from '../../services/named-recipes.js';
import { chatRecipe, writtenRecipe } from '../chat-recipe.js';
import { knownRecipe, recipeIdField } from '../known-id.js';
import { newIngredientsField, recipeFields } from '../recipe-input.js';
import { defineTool, WRITES } from '../tool.js';

const changeFields = z
  .strictObject({
    ...recipeFields,
    steps: z
      .array(
        z.strictObject({
          text: z.string().trim().min(1),
          photoId: z
            .uuid()
            .optional()
            .describe('Снимката на стъпката, както е в get_recipe.'),
        }),
      )
      .min(1)
      .describe('Всички стъпки, по едно действие на стъпка.'),
  })
  .partial().shape;

/** Changes the given fields of a stored recipe, after the person said yes to the difference in the chat (ADR-0017). */
export const updateRecipeTool = defineTool({
  name: 'update_recipe',
  title: 'Промяна на рецепта',
  description: `Променя подадените полета на една записана рецепта. Връща новия updatedAt, създадените нови продукти и предишната версия в previous: с нея промяната се връща, ако човекът се откаже. При отказ нищо не е записано.

- Първо прочети рецептата с get_recipe, покажи на човека накратко разликата (старо → ново) и изчакай „да“. Подай updatedAt от същото четене.
- Подай само това, което се сменя; другото остава. null маха поле по избор (време, уред, линк, добив, съвети, хранителна стойност).
- Подаден списък заменя целия записан: върни и редовете, които не се сменят.
- ingredients и components се подават винаги заедно. Порциите не преизчисляват количествата: при нов servings подай и тях.
- Стъпка със снимка запазва своя photoId, също когато текстът ѝ се сменя. Снимка се маха само с removePhotoIds, ако човекът го е поискал.
- Продуктите са по име от list_ingredients; нов се обявява в newIngredients само ако там няма същото. Текстът е на български, количествата са в метрични единици.
- Нов уред е включен уред от list_appliances; записаният може да остане, дори да е изключен. Преди да сменяш стъпки на рецепта за уред или да ѝ избереш уред, прочети упътването му с get_appliance и напиши в стъпката функцията, градусите, нивото и времето: „Печи на Bake, 190 °C, ниво 3, 10–12 мин“.`,
  input: z.strictObject({
    recipeId: recipeIdField.describe('id от search_recipes.'),
    updatedAt: z.iso
      .datetime()
      .describe('updatedAt на версията, която си прочел с get_recipe.'),
    ...changeFields,
    removePhotoIds: z
      .array(z.uuid())
      .default([])
      .describe('photoId на снимките, които човекът иска да се махнат.'),
    newIngredients: newIngredientsField,
  }),
  // What it overwrites is only in its answer, there is no history of versions.
  annotations: { ...WRITES, destructiveHint: true },
  run: async (
    { db, about },
    { recipeId, updatedAt, newIngredients, removePhotoIds, ...change },
  ) => {
    about({ recipeId });
    const updated = await knownRecipe(
      updateNamedRecipe(db, recipeId, change, {
        updatedAt,
        newIngredients,
        removePhotoIds,
      }),
    );
    return {
      ...writtenRecipe(updated),
      previous: chatRecipe(updated.previous),
    };
  },
});
