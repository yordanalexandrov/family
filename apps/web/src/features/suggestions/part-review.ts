import {
  canonicalTitle,
  type DuplicateOf,
  type ImportedSuggestion,
  type Ingredient,
  LINKED_RECIPES_MAX,
  type LinkedRecipe,
  type PartDecision,
  type RecipeSummary,
} from '@family/shared';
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
 * Отделена част в прегледа: изборът за нея и редактираните ѝ полета. Полетата остават и докато е избрано друго, за да ги
 * намери човекът, ако се върне на „Нова рецепта“.
 */
export interface PartReview {
  /** Id-то на частта в предложението (`ImportPart.id`). */
  id: string;
  /** `merged` = „Остави в рецептата“: продуктите и стъпките ѝ са във формата на основната (`mergePart`). */
  choice: 'new' | 'existing' | 'merged';
  values: RecipeFormValues;
  /** Рецептата от регистъра за „Ползвай моята…“: последно избраната или тази със същото име; остава и при „Нова рецепта“. */
  existing?: DuplicateOf | undefined;
  suggested: SuggestedTitle;
  /** Рецептата със същото заглавие, до която човекът е избрал „Създай въпреки това“. */
  acceptedDuplicate?: string;
  /** Слятата част мина през приета поправка: кои редове са нейни вече не се знае и изборът не се връща. */
  revised?: true;
}

/** Нов избор за част; `existing` — рецептата, избрана с „Ползвай моята…“. */
export type PartChoice = Pick<PartReview, 'choice'> & {
  existing?: DuplicateOf;
};

/** Частите на внасяне в началото на прегледа: „Нова рецепта“, а при рецепта със същото име — тя. */
export function partReviews(
  suggestion: ImportedSuggestion,
  linked: readonly Ingredient[],
): PartReview[] {
  return suggestion.payload.parts.map((part) => {
    const existing = suggestion.partDuplicates?.[part.id];
    return {
      id: part.id,
      choice: defaultChoice(existing),
      values: partToFormValues(part, linked),
      existing,
      suggested: { title: part.title, duplicateOf: existing },
    };
  });
}

function defaultChoice(sameTitle: DuplicateOf | undefined) {
  return sameTitle ? 'existing' : 'new';
}

/**
 * Частите след приета поправка на основната: тя сменя цялата рецепта, затова изборът следва рецептата, от която е
 * направена. `inRecipe` са частите, слети в нея тогава: остават слети, без връщане. Слята по-късно вече я няма в
 * рецептата и пак е отделна.
 */
export function partsAfterRevision(
  parts: readonly PartReview[],
  inRecipe: readonly string[],
): PartReview[] {
  return parts.map((part) =>
    inRecipe.includes(part.id)
      ? { ...part, choice: 'merged', revised: true }
      : part.choice === 'merged'
        ? { ...part, choice: defaultChoice(part.suggested.duplicateOf) }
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
  const linked = new Set(linkedRecipes.map(({ id }) => id));
  let created = 0;
  for (const { choice, existing } of parts) {
    if (choice === 'new') {
      created += 1;
    } else if (choice === 'existing' && existing) {
      linked.add(existing.id);
    }
  }
  const count = linked.size + created;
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
