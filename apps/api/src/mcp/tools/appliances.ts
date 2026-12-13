import { z } from 'zod';
import { getAppliances } from '../../services/appliances.js';
import { defineTool, READ_ONLY, type ToolGroup } from '../tool.js';

/** GLOSSARY: Уред. */
export const applianceTools: ToolGroup = {
  topic: 'Уреди',
  instructions:
    'Уредите са специалната техника вкъщи. Рецепта се пише само за включен уред (`enabled: true`); изключеният е записан, но сега не се ползва.',
  tools: [
    defineTool({
      name: 'list_appliances',
      title: 'Уреди',
      description:
        'Всички уреди на семейството: id, име („вид (модел) — какво може / ограничение“) и дали е включен (`enabled`).',
      input: z.strictObject({}),
      annotations: READ_ONLY,
      run: async ({ db }) => ({ appliances: await getAppliances(db) }),
    }),
  ],
};
