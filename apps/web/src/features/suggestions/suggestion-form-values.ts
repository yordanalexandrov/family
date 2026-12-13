import {
  displaySourceUrl,
  type ImportPart,
  type ImportPayload,
  type Ingredient,
  type SuggestionPayload,
} from '@family/shared';
import { preparationToValues } from '../preparation/preparation-values';
import {
  componentsToValues,
  emptyIngredientRow,
  emptyRecipeFormValues,
  lineComponent,
  nutritionToValues,
  type RecipeFormValues,
} from '../recipes/recipe-form-values';

/**
 * Началните стойности на `RecipeForm` от предложение. `resolved` е продуктът от регистъра по име на реда
 * (точно съвпадение); ред без него остава неразрешен и откроен като нов продукт. Подготовката и компонентите идват във
 * формата, за да се поправят.
 */
export function suggestionToFormValues(
  suggestion: SuggestionPayload,
  resolved: ReadonlyMap<string, Ingredient>,
): RecipeFormValues {
  const components = componentsToValues(suggestion.components);
  return {
    ...emptyRecipeFormValues(),
    title: suggestion.title,
    servings: String(suggestion.servings),
    prepMinutes: String(suggestion.prepMinutes),
    sourceUrl: displaySourceUrl(suggestion.sourceUrl),
    tags: [...suggestion.tags],
    appliance: suggestion.appliance ?? '',
    steps: suggestion.steps.map((step) => ({ ...step })),
    preparation: preparationToValues(suggestion.preparation),
    components,
    ingredients: suggestion.ingredients.map((line) => {
      const ingredient = line.isNew ? undefined : resolved.get(line.name);
      return emptyIngredientRow({
        ingredient: ingredient ?? null,
        query: ingredient?.name ?? line.name,
        quantity: line.quantity === null ? '' : String(line.quantity),
        unit: line.unit,
        ...(ingredient ? {} : { isNew: true }),
        ...lineComponent(components, line.component),
      });
    }),
    nutrition: nutritionToValues(suggestion.nutritionPer100g),
  };
}

/**
 * Началните стойности на `RecipeForm` от внасяне. Редът с `ingredientId` идва свързан с продукта от `linked`
 * (регистъра); редът с `newProduct` остава неразрешен, с предложеното име и форма „Нов продукт“, попълнена от него.
 * Бележката на реда (оригиналната единица) остава в рецептата, а видът, добивът, съветите, подготовката и компонентите
 * идват във формата, за да се поправят.
 */
export function importToFormValues(
  recipe: Omit<ImportPayload, 'assumptions' | 'parts'>,
  linked: readonly Ingredient[],
  sourceUrl: string | undefined,
): RecipeFormValues {
  const byId = new Map(linked.map((ingredient) => [ingredient.id, ingredient]));
  const components = componentsToValues(recipe.components);
  return {
    ...emptyRecipeFormValues(),
    title: recipe.title,
    kind: recipe.kind,
    servings: String(recipe.servings),
    yieldText: recipe.yieldText ?? '',
    tips: recipe.tips ?? '',
    prepMinutes: recipe.prepMinutes === null ? '' : String(recipe.prepMinutes),
    sourceUrl: displaySourceUrl(sourceUrl ?? ''),
    tags: [...recipe.tags],
    steps: recipe.steps.map((step) => ({ ...step })),
    preparation: preparationToValues(recipe.preparation),
    components,
    ingredients: recipe.ingredients.map((line) => {
      const ingredient =
        line.ingredientId === null ? undefined : byId.get(line.ingredientId);
      return emptyIngredientRow({
        ingredient: ingredient ?? null,
        query: ingredient?.name ?? line.newProduct?.name ?? '',
        quantity: line.quantity === null ? '' : String(line.quantity),
        unit: line.unit,
        ...(line.note === null ? {} : { note: line.note }),
        ...(line.newProduct
          ? { isNew: true, newProduct: line.newProduct }
          : {}),
        ...lineComponent(components, line.component),
      });
    }),
    nutrition: nutritionToValues(recipe.nutritionPer100g),
  };
}

/** Началните стойности на `RecipeForm` от отделена част: като основната, но без тагове, компоненти и свой източник. */
export function partToFormValues(
  part: ImportPart,
  linked: readonly Ingredient[],
): RecipeFormValues {
  return importToFormValues(
    {
      ...part,
      tags: [],
      components: [],
      ingredients: part.ingredients.map((line) => ({
        ...line,
        component: null,
      })),
    },
    linked,
    undefined,
  );
}
