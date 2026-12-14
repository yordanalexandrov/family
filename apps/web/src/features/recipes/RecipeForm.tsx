import {
  COMPONENTS_MAX,
  type Ingredient,
  linesByComponent,
  type Preparation,
  RECIPE_KIND_LABELS_BG,
  type RecipeInput,
  type RecipeStep,
  recipeKindSchema,
  type Tag,
  tagSchema,
  tagsOfKind,
} from '@family/shared';
import {
  type Dispatch,
  type FormEvent,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Action, ActionBar } from '../../components/ActionBar';
import { ErrorBox } from '../../components/ErrorBox';
import { Field } from '../../components/Field';
import { move } from '../../lib/move';
import { applianceShortName, useAppliances } from '../appliances/queries';
import { PreparationField } from '../preparation/PreparationField';
import { preparationToValues } from '../preparation/preparation-values';
import { StepPhotoImage } from '../step-photos/StepPhotoThumbnail';
import { ComponentSheet } from './ComponentSheet';
import { componentHeading, componentName } from './format';
import { IngredientLineSheet } from './IngredientLineSheet';
import { LinkedRecipesField } from './LinkedRecipesField';
import { SourcePhotoThumbnails } from './RecipeSource';
import {
  type ComponentValues,
  emptyIngredientRow,
  emptyRecipeFormValues,
  hasNutrition,
  type IngredientRowValues,
  ingredientLineName,
  ingredientLineText,
  ingredientRowErrors,
  linkNewProduct,
  newRowKey,
  type RecipeFormErrors,
  type RecipeFormValues,
  selectedProduct,
  toRecipeInput,
  unresolvedRows,
  waitingText,
} from './recipe-form-values';
import { StepSheet } from './StepSheet';
import { TagChips } from './TagChips';
import './recipes.css';

/**
 * GLOSSARY: Източник на рецепта. Част от източника под линка, само за четене: „Махни“ я маха при запис, а „Върни“
 * отменя махането преди записа.
 */
function RemovableSource({
  children,
  removeLabel,
  removedText,
  removed,
  onRemovedChange,
}: {
  children: ReactNode;
  /** Достъпното име на „Махни“ („Махни текста на източника“). */
  removeLabel: string;
  /** Текстът на мястото на частта, докато е махната („… ще се махне при запис.“). */
  removedText: string;
  removed: boolean;
  onRemovedChange: (removed: boolean) => void;
}) {
  if (removed) {
    return (
      <p className="recipe-form__source recipe-form__hint">
        {removedText}{' '}
        <button
          type="button"
          className="button button--quiet"
          onClick={() => onRemovedChange(false)}
        >
          Върни
        </button>
      </p>
    );
  }
  return (
    <div className="recipe-form__source">
      {children}
      <button
        type="button"
        className="button button--quiet"
        aria-label={removeLabel}
        onClick={() => onRemovedChange(true)}
      >
        Махни
      </button>
    </div>
  );
}

interface RemovableProps {
  removed: boolean;
  onRemovedChange: (removed: boolean) => void;
}

/** Поставеният текст на източника: свит, отваря се за четене. */
function SourceTextField({
  text,
  ...removable
}: RemovableProps & { text: string }) {
  return (
    <RemovableSource
      removeLabel="Махни текста на източника"
      removedText="Текстът на източника ще се махне при запис."
      {...removable}
    >
      <details className="recipe-form__more recipe-form__source-text">
        <summary className="recipe-form__more-summary">
          Текст на източника
        </summary>
        <blockquote className="recipe-source__text">{text}</blockquote>
      </details>
    </RemovableSource>
  );
}

/** Миниатюрите на снимките на източника: докосване ги отваря на цял екран. */
function SourcePhotosField({
  photos,
  ...removable
}: RemovableProps & { photos: readonly string[] }) {
  return (
    <RemovableSource
      removeLabel="Махни снимките на източника"
      removedText="Снимките на източника ще се махнат при запис."
      {...removable}
    >
      <SourcePhotoThumbnails photos={photos} />
    </RemovableSource>
  );
}

