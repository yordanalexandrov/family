import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt } from './columns.js';

/**
 * GLOSSARY: Уред. The household's special appliances, in the order they were added; only the enabled ones reach
 * `recipe.suggest`. The first ones come from the data migration `0023_seed_appliances`,
 * split into a name and a description by `0056_seed_appliance_descriptions`. A name is there once, in any case.
 */
export const appliance = pgTable(
  'appliance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Short: „мултикукър“. */
    name: text('name').notNull(),
    /** The model, what it can do and its limits. */
    description: text('description'),
    /** GLOSSARY: Упътване. Plain text with new lines. */
    manual: text('manual'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('appliance_name_unique').on(sql`lower(${t.name})`)],
);
