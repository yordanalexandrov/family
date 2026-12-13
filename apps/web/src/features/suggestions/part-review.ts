import {
  canonicalTitle,
  countLinkedRecipes,
  type DuplicateOf,
  type ImportedSuggestion,
  type Ingredient,
  LINKED_RECIPES_MAX,
  type LinkedRecipe,
  type PartDecision,
  type RecipeSummary,
} from '@family/shared';
import type { SetStateAction } from 'react';
import {
  type RecipeFormValues,
  toRecipeInput,
  unresolvedRows,
  waitingText,
} from '../recipes/recipe-form-values';
import { partToFormValues } from './suggestion-form-values';

/** Заглавието от агента и рецептата със същото заглавие, която api-то намери за него. */
export interface SuggestedTitle {
  title: string;
  duplicateOf?: DuplicateOf | undefined;
}

/**
 * Отделена част, както прегледът я пази: само каквото е направил човекът. Рецептата със същото име и изборът по подразбиране
 * не са тук, а се смятат наново от последно прочетеното предложение (`partReviews`).
 */
export interface PartState {
  /** Id-то на частта в предложението (`ImportPart.id`). */
  id: string;
  /** Заглавието от агента. */
  suggestedTitle: string;
  /** Редактираните полета. Остават и докато е избрано друго, за да ги намери човекът, ако се върне на „Нова рецепта“. */
  values: RecipeFormValues;
  /**
   * Изборът на човека; без него важи този по подразбиране. `merged` = „Остави в рецептата“: продуктите и стъпките ѝ са
   * във формата на основната (`mergePart`).
   */
  picked?: 'new' | 'existing' | 'merged' | undefined;
  /** `picked` преди „Остави в рецептата“. */
  pickedBeforeMerge?: PartState['picked'];
  /** Последно избраната рецепта за „Ползвай моята…“; остава и при друг избор. */
  pickedRecipe?: DuplicateOf | undefined;
  /** Рецептата със същото заглавие, до която човекът е избрал „Създай въпреки това“. */
  acceptedDuplicate?: string;
  /** Слятата част мина през приета поправка: кои редове са нейни вече не се знае и изборът не се връща. */
  revised?: true;
}

/** Отделена част в прегледа, както се вижда сега: действащият избор, полетата ѝ и рецептата за „Ползвай моята…“. */
export interface PartReview
  extends Pick<PartState, 'id' | 'values' | 'acceptedDuplicate' | 'revised'> {
  choice: NonNullable<PartState['picked']>;
  /** Последно избраната рецепта, иначе тази със същото име. */
  existing?: DuplicateOf | undefined;
  suggested: SuggestedTitle;
}

/** Нов избор за част; `existing` — рецептата, избрана с „Ползвай моята…“. */
export type PartChoice = Pick<PartReview, 'choice'> & {
  existing?: DuplicateOf;
};

/** Промяна на една част от човека: нови полета или приета рецепта със същото заглавие. */
export interface PartEdit {
  values?: SetStateAction<RecipeFormValues>;
  acceptedDuplicate?: string;
}

/** Частите на внасяне в началото на прегледа, още без избор. */
export function initialParts(
  suggestion: ImportedSuggestion,
  linked: readonly Ingredient[],
): PartState[] {
  return suggestion.payload.parts.map((part) => ({
    id: part.id,
    suggestedTitle: part.title,
    values: partToFormValues(part, linked),
  }));
}

/**
 * Частите, както са сега: без избор на човека „Нова рецепта“, а при рецепта със същото име — тя. `sameTitle` е
 * `partDuplicates` от последното четене на предложението: прегледът може да е отворен от кеша, преди то да е дошло.
 */
export function partReviews(
  parts: readonly PartState[],
  sameTitle: ImportedSuggestion['partDuplicates'],
): PartReview[] {
  return parts.map(
    ({ suggestedTitle, picked, pickedRecipe, pickedBeforeMerge, ...part }) => {
      const duplicateOf = sameTitle?.[part.id];
      return {
        ...part,
        choice: picked ?? (duplicateOf ? 'existing' : 'new'),
        existing: pickedRecipe ?? duplicateOf,
        suggested: { title: suggestedTitle, duplicateOf },
      };
    },
  );
}

/** Частта с избора `next`; `shown` е тя, както се вижда сега: „Ползвай моята…“ без рецепта избира показаната. */
export function choosePart(
  part: PartState,
  shown: PartReview,
  next: PartChoice,
): PartState {
  return {
    ...part,
    picked: next.choice,
    ...(next.choice === 'existing'
      ? { pickedRecipe: next.existing ?? shown.existing }
      : {}),
    ...(next.choice === 'merged' ? { pickedBeforeMerge: part.picked } : {}),
  };
}

/**
 * Частта с редактирани полета или „Създай въпреки това“. Това потвърждава показания избор: рецепта със същото име, дошла
 * по-късно, само предупреждава, вместо да скрие редакцията.
 */