export interface RecipeFormProps {
  /** Начални стойности: празна рецепта по подразбиране, `recipeToFormValues(recipe)` за редакция. */
  initialValues?: RecipeFormValues;
  /** Стойностите са у родителя (преглед на предложение): той ги чете и сменя отвън; `initialValues` не се ползва. */
  controlled?: {
    values: RecipeFormValues;
    onChange: Dispatch<SetStateAction<RecipeFormValues>>;
  };
  /** Рецептата, която се редактира: „Върви с“ не я предлага към самата нея. */
  recipeId?: string;
  /**
   * Вика се само с валиден `RecipeInput` (по `recipeInputSchema`). Без него формата е без лентата с действия: стойностите
   * са у родителя и записът е негов (отделена част в лист, докато лентата на екрана е на основната).
   */
  onSubmit?: (input: RecipeInput) => void;
  submitLabel?: string;
  isSubmitting?: boolean;
  /** Грешка от записа (api), показва се над бутоните. */
  submitError?: unknown;
  onCancel?: () => void;
  /**
   * Одобрение на предложение: редовете без продукт чакат свързване в листа на реда; лентата казва колко са, а
   * основното действие отваря листа на първия, вместо да праща.
   */
  requireResolvedIngredients?: boolean;
  /** Още тихи действия в лентата преди „Откажи“, напр. „Отхвърли“ при преглед. */
  extraActions?: readonly Action[];
  /** Основното действие на лентата на мястото на записа, напр. „Отвори“ при рецепта със същото заглавие. */
  primaryAction?: Action | undefined;
  /** Съобщение в лентата, докато нещо извън формата спира записа, напр. непълна отделена част. */
  blocked?: ReactNode;
  /** Предложеният нов продукт `name` е създаден или свързан с `ingredient` тук, напр. за другите форми на прегледа. */
  onNewProductLinked?: (name: string, ingredient: Ingredient) => void;
  /** Отваря се с отбелязани грешки, напр. частта, която спря одобрението. */
  showErrors?: boolean;
  /** Без „Източник (линк)“: отделената част взима източника на основната. */
  withoutSource?: boolean;
  /**
   * AI действията под заглавието „Стъпки“, напр. „✨ Подобри рецептата“ и „✏️ Поправи с AI“ в редакцията; като функция
   * получава полетата, както са сега (напр. „✏️ Поправи с AI“ при преглед праща незаписаната форма).
   */
  aiActions?: ReactNode | ((values: RecipeFormValues) => ReactNode);
  /**
   * Прието подобрение (GLOSSARY: Подобряване на рецепта) или поправка (GLOSSARY: Поправка на рецепта): заменя стъпките и
   * подготовката, попълва времето, ако го има, а поправката — и порциите и продуктите, веднъж за всеки нов `key`;
   * другите полета, и незапазените промени в тях, остават. Рецептата се променя при „Запази“.
   */
  aiReplacement?: AiReplacement | undefined;
  /**
   * Съдържание под полетата и над лентата с действията, напр. отделените части при преглед на внасяне. Извън `<form>`
   * е, затова може да носи своя форма.
   */
  children?: ReactNode;
}

/**
 * Каквото прието подобрение или поправка слага във формата наведнъж: стъпките и подготовката, и времето, порциите и
 * продуктите, ако ги има.
 */
export interface AiReplacement {
  /** Нов номер = ново подобрение за прилагане. */
  key: number;
  steps: RecipeStep[];
  /** Цялата подготовка: заменя сегашната, и `[]` я маха; `undefined` (подобрение отпреди подготовката) не я пипа. */
  preparation?: Preparation | undefined;
  prepMinutes?: number | undefined;
  /** Порциите от поправка; `undefined` не ги пипа. */
  servings?: number | undefined;
  /** Всички продукти от поправка (новите неразрешени, за свързване); `undefined` не ги пипа. */
  ingredients?: IngredientRowValues[] | undefined;
  /** Всички компоненти от поправка, с които са редовете ѝ (GLOSSARY: Компонент); `undefined` не ги пипа. */
  components?: ComponentValues[] | undefined;
}

function isNutritionPath(path: string): boolean {
  return path.startsWith('nutritionPer100g.');
}

const INGREDIENT_ID_PATH = /^ingredients\.\d+\.ingredientId$/;

const NUTRITION_FIELDS = [
  ['kcal', 'Енергия (kcal)'],
  ['proteinG', 'Белтъчини (г)'],
  ['fatG', 'Мазнини (г)'],
  ['carbsG', 'Въглехидрати (г)'],
] as const;

