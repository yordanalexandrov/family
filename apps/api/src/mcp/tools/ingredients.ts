import { AISLES, baseUnitSchema, UNIT_LABELS_BG } from '@family/shared';
import { z } from 'zod';
import { getIngredientRegistry } from '../../services/ingredients.js';
import { defineTool, READ_ONLY, type ToolGroup } from '../tool.js';

const UNITS = baseUnitSchema.options
  .map((unit) => `${unit} = ${UNIT_LABELS_BG[unit]}`)
  .join(', ');
const AISLE_LABELS = AISLES.map(
  ({ key, labelBg }) => `${key} = ${labelBg}`,
).join(', ');

/** GLOSSARY: Продукт. */
export const ingredientTools: ToolGroup = {
  topic: 'Продукти',
  instructions:
    'Продуктите са общ списък, по който се сумира пазаруването. Ползвай имената точно както са в `list_ingredients`, вместо да измисляш ново име за същото нещо.',
  tools: [
    defineTool({
      name: 'list_ingredients',
      title: 'Продукти',
      description: `Целият списък с продукти, по име. \`unit\` е основната единица (${UNITS}), \`aisle\` е щандът (${AISLE_LABELS}).`,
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
