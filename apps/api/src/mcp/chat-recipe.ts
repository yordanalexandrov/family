import {
  COMPONENT_NAME_MAX,
  type Ingredient,
  type Recipe,
  type RecipeComponent,
  type RecipeLine,
} from '@family/shared';

/**
 * A recipe as the external chat reads it, in the shape it writes one: ingredients by name and lines that point at their
 * component by name, so what it read can be sent back. `null` is what the recipe does not have. `id`, `updatedAt`,
 * `archived` and `rating` are only read; the source it was imported from (GLOSSARY: Източник на рецепта) is left out.
 */
export function chatRecipe(recipe: Recipe) {
  const components = distinctNames(recipe.components);
  return {
    id: recipe.id,
    updatedAt: recipe.updatedAt,
    archived: recipe.archivedAt !== null,
    rating: recipe.rating,
    title: recipe.title,
    kind: recipe.kind,
    servings: recipe.servings,
    yieldText: recipe.yieldText,
    tips: recipe.tips,
    prepMinutes: recipe.prepMinutes ?? null,
    tags: recipe.tags,
    appliance: recipe.appliance ?? null,
    sourceUrl: recipe.sourceUrl ?? null,
    nutritionPer100g: recipe.nutritionPer100g ?? null,
    preparation: recipe.preparation,
    components,
    ingredients: recipe.ingredients.map((line) => chatLine(line, components)),
    steps: recipe.steps,
    linkedRecipes: recipe.linkedRecipes.map(
      ({ id, title, kind, archivedAt }) => ({
        id,
        title,
        kind,
        archived: archivedAt !== null,
      }),
    ),
  };
}

/** The answer of a tool that wrote a recipe: enough to change or link it next, and the products created with it. */
export function writtenRecipe({
  recipe: { id, updatedAt, title, kind, tags },
  newIngredients,
}: {
  recipe: Recipe;
  newIngredients: readonly Ingredient[];
}) {
  return {
    recipe: { id, updatedAt, title, kind, tags },
    newIngredients: newIngredients.map(({ name, unit, aisle }) => ({
      name,
      unit,
      aisle,
    })),
  };
}

export type ChatRecipe = ReturnType<typeof chatRecipe>;

function chatLine(
  { ingredient, quantity, unit, note, component }: RecipeLine,
  components: readonly RecipeComponent[],
) {
  return {
    name: ingredient.name,
    quantity,
    unit,
    note,
    component:
      component === null ? null : (components[component]?.name ?? null),
  };
}

/** The form allows two components with one name; a line points at its component by name, so the second is „Крем (2)“. */
function distinctNames(
  components: readonly RecipeComponent[],
): RecipeComponent[] {
  const taken = new Set<string>();
  return components.map((component) => {
    let { name } = component;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = `${component.name.slice(0, COMPONENT_NAME_MAX - suffix.length)}${suffix}`;
    }
    taken.add(name.toLowerCase());
    return { ...component, name };
  });
}
