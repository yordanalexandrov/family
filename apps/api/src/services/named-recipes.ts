import {
  type Appliance,
  type CreateIngredient,
  type Ingredient,
  normalizeIngredientName,
  type Recipe,
  type RecipeInput,
  type RecipeKind,
  type RecipeStep,
  type Unit,
} from '@family/shared';
import type { Db, DbExecutor } from '../db/client.js';
import {
  holdApplianceByName,
  listEnabledApplianceNames,
} from '../db/repositories/appliances.js';
import {
  findSameRecipes,
  lockRecipeCreation,
  type SameRecipe,
} from '../db/repositories/recipe-imports.js';
import {
  existingRecipeIds,
  type ResolvedRecipeInput,
} from '../db/repositories/recipes.js';
import { existingStepPhotoIds } from '../db/repositories/step-photos.js';
import { ConflictError, InvalidReferenceError } from './errors.js';
import {
  findNamedIngredients,
  unknownIngredientLines,
} from './ingredient-names.js';
import { createIngredient } from './ingredients.js';
import { addRecipe, getLockedRecipe, saveRecipe } from './recipes.js';
import { stepPhotoIds } from './step-photos.js';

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
    await lockRecipeCreation(tx);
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

/**
 * Changes the given fields of a recipe for the external chat, in one transaction with its row locked; `null` takes a
 * field away and a field left out stays as it is stored. `updatedAt` is the version the chat read: any other is a
 * `ConflictError`. A photo of a step goes only when it is in `removePhotoIds`. `previous` is the recipe before the
 * change, kept nowhere else (ADR-0017).
 */
export function updateNamedRecipe(
  db: Db,
  id: string,
  change: Partial<NamedRecipe>,
  {
    updatedAt,
    newIngredients: declared,
    removePhotoIds,
  }: {
    updatedAt: string;
    newIngredients: CreateIngredient[];
    removePhotoIds: string[];
  },
): Promise<{
  previous: Recipe;
  recipe: Recipe;
  newIngredients: Ingredient[];
}> {
  return db.transaction(async (tx) => {
    // The appliance before the recipe, the order in which deleting one locks them; the other way they could deadlock.
    const held = change.appliance
      ? await holdApplianceByName(tx, change.appliance)
      : undefined;
    const previous = await getLockedRecipe(tx, id);
    // Both to the millisecond: `previous.updatedAt` has lost the microseconds that archiving stores.
    if (Date.parse(updatedAt) !== Date.parse(previous.updatedAt)) {
      throw new ConflictError(
        'Рецептата е променена, след като си я прочел, затова нищо не е записано. Прочети я пак с get_recipe, покажи на човека разликата спрямо новата версия и след „да“ извикай пак с новия updatedAt.',
      );
    }
    if (
      Object.keys(change).length + declared.length + removePhotoIds.length ===
      0
    ) {
      throw new InvalidReferenceError(
        'Няма подадено поле за промяна. Подай поне едно поле на рецептата или removePhotoIds.',
      );
    }
    const steps = await changedSteps(
      tx,
      previous.steps,
      change.steps,
      removePhotoIds,
    );
    const lines = await changedLines(tx, previous, change, declared);
    const recipe = await saveRecipe(tx, id, {
      title: change.title ?? previous.title,
      kind: change.kind ?? previous.kind,
      servings: change.servings ?? previous.servings,
      tags: change.tags ?? previous.tags,
      preparation: change.preparation ?? previous.preparation,
      steps,
      prepMinutes: changed(change.prepMinutes, previous.prepMinutes),
      sourceUrl: changed(change.sourceUrl, previous.sourceUrl),
      nutritionPer100g: changed(
        change.nutritionPer100g,
        previous.nutritionPer100g,
      ),
      applianceId: await changedApplianceId(
        tx,
        previous.appliance,
        change.appliance,
        held,
      ),
      components: lines.components,
      ingredients: lines.ingredients,
      // Left out, the registry keeps these itself, and the source of the import with them.
      yieldText: change.yieldText,
      tips: change.tips,
      linkedRecipes: await changedLinks(tx, change.linkedRecipes),
    });
    return { previous, recipe, newIngredients: lines.newIngredients };
  });
}

/** An optional field after the change: `null` takes it away, left out it stays. */
function changed<T>(
  given: T | null | undefined,
  stored: T | undefined,
): T | undefined {
  return given === undefined ? stored : (given ?? undefined);
}

/** The links of the change, all in the registry; left out, the recipe keeps its own. */
async function changedLinks(
  tx: DbExecutor,
  linked: NamedRecipe['linkedRecipes'],
): Promise<NamedRecipe['linkedRecipes']> {
  await checkLinkedRecipes(tx, linked ?? []);
  return linked;
}

/**
 * A recipe keeps the appliance it has, given or left out (`undefined`), also one that is turned off; a new one is
 * enabled.
 */
async function changedApplianceId(
  tx: DbExecutor,
  stored: string | undefined,
  given: string | null | undefined,
  held: Appliance | undefined,
): Promise<string | null | undefined> {
  if (given === undefined || given === null) {
    return given;
  }
  return held !== undefined && held.name === stored
    ? held.id
    : enabledApplianceId(tx, given, held);
}

/** The lines and components after the change: both given, or both as they are stored. */
async function changedLines(
  tx: DbExecutor,
  previous: Recipe,
  { components, ingredients }: Partial<NamedRecipe>,
  declared: readonly CreateIngredient[],
): Promise<
  Pick<RecipeInput, 'components' | 'ingredients'> & {
    newIngredients: Ingredient[];
  }
