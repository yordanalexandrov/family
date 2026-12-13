import { z } from 'zod';
import { type Aisle, aisleSchema } from '../food/aisles.js';
import { quantitySchema, type Unit, unitSchema } from '../food/units.js';
import { dateKeySchema, instantSchema } from './dates.js';
import { refusalBody } from './error.js';
import { weekStartSchema } from './menu.js';
import { pantryKindSchema } from './pantry.js';

export const shoppingItemKindSchema = z.enum(['computed', 'manual']);

export type ShoppingItemKind = z.infer<typeof shoppingItemKindSchema>;

/** Longest title of a manual item ("кафе", "тоалетна хартия"). */
export const MANUAL_ITEM_TITLE_MAX = 60;

/** An amount of a row or a source: a quantity in its unit, `quantity: null` for a pinch. */
export const shoppingAmountSchema = z.object({
  quantity: quantitySchema,
  unit: unitSchema,
});

export type ShoppingAmount = z.infer<typeof shoppingAmountSchema>;

/**
 * A recipe of a meal a computed item comes from: the day, the meal, the recipe (the meal's own or that of an extra,
 * GLOSSARY: Допълнение към ястие) with its title, and how much of the item it wants for the servings it is made for, one
 * amount per unit. A meal has a source for each of its recipes that wants the item. `recipeId` and `amounts` are absent
 * in a list cached offline before they were sent; without `recipeId` a meal has one source.
 */
export const shoppingItemSourceSchema = z.object({
  date: dateKeySchema,
  mealId: z.uuid(),
  recipeId: z.uuid().optional(),
  recipeTitle: z.string(),
  amounts: z.array(shoppingAmountSchema).optional(),
});

export type ShoppingItemSource = z.infer<typeof shoppingItemSourceSchema>;

/**
 * The pantry item (GLOSSARY: Килер) of a computed row's ingredient: `id` is the `pantry_item`, `note` the use-up
 * item's note, `ranOut` a staple someone said ran out („Свърши“) that is not bought yet.
 */
export const shoppingItemPantrySchema = z.object({
  id: z.uuid(),
  kind: pantryKindSchema,
  note: z.string().optional(),
  ranOut: z.boolean(),
});

export type ShoppingItemPantry = z.infer<typeof shoppingItemPantrySchema>;

/**
 * One line of a shopping list (GLOSSARY: Ред от списъка). A computed item is an ingredient, keyed `<ingredientId>`, with
 * `quantity: null` for a pinch; units that do not convert into each other (бр. and г) stay apart: `quantity`/`unit`
 * is the amount in the ingredient's base unit (or the first unit by `unitSchema` order) and `extraAmounts` the other
 * units, absent when there are none („лук 3 бр. + 750 г“). A manual item is keyed `manual:<id>` and has no sources.
 * `checkedBy`/`checkedAt` are the check (GLOSSARY: Отметка); `hidden` is a hidden item, computed only. `pantry` is
 * there when the ingredient is in the pantry; a staple that ran out and the menu does not want is a computed row
 * without quantity and unit. `ingredientId` is the ingredient of a computed row (absent
 * on a manual one, and in a list cached offline before it was sent).
 */
export const shoppingItemSchema = z.object({
  key: z.string(),
  kind: shoppingItemKindSchema,
  ingredientId: z.uuid().optional(),
  title: z.string(),
  quantity: quantitySchema,
  unit: unitSchema.nullable(),
  extraAmounts: z.array(shoppingAmountSchema).optional(),
  aisle: aisleSchema,
  checkedBy: z.uuid().nullable(),
  checkedAt: instantSchema.nullable(),
  hidden: z.boolean(),
  sources: z.array(shoppingItemSourceSchema),
  pantry: shoppingItemPantrySchema.optional(),
});

export type ShoppingItem = z.infer<typeof shoppingItemSchema>;

