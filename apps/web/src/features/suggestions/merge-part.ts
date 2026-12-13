import {
  COMPONENT_NAME_MAX,
  COMPONENTS_MAX,
  PREPARATION_MAX,
  preparationSchema,
  scaleQuantity,
} from '@family/shared';
import {
  emptyPreparationItem,
  type PreparationItemValues,
  preparationValuesLabel,
  valuesToPreparation,
} from '../preparation/preparation-values';
import {
  type ComponentValues,
  componentErrors,
  type FormPreparationItem,
  type FromPart,
  type IngredientRowValues,
  parseNumber,
  type RecipeFormValues,
} from '../recipes/recipe-form-values';
import { type PartReview, partTitle } from './part-review';

/** Частта, която се влива: полетата ѝ, както са редактирани. */
export type PartToMerge = Pick<PartReview, 'id' | 'values' | 'suggested'>;

/** Слетите полета или защо частта не се събира в рецептата; тогава нищо не се слива и нищо не се губи. */
export type MergeResult =
  | { ok: true; values: RecipeFormValues }
  | { ok: false; reason: string };

/**
 * „Остави в рецептата“: стъпките на частта идват преди тези на основната, подготовката ѝ се добавя, а продуктите ѝ стават
 * главни редове при еднакви порции и компонент (GLOSSARY: Компонент) при различни. Без място за компонент се мащабират до
 * порциите на основната. Дошлото от частта носи `partId`, за да го намери `unmergePart`.
 */
export function mergePart(
  main: RecipeFormValues,
  part: PartToMerge,
): MergeResult {
  const { id, values } = part;
  const title = partTitle(part);
  if (!hasServings(main.servings)) {
    return { ok: false, reason: 'Първо попълни порциите на рецептата.' };
  }

  const own = new Set(values.components.map(({ key }) => key));
  const components = [...main.components];
  const ingredients = [...main.ingredients];
  // Частта е партида със своите порции, също като компонентите, добавени в нея при редакция.
  const batches: { component: ComponentValues; rows: IngredientRowValues[] }[] =
    [
      {
        component: {
          key: `part-${id}`,
          name: title,
          servings: values.servings,
        },
        rows: values.ingredients.filter(
          ({ component }) => component === undefined || !own.has(component),
        ),
      },
      ...values.components.map((component) => ({
        component,
        rows: values.ingredients.filter(
          (row) => row.component === component.key,
        ),
      })),
    ];
  for (const { component, rows } of batches) {
    if (!hasServings(component.servings)) {
      return {
        ok: false,
        reason: `Първо попълни порциите на „${component.name.trim() || title}“.`,
      };
    }
    const from = parseNumber(component.servings) ?? 1;
    const to = parseNumber(main.servings) ?? 1;
    const ownBatch = from !== to && components.length < COMPONENTS_MAX;
    if (rows.length === 0) {
      continue;
    }
    if (ownBatch) {
      if (componentErrors(component).name !== undefined) {
        return {
          ok: false,
          reason:
            component.name.trim() === ''
              ? `Първо въведи име на компонента в „${title}“.`
              : `Името „${component.name.trim()}“ става име на компонент, а то е до ${COMPONENT_NAME_MAX} знака. Съкрати го.`,
        };
      }
      components.push({ ...component, partId: id });
    }
    ingredients.push(
      ...rows.map((row) => ({
        ...(ownBatch ? row : scaled(row, from, to)),
        partId: id,
        component: ownBatch ? component.key : undefined,
      })),
    );
  }

  if (
    !preparationSchema.safeParse(valuesToPreparation(values.preparation))
      .success
  ) {
    return { ok: false, reason: `Първо поправи подготовката на „${title}“.` };
  }
  const preparation = [
    ...main.preparation,
    ...addedPreparation(main, values.preparation).map((item) => ({
      ...item,
      partId: id,
    })),
  ];
  const over = preparation.length - PREPARATION_MAX;
  if (over > 0) {
    return {
      ok: false,
      reason: `Подготовката става ${preparation.length} неща, а може най-много ${PREPARATION_MAX}. Махни ${over} от рецептата или от „${title}“.`,
    };
  }

  // След стъпките на вече слетите части, но преди първата на основната.
  const firstOwn = main.steps.findIndex(({ partId }) => partId === undefined);
  const at = firstOwn === -1 ? main.steps.length : firstOwn;
  return {
    ok: true,
    values: {
      ...main,
      steps: [
        ...main.steps.slice(0, at),
        ...values.steps.map((step) => ({ ...step, partId: id })),
        ...main.steps.slice(at),
      ],
      preparation,
      components,
      ingredients,
    },
  };
}