> {
  if (components && ingredients) {
    const resolved = await resolveLines(
      tx,
      { components, ingredients },
      declared,
    );
    return { components, ...resolved };
  }
  if (components || ingredients) {
    throw new InvalidReferenceError(
      'Продуктите и компонентите се сменят заедно: подай целите списъци ingredients и components, както са в get_recipe, с промяната в тях. Без компоненти е components: [].',
    );
  }
  if (declared.length > 0) {
    throw new InvalidReferenceError(
      `В newIngredients има продукти (${quoted(declared.map(({ name }) => name))}), но ingredients не е подаден. Подай целите ingredients и components с новия ред или махни newIngredients.`,
    );
  }
  return {
    components: previous.components,
    ingredients: previous.ingredients,
    newIngredients: [],
  };
}

/**
 * The steps after the change: the `given` ones, or the stored ones without the photos in `removed`. A photo (GLOSSARY:
 * Снимка на стъпка) that new steps lose without naming it is refused with the step it was on.
 */
async function changedSteps(
  tx: DbExecutor,
  stored: RecipeStep[],
  given: RecipeStep[] | undefined,
  removed: readonly string[],
): Promise<RecipeStep[]> {
  const own = stepPhotoIds(stored);
  const notOwn = removed.filter((id) => !own.includes(id));
  if (notOwn.length > 0) {
    throw new InvalidReferenceError(
      `В removePhotoIds има снимка, която не е на рецептата: ${notOwn.join(', ')}. Вземи photoId от стъпките в get_recipe.`,
    );
  }
  const steps =
    given ??
    stored.map((step) =>
      step.photoId && removed.includes(step.photoId)
        ? { text: step.text }
        : step,
    );

  const kept = stepPhotoIds(steps);
  const both = removed.filter((id) => kept.includes(id));
  if (both.length > 0) {
    throw new InvalidReferenceError(
      `Снимка е и в steps, и в removePhotoIds: ${both.join(', ')}. Остави я само на едното място.`,
    );
  }
  const lost = stored.flatMap(({ text, photoId }, index) =>
    photoId && !kept.includes(photoId) && !removed.includes(photoId)
      ? [`- photoId ${photoId} от стъпка ${index + 1}: „${text}“`]
      : [],
  );
  if (lost.length > 0) {
    throw new InvalidReferenceError(
      `В новите steps липсват снимки, които рецептата има, затова нищо не е записано:\n${lost.join('\n')}\nСложи всеки photoId на стъпката, за която е, или го подай в removePhotoIds, ако човекът иска снимката да се махне.`,
    );
  }
  // A photo that is not on the recipe now may be one that was removed and comes back with the previous version.
  const added = kept.filter((id) => !own.includes(id));
  const existing = await existingStepPhotoIds(tx, added);
  const unknown = added.filter((id) => !existing.has(id));
  if (unknown.length > 0) {
    throw new InvalidReferenceError(
      `В steps има photoId, който не е на наша снимка: ${unknown.join(', ')}. Махни го; нова снимка се качва само от приложението.`,
    );
  }
  return steps;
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
async function resolveNamedRecipe(
  tx: DbExecutor,
  recipe: NamedRecipe,
  declared: readonly CreateIngredient[],
): Promise<{ input: ResolvedRecipeInput; newIngredients: Ingredient[] }> {
  const { appliance, ...named } = recipe;
  const applianceId = appliance
    ? await enabledApplianceId(
        tx,
        appliance,
        await holdApplianceByName(tx, appliance),
      )
    : null;
  await checkLinkedRecipes(tx, recipe.linkedRecipes ?? []);
  const { ingredients, newIngredients } = await resolveLines(
    tx,
    recipe,
    declared,
  );
  return {
    input: {
      ...named,
      prepMinutes: recipe.prepMinutes ?? undefined,
      applianceId,
      sourceUrl: recipe.sourceUrl ?? undefined,
      nutritionPer100g: recipe.nutritionPer100g ?? undefined,
      ingredients,
    },
    newIngredients,
  };
}

/** The lines as the registry stores them, for the components next to them, with the declared products created. */
async function resolveLines(
  tx: DbExecutor,
  recipe: Pick<NamedRecipe, 'components' | 'ingredients'>,
  declared: readonly CreateIngredient[],
): Promise<{
  ingredients: RecipeInput['ingredients'];
  newIngredients: Ingredient[];
}> {
  const componentOf = componentIndexes(recipe);
  const { ingredientOf, newIngredients } = await namedIngredients(
    tx,
    recipe.ingredients,
    declared,
  );
  return {
    ingredients: recipe.ingredients.map((line) => ({
      ingredientId: ingredientOf(line).id,
      quantity: line.quantity,
      unit: line.unit,
      note: line.note || undefined,
      component: componentOf(line),
    })),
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

/**
 * The id of an enabled appliance (GLOSSARY: Уред); `held` is the one called `name`, locked by the caller. Any other is refused with those it has.
 */
async function enabledApplianceId(
  tx: DbExecutor,
  name: string,
  held: Appliance | undefined,
): Promise<string> {
  if (!held?.enabled) {
    const enabled = await listEnabledApplianceNames(tx);
    throw new InvalidReferenceError(
      `Няма включен уред „${name}“. ${
        enabled.length === 0
          ? 'Няма нито един включен: подай appliance: null.'
          : `Подай точно едно от тези имена, или null, ако рецептата не е за уред:\n${enabled.map((other) => `- ${other}`).join('\n')}`
      }`,
    );
  }
  return held.id;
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