/** Стъпката с нова снимка или без снимка (`undefined`), без празно поле `photoId`. */
function withPhoto(step: RecipeStep, photoId: string | undefined): RecipeStep {
  const { photoId: _old, ...rest } = step;
  return photoId === undefined ? rest : { ...rest, photoId };
}

/**
 * Грешките по редове на списък (`steps.<n>`, `ingredients.<n>.<поле>`) са по индекс: след местене или махане минават
 * под новия индекс на реда си (`undefined` = редът го няма). Другите грешки остават.
 */
function reindexErrors(
  errors: RecipeFormErrors,
  list: 'steps' | 'ingredients' | 'preparation' | 'components',
  newIndex: (index: number) => number | undefined,
): RecipeFormErrors {
  const pattern = new RegExp(`^${list}\\.(\\d+)(\\..+)?$`);
  const next: RecipeFormErrors = {};
  for (const [path, message] of Object.entries(errors)) {
    const match = pattern.exec(path);
    if (!match) {
      next[path] = message;
      continue;
    }
    const index = newIndex(Number(match[1]));
    if (index !== undefined) {
      next[`${list}.${index}${match[2] ?? ''}`] = message;
    }
  }
  return next;
}

/** Отбелязаните грешки, чиито полета `values` още не поправят; нова грешка излиза чак при следващото „Запази“. */
function stillFailing(
  flagged: RecipeFormErrors,
  values: RecipeFormValues,
): RecipeFormErrors {
  if (Object.keys(flagged).length === 0) {
    return flagged;
  }
  const result = toRecipeInput(values);
  if (result.ok) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(flagged).filter(([path]) => path in result.errors),
  );
}

/** Грешките на подготовката без `preparation.` отпред; грешката на целия списък е под `''`. */
function preparationErrors(errors: RecipeFormErrors): RecipeFormErrors {
  return Object.fromEntries(
    Object.entries(errors).flatMap(([path, message]) =>
      path === 'preparation'
        ? [['', message]]
        : path.startsWith('preparation.')
          ? [[path.slice('preparation.'.length), message]]
          : [],
    ),
  );
}

/** Заглавието на компонента във формата: „Песто · за 5 порции“; порциите, както са написани, докато не са число. */
function componentTitle(component: ComponentValues): string {
  const name = componentName(component.name);
  const servings = Number(component.servings.trim());
  return Number.isInteger(servings) && servings >= 1
    ? componentHeading({ name, servings })
    : `${name} · за ${component.servings.trim() || '?'} порции`;
}

/** Новият индекс на ред след махането на `removed`. */
function afterRemoving(removed: number) {
  return (index: number) =>
    index === removed ? undefined : index > removed ? index - 1 : index;
}