/**
 * Връща „Остави в рецептата“: маха редовете, стъпките, подготовката и компонентите, дошли от частта, дори редактирани или
 * разместени. Ред на основната, преместен в компонент на частта, остава като главен. Ако рецептата остане без фурна, фурната
 * на друга слята част, станала текст, пак е фурна (`withOvenBack`).
 */
export function unmergePart(
  main: RecipeFormValues,
  partId: string,
): RecipeFormValues {
  const notFromPart = (item: FromPart) => item.partId !== partId;
  const removed = new Set(
    main.components.filter((item) => !notFromPart(item)).map(({ key }) => key),
  );
  return {
    ...main,
    steps: main.steps.filter(notFromPart),
    preparation: withOvenBack(main.preparation.filter(notFromPart)),
    components: main.components.filter(notFromPart),
    ingredients: main.ingredients
      .filter(notFromPart)
      .map((row) =>
        row.component !== undefined && removed.has(row.component)
          ? { ...row, component: undefined }
          : row,
      ),
  };
}

function hasServings(servings: string): boolean {
  return (
    componentErrors({ key: '', name: '-', servings }).servings === undefined
  );
}

/** Редът, преизчислен от порциите на частта за тези на основната; без четимо количество остава, както е. */
function scaled(
  row: IngredientRowValues,
  from: number,
  to: number,
): IngredientRowValues {
  const quantity = parseNumber(row.quantity);
  if (from === to || quantity === undefined || Number.isNaN(quantity)) {
    return row;
  }
  const amount = scaleQuantity({ quantity, unit: row.unit }, from, to);
  return { ...row, quantity: String(amount.quantity), unit: amount.unit };
}

/**
 * Подготовката на частта за рецепта, която може вече да има фурна: рецептата има само една, затова същата фурна на
 * основната стига, а друга става текст. Фурна, дошла от друга част, може да си отиде с нея и затова не стига.
 */
function addedPreparation(
  main: RecipeFormValues,
  items: readonly PreparationItemValues[],
): FormPreparationItem[] {
  const taken = main.preparation.find(({ kind }) => kind === 'oven');
  return items.flatMap((item): FormPreparationItem[] => {
    if (item.kind === null) {
      return [];
    }
    if (item.kind !== 'oven' || !taken) {
      return [item];
    }
    return taken.partId === undefined &&
      preparationValuesLabel(taken) === preparationValuesLabel(item)
      ? []
      : [
          {
            ...emptyPreparationItem(),
            kind: 'other',
            text: ovenText(item),
            ovenAsText: item,
          },
        ];
  });
}

/** Фурната на част като текст, когато рецептата вече има фурна: „фурна 200° · с вентилатор“. */
function ovenText(oven: PreparationItemValues): string {
  return `фурна ${preparationValuesLabel(oven)}`;
}

/** Подготовка без фурна: първата, станала текст (`addedPreparation`) и нередактирана оттогава, пак е фурна, на мястото си. */
function withOvenBack(items: FormPreparationItem[]): FormPreparationItem[] {
  if (items.some(({ kind }) => kind === 'oven')) {
    return items;
  }
  const index = items.findIndex(
    ({ ovenAsText, kind, text, minutesBefore }) =>
      ovenAsText !== undefined &&
      kind === 'other' &&
      text === ovenText(ovenAsText) &&
      minutesBefore === null,
  );
  return items.map((item, at) =>
    at === index && item.ovenAsText
      ? { ...item.ovenAsText, partId: item.partId }
      : item,
  );
}
