import { type LinkedRecipe, recipeKindSchema } from '@family/shared';
import { useRef, useState } from 'react';
import { ErrorBox } from '../../components/ErrorBox';
import { Sheet } from '../../components/Sheet';
import { Spinner } from '../../components/Spinner';
import { LinkedRecipeBadges } from './LinkedRecipeBadges';
import { useRecipes } from './queries';
import { useDebouncedValue } from './useDebouncedValue';

const SEARCH_DEBOUNCE_MS = 300;

/** Без търсене: гарнитурите и заготовките; ястията са много и рядко вървят с друго. */
const SUGGESTED_KINDS = recipeKindSchema.exclude(['dish']).options;

interface LinkedRecipePickerProps {
  /** Рецептите, които не се предлагат: самата рецепта и вече избраните. */
  excluded: ReadonlySet<string>;
  onPick: (recipe: LinkedRecipe) => void;
  onClose: () => void;
}

/**
 * Лист „Добави към „Върви с““: търсене в регистъра. Отворен показва гарнитурите и заготовките, а при търсене по
 * заглавие — всеки вид. Архивираните не се предлагат.
 */
export function LinkedRecipePicker({
  excluded,
  onPick,
  onClose,
}: LinkedRecipePickerProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search, SEARCH_DEBOUNCE_MS).trim();
  const recipes = useRecipes(q ? { q } : { kinds: SUGGESTED_KINDS });
  const options = recipes.data?.filter((recipe) => !excluded.has(recipe.id));

  return (
    <Sheet
      title="Добави към „Върви с“"
      onClose={onClose}
      closeLabel="Затвори"
      focusRef={searchRef}
    >
      <input
        ref={searchRef}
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
    </Sheet>
  );
}