/** Формата за нова рецепта и за редакция; без библиотека, валидация с `recipeInputSchema`. */
export function RecipeForm({
  initialValues,
  controlled,
  recipeId,
  onSubmit,
  submitLabel = 'Запази',
  isSubmitting = false,
  submitError,
  onCancel,
  requireResolvedIngredients = false,
  extraActions = [],
  primaryAction,
  blocked,
  onNewProductLinked,
  showErrors = false,
  withoutSource = false,
  aiActions,
  aiReplacement,
  children,
}: RecipeFormProps) {
  const [ownValues, setOwnValues] = useState<RecipeFormValues>(
    () => initialValues ?? emptyRecipeFormValues(),
  );
  const values = controlled?.values ?? ownValues;
  const setValues = controlled?.onChange ?? setOwnValues;
  const replacedKey = useRef(aiReplacement?.key);
  /** GLOSSARY: Добив. Порциите, за които е написан добивът: заредените или тези при последната му редакция. */
  const [yieldServings, setYieldServings] = useState(values.servings);
  /** Последната приета поправка е за други порции от тези на добива; редакцията на добива го нулира. */
  const [yieldOutdated, setYieldOutdated] = useState(false);
  // Ефект, а не при изобразяване: стойностите може да са на родителя. Преди да се види, значи без примигване.
  useLayoutEffect(() => {
    if (!aiReplacement || aiReplacement.key === replacedKey.current) {
      return;
    }
    replacedKey.current = aiReplacement.key;
    if (aiReplacement.servings !== undefined) {
      setYieldOutdated(
        values.yieldText.trim() !== '' &&
          aiReplacement.servings !== Number(yieldServings),
      );
    }
    setValues((current) => ({
      ...current,
      steps: aiReplacement.steps.map((step) => ({ ...step })),
      ...(aiReplacement.preparation === undefined
        ? {}
        : { preparation: preparationToValues(aiReplacement.preparation) }),
      ...(aiReplacement.prepMinutes === undefined
        ? {}
        : { prepMinutes: String(aiReplacement.prepMinutes) }),
      ...(aiReplacement.servings === undefined
        ? {}
        : { servings: String(aiReplacement.servings) }),
      ...(aiReplacement.ingredients === undefined
        ? {}
        : { ingredients: aiReplacement.ingredients }),
      ...(aiReplacement.components === undefined
        ? {}
        : { components: aiReplacement.components }),
    }));
  });
  /**
   * Грешките на клиентската проверка от последното „Запази“ (тази от сървъра е `submitError`); показват се само докато
   * полето им още не минава проверката.
   */
  const [flagged, setFlagged] = useState<RecipeFormErrors>(() => {
    const result = showErrors ? toRecipeInput(values) : undefined;
    return result && !result.ok ? result.errors : {};
  });
  const errors = useMemo(
    () => stillFailing(flagged, values),
    [flagged, values],
  );
  const appliances = useAppliances();
  // Всички уреди, и изключените. Избраният остава, докато списъкът се зарежда, и ако междувременно е преименуван или
  // махнат: api-то отказва записа с ясен текст, вместо рецептата мълчаливо да остане без уред.
  const applianceNames = appliances.data?.map((a) => a.name) ?? [];
  if (values.appliance !== '' && !applianceNames.includes(values.appliance)) {
    applianceNames.push(values.appliance);
  }
  /** Редът в отворения лист; `added` = нов ред от „Добави продукт“, който се маха, ако се затвори празен. */
  const [editing, setEditing] = useState<{
    key: string;
    added: boolean;
  } | null>(null);
  /** Стъпката в отворения лист; `added` = нова от „Добави стъпка“, която се маха, ако се затвори празна. */
  const [editingStep, setEditingStep] = useState<{
    index: number;
    added: boolean;
  } | null>(null);
  /** Компонентът в отворения лист; `added` = нов от „+ Компонент“, който остава само с „Добави“. */
  const [editingComponent, setEditingComponent] = useState<{
    key: string;
    added: boolean;
  } | null>(null);
  /** Хранителната стойност е разгъната отначало, ако рецептата идва с такава. */
  const [nutritionOpen] = useState(() => hasNutrition(values.nutrition));
  const nutritionRef = useRef<HTMLDetailsElement>(null);
  const errorIdPrefix = useId();
  const formId = useId();
  // Листът мести фокуса на „Готово“ при нов `onClose`; местенето сменя индекса, затова затварянето чете ref.
  const editingStepRef = useRef(editingStep);
  editingStepRef.current = editingStep;
  const stepsRef = useRef(values.steps);
  stepsRef.current = values.steps;
  const closeStep = useCallback(() => {
    const step = editingStepRef.current;
    if (step?.added && stepsRef.current[step.index]?.text.trim() === '') {
      const removed = step.index;
      setValues((current) => ({
        ...current,
        steps: current.steps.filter((_, index) => index !== removed),
      }));
      setFlagged((current) =>
        reindexErrors(current, 'steps', afterRemoving(removed)),
      );
    }
    setEditingStep(null);
  }, [setValues]);
  const closeEditing = useCallback(() => {
    if (editing?.added) {
      setValues((current) => ({
        ...current,
        ingredients: current.ingredients.filter(
          (row) =>
            row.key !== editing.key ||
            row.ingredient !== null ||
            row.query.trim() !== '' ||
            row.quantity.trim() !== '',
        ),
      }));
    }
    setEditing(null);
  }, [editing, setValues]);

  function set<K extends keyof RecipeFormValues>(
    key: K,
    value: RecipeFormValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  // Върне ли човекът порциите на добива, той пак е за тях.
  const yieldHint =
    yieldOutdated && Number(yieldServings) !== Number(values.servings)
      ? `Добивът е за старото количество (${yieldServings.trim() || '?'} порции). Провери го.`
      : undefined;

  function updateRowByKey(key: string, patch: Partial<IngredientRowValues>) {
    setValues((current) => ({
      ...current,
      ingredients: current.ingredients.map((row) =>
        row.key === key ? { ...row, ...patch } : row,
      ),
    }));
  }

  /**
   * Избран или създаден продукт за реда. Ако редът предлага нов продукт, свързва и другите несвързани редове със същото
   * предложение (напр. за блат и крем).
   */
  function selectProduct(row: IngredientRowValues, ingredient: Ingredient) {
    updateRowByKey(row.key, selectedProduct(row, ingredient));
    const name = row.newProduct?.name;
    if (name !== undefined) {
      setValues((current) => ({
        ...current,
        ingredients: linkNewProduct(current.ingredients, name, ingredient),
      }));
      onNewProductLinked?.(name, ingredient);
    }
  }

  function addIngredient() {
    const row = emptyIngredientRow();
    set('ingredients', [...values.ingredients, row]);
    setEditing({ key: row.key, added: true });
  }

  function removeIngredient(key: string) {
    const removed = values.ingredients.findIndex((row) => row.key === key);
    set(
      'ingredients',
      values.ingredients.filter((row) => row.key !== key),
    );
    setFlagged((current) =>
      reindexErrors(current, 'ingredients', afterRemoving(removed)),
    );
    setEditing(null);
  }

  function addComponent() {
    const component: ComponentValues = {
      key: newRowKey(),
      name: '',
      // Компонентът е за други порции от рецептата (GLOSSARY: Компонент): ги пише човекът.
      servings: '',
    };
    set('components', [...values.components, component]);
    setEditingComponent({ key: component.key, added: true });
  }

  function updateComponent(
    key: string,
    patch: Partial<Omit<ComponentValues, 'key'>>,
  ) {
    setValues((current) => ({
      ...current,
      components: current.components.map((component) =>
        component.key === key ? { ...component, ...patch } : component,
      ),
    }));
  }

  /** Махнатият компонент връща редовете си при главните. */
  function removeComponent(key: string) {
    const removed = values.components.findIndex(
      (component) => component.key === key,
    );
    setValues((current) => ({
      ...current,
      components: current.components.filter(
        (component) => component.key !== key,
      ),
      ingredients: current.ingredients.map((row) =>
        row.component === key ? { ...row, component: undefined } : row,
      ),
    }));
    setFlagged((current) =>
      reindexErrors(current, 'components', afterRemoving(removed)),
    );
    setEditingComponent(null);
  }

  /** Затварянето на нов компонент (без „Добави“) е отказ: той се маха. */
  function closeComponent() {
    if (editingComponent?.added) {
      removeComponent(editingComponent.key);
      return;
    }
    setEditingComponent(null);
  }

  function addStep() {
    set('steps', [...values.steps, { text: '' }]);
    setEditingStep({ index: values.steps.length, added: true });
  }

  function moveStep(from: number, to: number) {
    set('steps', move(values.steps, from, to));
    const order = move(
      values.steps.map((_, index) => index),
      from,
      to,
    );
    setFlagged((current) =>
      reindexErrors(current, 'steps', (index) => order.indexOf(index)),
    );
    setEditingStep((current) => current && { ...current, index: to });
  }

  function removeStep(index: number) {
    set(
      'steps',
      values.steps.filter((_, i) => i !== index),
    );
    setFlagged((current) =>
      reindexErrors(current, 'steps', afterRemoving(index)),
    );
    setEditingStep(null);
  }

  function toggleTag(tag: Tag) {
    set(
      'tags',
      values.tags.includes(tag)
        ? values.tags.filter((t) => t !== tag)
        : [...values.tags, tag],
    );
  }

  /** „Одобри“/„Запази“ в лентата и Enter в поле: и двете пращат формата. */
  function submit(event: FormEvent) {
    event.preventDefault();
    const [first] = waiting;
    if (first) {
      // Одобрението чака свързване: води към първия ред, който го спира.
      setEditing({ key: first.key, added: false });
      return;
    }
    const result = toRecipeInput(values);
    if (!result.ok) {
      setFlagged(result.errors);
      if (
        Object.keys(result.errors).some(isNutritionPath) &&
        nutritionRef.current
      ) {
        nutritionRef.current.open = true;
      }
      return;
    }
    setFlagged({});
    onSubmit?.(result.input);
  }

  const componentAt = new Map(
    values.components.map((component, index) => [component.key, index]),
  );
  const lines = linesByComponent(
    values.ingredients.map((row, index) => ({ row, index })),
    values.components.length,
    ({ row }) =>
      row.component === undefined ? null : componentAt.get(row.component),
  );
  /** Редовете на групата: тези, които искат действие, са отгоре, а записът пази реда на рецептата. */
  const ordered = (group: typeof lines.main) => [
    ...group.filter(({ row }) => row.ingredient === null),
    ...group.filter(({ row }) => row.ingredient !== null),
  ];
  const waiting = requireResolvedIngredients ? unresolvedRows(values) : [];
  // Несвързаните редове се свързват в листа си; полетата с грешки остават за алармата.
  const fieldAlert = Object.keys(errors).some(
    (path) => !requireResolvedIngredients || !INGREDIENT_ID_PATH.test(path),
  );
  const editingIndex = editing
    ? values.ingredients.findIndex((row) => row.key === editing.key)
    : -1;
  const editingRow = values.ingredients[editingIndex];
  const editingComponentIndex = editingComponent
    ? values.components.findIndex((c) => c.key === editingComponent.key)
    : -1;
  const editingComponentValues = values.components[editingComponentIndex];

  function ingredientLine({
    row,
    index,
  }: {
    row: IngredientRowValues;
    index: number;
  }) {
    const rowErrors = ingredientRowErrors(errors, index);
    const error =
      (row.ingredient === null ? rowErrors.ingredientId : undefined) ??
      rowErrors.quantity;
    const errorId = `${errorIdPrefix}-${row.key}-error`;
    const open = () => setEditing({ key: row.key, added: false });
    return (
      <li
        key={row.key}
        className={
          row.ingredient === null
            ? 'ingredient-line ingredient-line--unresolved'
            : 'ingredient-line'
        }
      >
        <button
          type="button"
          className="ingredient-line__open"
          aria-describedby={error === undefined ? undefined : errorId}
          onClick={open}
        >
          {ingredientLineText(row)}
        </button>
        {row.ingredient ? (
          <span
            className="ingredient-line__linked"
            role="img"
            aria-label="Свързан"
          >
            ✓
          </span>
        ) : (
          <button
            type="button"
            className="button ingredient-line__link"
            aria-label={`Свържи „${ingredientLineName(row)}“`}
            onClick={open}
          >
            Свържи
          </button>
        )}
        {error !== undefined && (
          <p className="field__error ingredient-line__error" id={errorId}>
            {error}
          </p>
        )}
      </li>
    );
  }

  return (
    <>
      <form id={formId} className="recipe-form" noValidate onSubmit={submit}>
        <fieldset className="recipe-form__section">
          <legend>Основни</legend>
          <Field label="Заглавие" error={errors.title}>
            {(props) => (
              <input
                {...props}
                className="field__input"
                value={values.title}
                onChange={(event) => set('title', event.target.value)}
              />
            )}
          </Field>
          <Field label="Вид" error={errors.kind}>
            {(props) => (
              <select
                {...props}
                className="field__input"
                value={values.kind}
                onChange={(event) =>
                  set('kind', recipeKindSchema.parse(event.target.value))
                }
              >
                {recipeKindSchema.options.map((kind) => (
                  <option key={kind} value={kind}>
                    {RECIPE_KIND_LABELS_BG[kind]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="recipe-form__row">
            <Field label="Порции" error={errors.servings}>
              {(props) => (
                <input
                  {...props}
                  className="field__input"
                  inputMode="numeric"
                  value={values.servings}
                  onChange={(event) => set('servings', event.target.value)}
                />
              )}
            </Field>
            <Field label="Време (мин)" error={errors.prepMinutes}>
              {(props) => (
                <input
                  {...props}
                  className="field__input"
                  inputMode="numeric"
                  value={values.prepMinutes}
                  onChange={(event) => set('prepMinutes', event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Добив" error={errors.yieldText} hint={yieldHint}>
            {(props) => (
              <input
                {...props}
                className="field__input"
                placeholder="напр. около 300 мл"
                value={values.yieldText}
                onChange={(event) => {
                  set('yieldText', event.target.value);
                  setYieldServings(values.servings);
                  setYieldOutdated(false);
                }}
              />
            )}
          </Field>
          {!withoutSource && (
            <Field label="Източник (линк)" error={errors.sourceUrl}>
              {(props) => (
                <input
                  {...props}
                  type="url"
                  className="field__input"
                  value={values.sourceUrl}
                  onChange={(event) => set('sourceUrl', event.target.value)}
                />
              )}
            </Field>
          )}
          {values.sourceText !== null && (
            <SourceTextField
              text={values.sourceText}
              removed={values.removeSourceText}
              onRemovedChange={(removed) => set('removeSourceText', removed)}
            />
          )}
          {values.sourcePhotos.length > 0 && (
            <SourcePhotosField
              photos={values.sourcePhotos}
              removed={values.removeSourcePhotos}
              onRemovedChange={(removed) => set('removeSourcePhotos', removed)}
            />
          )}
          <Field label="Уред" error={errors.appliance}>
            {(props) => (
              <select
                {...props}
                className="field__input"
                value={values.appliance}
                onChange={(event) => set('appliance', event.target.value)}
              >
                <option value="">Без уред</option>
                {applianceNames.map((name) => (
                  <option key={name} value={name}>
                    {applianceShortName(name)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <span className="field__label">Тагове</span>
          <TagChips
            label="Тагове"
            options={tagsOfKind(values.kind, tagSchema.options)}
            selected={values.tags}
            onToggle={toggleTag}
          />
          <Field label="Съвети" error={errors.tips}>
            {(props) => (
              <textarea
                {...props}
                className="field__input"
                rows={4}
                placeholder="напр. до 4 дни в хладилник; става и за риба"
                value={values.tips}
                onChange={(event) => set('tips', event.target.value)}
              />
            )}
          </Field>
        </fieldset>

        <PreparationField
          items={values.preparation}
          errors={preparationErrors(errors)}
          onChange={(preparation, reindex) => {
            set('preparation', preparation);
            if (reindex) {
              setFlagged((current) =>
                reindexErrors(current, 'preparation', reindex),
              );
            }
          }}
        />

        <fieldset className="recipe-form__section recipe-form__wide">
          <legend>Продукти</legend>
          <ul className="ingredient-lines" aria-label="Продукти">
            {ordered(lines.main).map(ingredientLine)}
          </ul>
          {values.components.map((component, index) => {
            const error = errors[`components.${index}`];
            const errorId = `${errorIdPrefix}-${component.key}-error`;
            const fieldError =
              errors[`components.${index}.name`] ??
              errors[`components.${index}.servings`];
            return (
              <div key={component.key} className="recipe-form__component">
                <button
                  type="button"
                  className="recipe-form__component-open"
                  aria-describedby={
                    error === undefined && fieldError === undefined
                      ? undefined
                      : errorId
                  }
                  onClick={() =>
                    setEditingComponent({ key: component.key, added: false })
                  }
                >
                  {componentTitle(component)}
                </button>
                {(error ?? fieldError) !== undefined && (
                  <p className="field__error" id={errorId}>
                    {fieldError ?? error}
                  </p>
                )}
                <ul
                  className="ingredient-lines"
                  aria-label={componentName(component.name)}
                >
                  {ordered(lines.components[index] ?? []).map(ingredientLine)}
                </ul>
              </div>
            );
          })}
          <button
            type="button"
            className="button button--quiet"
            onClick={addIngredient}
          >
            Добави продукт
          </button>
          {values.components.length < COMPONENTS_MAX && (
            <button
              type="button"
              className="button button--quiet"
              onClick={addComponent}
            >
              + Компонент
            </button>
          )}
        </fieldset>

        <LinkedRecipesField
          linkedRecipes={values.linkedRecipes}
          recipeId={recipeId}
          onChange={(linkedRecipes) => set('linkedRecipes', linkedRecipes)}
        />

        <fieldset className="recipe-form__section recipe-form__wide">
          <legend>Стъпки</legend>
          {typeof aiActions === 'function' ? aiActions(values) : aiActions}
          {errors.steps && <p className="field__error">{errors.steps}</p>}
          <ol className="step-lines" aria-label="Стъпки">
            {values.steps.map((step, index) => {
              const error = errors[`steps.${index}`];
              const errorId = `${errorIdPrefix}-step-${index}-error`;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: стъпките нямат id; редът е идентичността им.
                <li key={index} className="step-line">
                  <button
                    type="button"
                    className="step-line__open"
                    aria-describedby={error === undefined ? undefined : errorId}
                    onClick={() => setEditingStep({ index, added: false })}
                  >
                    <span className="step-line__text">
                      {step.text.trim() || 'Празна стъпка'}
                    </span>
                    {step.photoId && (
                      <StepPhotoImage photoId={step.photoId} label="" />
                    )}
                  </button>
                  {error !== undefined && (
                    <p className="field__error step-line__error" id={errorId}>
                      {error}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            className="button button--quiet"
            onClick={addStep}
          >
            Добави стъпка
          </button>
        </fieldset>

        <details
          className="recipe-form__section recipe-form__wide recipe-form__more"
          ref={nutritionRef}
          // Само началното състояние: после е на човека, а запис с грешка тук само разгъва.
          open={nutritionOpen}
        >
          <summary className="recipe-form__more-summary">
            Хранителна стойност
          </summary>
          <p className="recipe-form__hint">На 100 г, по избор.</p>
          <div className="recipe-form__row">
            {NUTRITION_FIELDS.map(([key, label]) => (
              <Field
                key={key}
                label={label}
                error={errors[`nutritionPer100g.${key}`]}
              >
                {(props) => (
                  <input
                    {...props}
                    className="field__input"
                    inputMode="decimal"
                    value={values.nutrition[key]}
                    onChange={(event) =>
                      set('nutrition', {
                        ...values.nutrition,
                        [key]: event.target.value,
                      })
                    }
                  />
                )}
              </Field>
            ))}
          </div>
        </details>
      </form>
      {children}
      {onSubmit && (
        <ActionBar
          text={
            !primaryAction && waiting.length > 0
              ? waitingText(waiting.length)
              : undefined
          }
          primary={
            primaryAction ?? {
              label: submitLabel,
              form: formId,
              disabled: isSubmitting,
            }
          }
          secondary={[
            ...extraActions,
            ...(onCancel ? [{ label: 'Откажи', onClick: onCancel }] : []),
          ]}
        >
          {fieldAlert && (
            <p className="field__error" role="alert">
              Поправи отбелязаните полета.
            </p>
          )}
          {blocked && (
            <div className="field__error" role="alert">
              {blocked}
            </div>
          )}
          {submitError !== undefined && submitError !== null && (
            <ErrorBox error={submitError} />
          )}
        </ActionBar>
      )}
      {editing && editingRow && (
        <IngredientLineSheet
          row={editingRow}
          components={values.components}
          errors={ingredientRowErrors(errors, editingIndex)}
          onChange={(patch) => updateRowByKey(editingRow.key, patch)}
          onSelect={(ingredient) => selectProduct(editingRow, ingredient)}
          onRemove={() => removeIngredient(editingRow.key)}
          onClose={closeEditing}
        />
      )}
      {editingComponent && editingComponentValues && (
        <ComponentSheet
          component={editingComponentValues}
          errors={{
            name: errors[`components.${editingComponentIndex}.name`],
            servings: errors[`components.${editingComponentIndex}.servings`],
          }}
          onChange={(patch) =>
            updateComponent(editingComponentValues.key, patch)
          }
          onRemove={() => removeComponent(editingComponentValues.key)}
          onAdd={
            editingComponent.added ? () => setEditingComponent(null) : undefined
          }
          onClose={closeComponent}
        />
      )}
      {editingStep && editingStep.index < values.steps.length && (
        <StepSheet
          number={editingStep.index + 1}
          count={values.steps.length}
          text={values.steps[editingStep.index]?.text ?? ''}
          photoId={values.steps[editingStep.index]?.photoId}
          error={errors[`steps.${editingStep.index}`]}
          onChange={(text) =>
            set(
              'steps',
              values.steps.map((s, i) =>
                i === editingStep.index ? { ...s, text } : s,
              ),
            )
          }
          onPhotoChange={(photoId) =>
            setValues((current) => ({
              ...current,
              steps: current.steps.map((s, i) =>
                i === editingStep.index ? withPhoto(s, photoId) : s,
              ),
            }))
          }
          onMoveUp={() => moveStep(editingStep.index, editingStep.index - 1)}
          onMoveDown={() => moveStep(editingStep.index, editingStep.index + 1)}
          onRemove={() => removeStep(editingStep.index)}
          onClose={closeStep}
        />
      )}
    </>
  );
}
