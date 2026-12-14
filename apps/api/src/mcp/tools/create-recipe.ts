import { z } from 'zod';
import { createNamedRecipe } from '../../services/named-recipes.js';
import { writtenRecipe } from '../chat-recipe.js';
import { newIngredientsField, recipeFields } from '../recipe-input.js';
import { defineTool, WRITES } from '../tool.js';

/** GLOSSARY: Външен чат. Stores one recipe in the registry, as the person saw it in the chat (ADR-0017). */
export const createRecipeTool = defineTool({
  name: 'create_recipe',
  title: 'Нова рецепта',
  description: `Записва една рецепта в регистъра и връща id, updatedAt и създадените нови продукти. При отказ нищо не е записано.

- Само рецепта, която човекът е видял цялата в чата и е поискал да запишеш. Неясно количество или порции питай, не измисляй.
- Текстът е на български, количествата са в метрични единици.
- Сос, марината или гарнитура, която става и за други ястия, а основната и без нея е цяла рецепта: потърси я със search_recipes и предложи записаната, иначе питай дали да е отделна рецепта. Първо запиши отделните, после основната с техните id в linkedRecipes; стъпките и продуктите на отделната не се повтарят в основната. Вплетеното в ястието остава в рецептата, както и това, без което няма ястие (сосът на болонезе).
- Продуктите са по име от list_ingredients; нов се обявява в newIngredients само ако там няма същото. Уредът е включен уред от list_appliances.
- Преди рецепта за уред прочети упътването му с get_appliance и напиши в стъпката функцията, градусите, нивото и времето: „Печи на Bake, 190 °C, ниво 3, 10–12 мин“.
- Стъпките са без снимки.`,
  input: z.strictObject({
    ...recipeFields,
    tags: recipeFields.tags.default([]),
    preparation: recipeFields.preparation.default([]),
    components: recipeFields.components.default([]),
    newIngredients: newIngredientsField,
    allowDuplicate: z
      .boolean()
      .default(false)
      .describe(
        'true само ако човекът е казал, че иска втора рецепта със същото заглавие или линк.',
      ),
  }),
  annotations: WRITES,
  run: async ({ db, about }, { newIngredients, allowDuplicate, ...recipe }) => {
    const created = await createNamedRecipe(db, recipe, {
      newIngredients,
      allowDuplicate,
    });
    about({ recipeId: created.recipe.id });
    return writtenRecipe(created);
  },
});