export function editPart(
  part: PartState,
  shown: PartReview,
  change: PartEdit,
): PartState {
  const { values, acceptedDuplicate } = change;
  return {
    ...(part.picked ? part : choosePart(part, shown, shown)),
    ...(values
      ? {
          values: typeof values === 'function' ? values(part.values) : values,
        }
      : {}),
    ...(acceptedDuplicate ? { acceptedDuplicate } : {}),
  };
}

/**
 * Частите след приета поправка на основната: тя сменя цялата рецепта, затова изборът следва рецептата, от която е
 * направена. `inRecipe` са частите, слети в нея тогава: остават слети, без връщане. Слята по-късно вече я няма в
 * рецептата и пак е с избора си отпреди сливането.
 */
export function partsAfterRevision(
  parts: readonly PartState[],
  inRecipe: readonly string[],
): PartState[] {
  return parts.map((part) =>
    inRecipe.includes(part.id)
      ? { ...part, picked: 'merged', revised: true }
      : part.picked === 'merged'
        ? { ...part, picked: part.pickedBeforeMerge }
        : part,
  );
}

/**
 * Рецептата в регистъра със заглавието от формата (канонично). Докато то е това на агента, отговорът е `duplicateOf`
 * от api-то; иначе се търси в списъка на рецептите (без архивираните).
 */
export function sameTitleRecipe(
  title: string,
  suggested: SuggestedTitle,
  registry: readonly RecipeSummary[] | undefined,
): DuplicateOf | undefined {
  const key = canonicalTitle(title);
  if (key === canonicalTitle(suggested.title)) {
    return suggested.duplicateOf;
  }
  const recipe =
    key === ''
      ? undefined
      : registry?.find((r) => canonicalTitle(r.title) === key);
  return recipe && { id: recipe.id, title: recipe.title };
}

/** Част с това, което спира одобрението ѝ. */
export interface CheckedPart extends PartReview {
  /** Рецептата със същото заглавие, за която човекът още не е решил. */
  duplicate?: DuplicateOf | undefined;
  /** Какво липсва в новата рецепта („1 продукт за свързване“, „Въведи заглавие“); `[]` при пълна и когато не се създава. */
  missing: string[];
}

export function checkPart(
  part: PartReview,
  registry: readonly RecipeSummary[] | undefined,
): CheckedPart {
  if (part.choice !== 'new') {
    return { ...part, missing: [] };
  }
  const { values, suggested, acceptedDuplicate } = part;
  const duplicate = sameTitleRecipe(values.title, suggested, registry);
  return {
    ...part,
    duplicate: duplicate?.id === acceptedDuplicate ? undefined : duplicate,
    missing: missingIn(values),
  };
}

function missingIn(values: RecipeFormValues): string[] {
  const waiting = unresolvedRows(values).length;
  const result = toRecipeInput(values);
  const messages = result.ok
    ? []
    : Object.entries(result.errors)
        // Несвързаните редове вече са преброени.
        .filter(([path]) => !path.endsWith('.ingredientId'))
        .map(([, message]) => message);
  return [...(waiting > 0 ? [waitingText(waiting)] : []), ...new Set(messages)];
}

/** Частта по име в съобщенията, и с изтрито заглавие. */
export function partTitle(
  part: Pick<PartReview, 'values' | 'suggested'>,
): string {
  return part.values.title.trim() || part.suggested.title;
}

/** Защо частта спира одобрението, на един ред: „„Чимичури“: 1 продукт за свързване“; `undefined` за готова. */
export function partBlocker(part: CheckedPart): string | undefined {
  const reasons = [
    ...part.missing,
    ...(part.duplicate ? ['има рецепта със същото заглавие'] : []),
  ];
  return reasons.length > 0
    ? `„${partTitle(part)}“: ${reasons.join(', ')}`
    : undefined;
}

/**
 * Съобщението, когато „Върви с“ и частите заедно са над лимита, като при api-то (всяка рецепта се брои веднъж).
 * Частите сами не го минават, затова се маха от „Върви с“ или част остава в рецептата.
 */
export function linkLimitText(
  linkedRecipes: readonly LinkedRecipe[],
  parts: readonly PartReview[],
): string | undefined {
  const used = parts.flatMap(({ choice, existing }) =>
    choice === 'existing' && existing ? [existing] : [],
  );
  const count = countLinkedRecipes(
    [...linkedRecipes, ...used].map(({ id }) => id),
    parts.filter(({ choice }) => choice === 'new').length,
  );
  return count > LINKED_RECIPES_MAX
    ? `Една рецепта върви най-много с ${LINKED_RECIPES_MAX} други, а с отделените стават ${count}. Махни някоя от „Върви с“ или остави част в рецептата.`
    : undefined;
}

/** Решенията за одобрението, по едно за всяка част; частите са минали `checkPart` без нищо липсващо. */
export function partDecisions(parts: readonly PartReview[]): PartDecision[] {
  return parts.flatMap(({ id, choice, values, existing }): PartDecision[] => {
    if (choice === 'existing') {
      return existing ? [{ partId: id, choice, recipeId: existing.id }] : [];
    }
    if (choice === 'merged') {
      return [{ partId: id, choice }];
    }
    const result = toRecipeInput(values);
    return result.ok ? [{ partId: id, choice, recipe: result.input }] : [];
  });
}
