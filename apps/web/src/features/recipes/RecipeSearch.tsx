import { type RecipeSummary, recipeKindSchema } from '@family/shared';
import { type RefObject, useState } from 'react';
import { ErrorBox } from '../../components/ErrorBox';
import { Spinner } from '../../components/Spinner';
import { LinkedRecipeBadges } from './LinkedRecipeBadges';
import { useRecipes } from './queries';
import { useDebouncedValue } from './useDebouncedValue';

const SEARCH_DEBOUNCE_MS = 300;

/** Без търсене: гарнитурите и заготовките; ястията са много и рядко вървят с друго. */
const SUGGESTED_KINDS = recipeKindSchema.exclude(['dish']).options;

interface RecipeSearchProps {
  /** Рецептите, които не се предлагат: основната и вече избраните. */
  excluded: ReadonlySet<string>;
  onPick: (recipe: RecipeSummary) => void;
  /** Полето за търсене, за да получи фокуса при отваряне. */
  inputRef: RefObject<HTMLInputElement | null>;
}

/**
 * Търсене в регистъра на рецепта, която върви с друга (GLOSSARY: Свързана рецепта, Допълнение към ястие). Първо показва
 * гарнитурите и заготовките, а при търсене по заглавие — всеки вид, ястията последни. Архивираните не се предлагат.
 */
export function RecipeSearch({
  excluded,
  onPick,
  inputRef,
}: RecipeSearchProps) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search, SEARCH_DEBOUNCE_MS).trim();
  const recipes = useRecipes(q ? { q } : { kinds: SUGGESTED_KINDS });
  const options = recipes.data
    ?.filter((recipe) => !excluded.has(recipe.id))
    .sort((a, b) => Number(a.kind === 'dish') - Number(b.kind === 'dish'));

  return (
    <>
      <input
        ref={inputRef}
        type="search"
        className="field__input"
        aria-label="Търси рецепта"
        placeholder="Търси по заглавие"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {recipes.isError ? (
        <ErrorBox
          error={recipes.error}
          onRetry={() => void recipes.refetch()}
        />
      ) : options === undefined ? (
        <Spinner />
      ) : options.length === 0 ? (
        <p className="recipe-form__hint">
          {q
            ? 'Няма друга рецепта с това име.'
            : 'Няма други гарнитури и заготовки. Търси по заглавие за ястие.'}
        </p>
      ) : (
        <ul className="linked-options" aria-label="Рецепти">
          {options.map((recipe) => (
            <li key={recipe.id}>
              <button
                type="button"
                className="linked-line"
                onClick={() => onPick(recipe)}
              >
                <span className="linked-line__title">{recipe.title}</span>
                <LinkedRecipeBadges recipe={recipe} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