/**
 * The shopping list of one week (GLOSSARY: Списък за пазаруване): the visible items by aisle in walking order
 * (empty aisles left out), the hidden items apart. `hasMenu: false` is a week without a menu (#129 D-11): no rows computed
 * from a menu, only the manual items and the staples that ran out. `pantryHidden` are the rows hidden by the pantry: unchecked rows of
 * a staple that has not run out („🏠 Скрити от килера“), apart from the manually hidden ones. `total` and `remaining`
 * (not checked) count the visible items only. `listedMealIds` are the meals of the menu in the list (GLOSSARY: Ястие в
 * списъка, ADR-0011): only they are summed; a menu without them gives a list without rows from the menu.
 */
export const shoppingListSchema = z.object({
  weekStart: weekStartSchema,
  // A list cached offline before lists without a menu always had one.
  hasMenu: z.boolean().default(true),
  // A list cached offline before meals joined the list by hand has none.
  listedMealIds: z.array(z.uuid()).default([]),
  aisles: z.array(
    z.object({ aisle: aisleSchema, items: z.array(shoppingItemSchema) }),
  ),
  hidden: z.array(shoppingItemSchema),
  // A list cached offline before the pantry has none.
  pantryHidden: z.array(shoppingItemSchema).default([]),
  total: z.int().min(0),
  remaining: z.int().min(0),
});

export type ShoppingList = z.infer<typeof shoppingListSchema>;

/**
 * A stored `shopping_item` as `buildShoppingList` reads it: for a computed item only the check and `hidden` (its key
 * is `<ingredientId>`), for a manual item the whole line (`manual:<id>`).
 */
export interface ShoppingItemRecord {
  itemKey: string;
  kind: ShoppingItemKind;
  title: string | null;
  quantity: number | null;
  unit: Unit | null;
  aisle: Aisle | null;
  hidden: boolean;
  checkedBy: string | null;
  /** ISO 8601 instant. */
  checkedAt: string | null;
}

/** `POST /api/shopping-lists/:weekStart/items`: a manual item; the aisle defaults to `other`. */
export const createManualItemSchema = z.object({
  title: z.string().trim().min(1).max(MANUAL_ITEM_TITLE_MAX),
  quantity: z.number().positive().optional(),
  unit: unitSchema.optional(),
  aisle: aisleSchema.optional(),
});

export type CreateManualItem = z.infer<typeof createManualItemSchema>;

/** `PUT …/items/:key/checked`. */
export const setCheckedSchema = z.object({ checked: z.boolean() });

export type SetChecked = z.infer<typeof setCheckedSchema>;

/** `PUT …/items/:key/hidden`. */
export const setHiddenSchema = z.object({ hidden: z.boolean() });

export type SetHidden = z.infer<typeof setHiddenSchema>;

export const shoppingListResponseSchema = z.object({
  list: shoppingListSchema,
});

export const shoppingItemResponseSchema = z.object({
  item: shoppingItemSchema,
});

/** `/api/shopping-lists/:weekStart…`: the list is addressed by its week, with or without a menu. */
export const shoppingListParamsSchema = z.object({
  weekStart: weekStartSchema,
});

/**
 * `…/items/:key`: the item's key as is (`<ingredientId>` or `manual:<id>`), URL-encoded by the client; an old
 * `<ingredientId>:<unit>` is read as `<ingredientId>`.
 */
export const shoppingItemParamsSchema = shoppingListParamsSchema.extend({
  key: z.string().min(1),
});

/** `PUT|DELETE /api/shopping-lists/:weekStart/meals/:mealId`: a meal of the week's menu (GLOSSARY: Ястие в списъка). */
export const shoppingMealParamsSchema = shoppingListParamsSchema.extend({
  mealId: z.uuid(),
});

/**
 * 409 of `PUT /api/shopping-lists/:weekStart/meals/:mealId` for a meal without a recipe (only a note, or an empty day):
 * it has no ingredients to buy, so it does not join the list.
 */
export const mealWithoutRecipeSchema = refusalBody(
  'conflict',
  'meal_without_recipe',
);

export type MealWithoutRecipe = z.infer<typeof mealWithoutRecipeSchema>;
