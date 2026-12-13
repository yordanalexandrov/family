import { z } from 'zod';
import { isSlotTag, type Tag } from './tags.js';

/** What a recipe makes (GLOSSARY: Вид на рецептата): exactly one from the fixed list. */
export const recipeKindSchema = z.enum([
  'dish',
  'side',
  'sauce',
  'marinade',
  'spice_mix',
  'other',
]);

export type RecipeKind = z.infer<typeof recipeKindSchema>;

export const RECIPE_KIND_LABELS_BG: Record<RecipeKind, string> = {
  dish: 'Ястие',
  side: 'Гарнитура',
  sauce: 'Сос',
  marinade: 'Марината',
  spice_mix: 'Подправка',
  other: 'Друга заготовка',
};

/**
 * GLOSSARY: Заготовка. Whether a recipe of `kind` is a preparation: made in whole batches, not eaten by itself. A dish
 * and a side are not.
 */
export function isPreparationKind(kind: RecipeKind): boolean {
  return kind !== 'dish' && kind !== 'side';
}

/** The tags a recipe of `kind` may have: only a dish has slots (GLOSSARY: Слот), so any other kind drops them. */
export function tagsOfKind(kind: RecipeKind, tags: readonly Tag[]): Tag[] {
  return tags.filter((tag) => kind === 'dish' || !isSlotTag(tag));
}
