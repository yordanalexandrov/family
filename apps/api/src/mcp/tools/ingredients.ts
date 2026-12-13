import { z } from 'zod';
import { getIngredientRegistry } from '../../services/ingredients.js';
import { AISLE_LEGEND, BASE_UNIT_LEGEND } from '../legend.js';
import { defineTool, READ_ONLY, type ToolGroup } from '../tool.js';

/** GLOSSARY: Продукт. */
export const ingredientTools: ToolGroup = {
  topic: 'Продукти',
  instructions:
    'Продуктите са общ списък, по който се сумира пазаруването. Ползвай имената точно както са в `list_ingredients`, без ново име за същото нещо.',
  tools: [
    defineTool({
      name: 'list_ingredients',
      title: 'Продукти',
      description: `Целият списък с продукти, по име. \`unit\` е основната единица (${BASE_UNIT_LEGEND}), \`aisle\` е щандът (${AISLE_LEGEND}).`,
      input: z.strictObject({}),
      annotations: READ_ONLY,
      run: async ({ db }) => ({
        // Without the id: a chat names an ingredient, it never points at one.
        ingredients: (await getIngredientRegistry(db)).map(
          ({ name, unit, aisle }) => ({ name, unit, aisle }),
        ),
      }),
    }),
  ],
};
