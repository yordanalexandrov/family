import {
  type CreateIngredient,
  type Ingredient,
  normalizeIngredientName,
  type Recipe,
  type RecipeInput,
  type RecipeKind,
  type Unit,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { listEnabledApplianceNames } from '../db/repositories/appliances.js';
import {
  findSameRecipes,
  type SameRecipe,
} from '../db/repositories/recipe-imports.js';
import { existingRecipeIds } from '../db/repositories/recipes.js';
import { ConflictError, InvalidReferenceError } from './errors.js';
import {
  findNamedIngredients,
  unknownIngredientLines,
} from './ingredient-names.js';
import { createIngredient } from './ingredients.js';
import { addRecipe } from './recipes.js';

/** An ingredient line that names its product and its component, where a `RecipeInput` points at them by id and index. */
export interface NamedLine {
  name: string;
  quantity: number | null;
  unit: Unit;
  note?: string | null;
  /** The name of one of the recipe's components, `null` for a main line. */
  component: string | null;
}

/** A whole recipe as the external chat writes it: everything by name, `null` (or absent) for what it does not have. */
export interface NamedRecipe
  extends Pick<
    RecipeInput,
    | 'title'
    | 'servings'
    | 'yieldText'
    | 'tips'
    | 'tags'
    | 'steps'
    | 'preparation'
    | 'components'
    | 'linkedRecipes'
  > {
  kind: RecipeKind;
  prepMinutes?: number | null;
  appliance?: string | null;
  sourceUrl?: string | null;
  nutritionPer100g?: RecipeInput['nutritionPer100g'] | null;
  ingredients: NamedLine[];
}

/**
 * Adds a recipe of the external chat to the registry, with its new products, in one transaction. One with the title
 * or the link of a recipe that is there, archived or not, is a `ConflictError` unless `allowDuplicate`.
 */
export function createNamedRecipe(
  db: Db,
  recipe: NamedRecipe,
  {
    newIngredients,
    allowDuplicate,
  }: { newIngredients: CreateIngredient[]; allowDuplicate: boolean },
): Promise<{ recipe: Recipe; newIngredients: Ingredient[] }> {
  return db.transaction(async (tx) => {
    if (!allowDuplicate) {
      refuseSameRecipes(await findSameRecipes(tx, recipe));
    }
    const resolved = await resolveNamedRecipe(tx, recipe, newIngredients);
    return {
      recipe: await addRecipe(tx, resolved.input),
      newIngredients: resolved.newIngredients,
    };
  });
}

function refuseSameRecipes(existing: readonly SameRecipe[]): void {
  if (existing.length === 0) {
    return;
  }
  const lines = existing.map(
    ({ title, archived }) =>
      `- „${title}“${archived ? ', архивирана: предложи да я върнеш с unarchive_recipe' : ''}`,
  );
  throw new ConflictError(
    `Вече има рецепта със същото заглавие или линк, затова нищо не е записано. Кажи на човека и го питай какво иска:\n${lines.join('\n')}\nАко иска и втора рецепта, извикай пак с allowDuplicate: true.`,
    { existing },
  );
}

/**
 * The recipe as the registry stores it, in the transaction that will store it: names become ids and indexes, and the
 * products in `declared` that the registry does not have are created; one that it has stays as it is. Everything that
 * does not resolve is a refusal that tells the chat how to fix the call; with it the new products go too.
 */
export async function resolveNamedRecipe(
  tx: DbExecutor,
  recipe: NamedRecipe,
  declared: readonly CreateIngredient[],
): Promise<{ input: RecipeInput; newIngredients: Ingredient[] }> {
  const componentOf = componentIndexes(recipe);
  const appliance = recipe.appliance
    ? await enabledAppliance(tx, recipe.appliance)
    : undefined;
  await checkLinkedRecipes(tx, recipe.linkedRecipes ?? []);
  const { ingredientOf, newIngredients } = await namedIngredients(
    tx,
    recipe.ingredients,
    declared,
  );
  return {
    input: {
      ...recipe,
      prepMinutes: recipe.prepMinutes ?? undefined,
      appliance,
      sourceUrl: recipe.sourceUrl ?? undefined,
      nutritionPer100g: recipe.nutritionPer100g ?? undefined,
      ingredients: recipe.ingredients.map((line) => ({
        ingredientId: ingredientOf(line).id,
        quantity: line.quantity,
        unit: line.unit,
        note: line.note || undefined,
        component: componentOf(line),
      })),
    },
    newIngredients,
  };
}

/** The index of each line's component (GLOSSARY: Компонент) by its name, in any case. */
function componentIndexes({
  components,
  ingredients,
}: Pick<NamedRecipe, 'components' | 'ingredients'>): (
  line: NamedLine,
) => number | null {
  const indexes = new Map<string, number>();
  components.forEach(({ name }, index) => {
    if (indexes.has(canonicalComponent(name))) {
      throw new InvalidReferenceError(
        `Името „${name}“ е повече от веднъж в components. Дай на всеки компонент различно име и го ползвай в редовете му.`,
      );
    }
    indexes.set(canonicalComponent(name), index);
  });

  const used = new Set<string>();
  const unknown = new Set<string>();
  for (const { component } of ingredients) {
    if (component === null) {
      continue;
    }
    const name = canonicalComponent(component);
    if (indexes.has(name)) {
      used.add(name);
    } else {
      unknown.add(component);
    }
  }
  if (unknown.size > 0) {
    throw new InvalidReferenceError(
      `Редове сочат компонент, който го няма: ${quoted([...unknown])}. ${
        components.length === 0
          ? 'Добави го в components или подай component: null.'
          : `В components са ${quoted(components.map(({ name }) => name))}; ред на самата рецепта е с component: null.`
      }`,
    );
  }
  const empty = components.filter(
    ({ name }) => !used.has(canonicalComponent(name)),
  );
  if (empty.length > 0) {
    throw new InvalidReferenceError(
      `Компонент ${quoted(empty.map(({ name }) => name))} е без продукти. Посочи го в component на редовете му или го махни от components.`,
    );
  }
  return ({ component }) =>
    component === null
      ? null
      : (indexes.get(canonicalComponent(component)) ?? null);
}

function canonicalComponent(name: string): string {
  return name.trim().toLowerCase();
}

/** The name of an enabled appliance (GLOSSARY: Уред) as the household wrote it; any other is refused with those it has. */
async function enabledAppliance(tx: DbExecutor, name: string): Promise<string> {
  const enabled = await listEnabledApplianceNames(tx);
  const found = enabled.find(
    (other) => other.toLowerCase() === name.toLowerCase(),
  );
  if (found === undefined) {
    throw new InvalidReferenceError(
      `Няма включен уред „${name}“. ${
        enabled.length === 0
          ? 'Няма нито един включен: подай appliance: null.'
          : `Подай точно едно от тези имена, или null, ако рецептата не е за уред:\n${enabled.map((other) => `- ${other}`).join('\n')}`
      }`,
    );
  }
  return found;
}

/** Refuses the linked recipes (GLOSSARY: Свързана рецепта) that are not in the registry, all at once. */
async function checkLinkedRecipes(
  tx: DbExecutor,
  linked: readonly { id: string }[],
): Promise<void> {
  const ids = linked.map(({ id }) => id);
  const existing = await existingRecipeIds(tx, ids);
  const unknown = ids.filter((id) => !existing.has(id));
  if (unknown.length > 0) {
    throw new InvalidReferenceError(
      `В linkedRecipes има id, което не е на наша рецепта: ${unknown.join(', ')}. Вземи id-то със search_recipes, а нова свързана рецепта първо запиши отделно.`,
    );
  }
}

/** The product of each line by its name, with the declared ones that were missing created. */
async function namedIngredients(
  tx: DbExecutor,
  lines: readonly NamedLine[],
  declared: readonly CreateIngredient[],
): Promise<{
  ingredientOf: (line: NamedLine) => Ingredient;
  newIngredients: Ingredient[];
}> {
  const { byName, unknown } = await findNamedIngredients(
    tx,
    lines.map(({ name }) => name),
  );
  const declaredByName = new Map(
    declared.map((ingredient) => [
      normalizeIngredientName(ingredient.name),
      ingredient,
    ]),
  );
  const undeclared = unknown.filter(
    ({ name }) => !declaredByName.has(normalizeIngredientName(name)),
  );
  if (undeclared.length > 0) {
    throw new InvalidReferenceError(
      `Няма такива продукти в списъка ни, затова нищо не е записано. Подай точното име, ако продуктът е същият (всички са в list_ingredients), или го обяви в newIngredients, ако наистина е нов:\n${unknownIngredientLines(undeclared)}`,
    );
  }
  const named = new Set(lines.map(({ name }) => normalizeIngredientName(name)));
  const unused = [...declaredByName.keys()].filter((name) => !named.has(name));
  if (unused.length > 0) {
    throw new InvalidReferenceError(
      `В newIngredients има продукт, който не е в нито един ред на ingredients: ${quoted(unused)}. Нищо не е записано: добави реда или махни продукта.`,
    );
  }

  const newIngredients: Ingredient[] = [];
  for (const { name } of unknown) {
    const canonical = normalizeIngredientName(name);
    const ingredient = declaredByName.get(canonical);
    if (ingredient) {
      const created = await createIngredient(tx, ingredient);
      byName.set(canonical, created);
      newIngredients.push(created);
    }
  }
  return {
    newIngredients,
    ingredientOf: ({ name }) => {
      const ingredient = byName.get(normalizeIngredientName(name));
      if (!ingredient) {
        throw new Error('a line without its ingredient');
      }
      return ingredient;
    },
  };
}

function quoted(names: readonly string[]): string {
  return names.map((name) => `„${name}“`).join(', ');
}
