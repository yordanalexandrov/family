import type { LinkedRecipe } from '@family/shared';
import { useRef } from 'react';
import { Sheet } from '../../components/Sheet';
import { RecipeSearch } from './RecipeSearch';

interface LinkedRecipePickerProps {
  /** Рецептите, които не се предлагат: самата рецепта и вече избраните. */
  excluded: ReadonlySet<string>;
  onPick: (recipe: LinkedRecipe) => void;
  onClose: () => void;
}

/** Лист „Добави към „Върви с““ във формата: търсенето на `RecipeSearch`. */
export function LinkedRecipePicker({
  excluded,
  onPick,
  onClose,
}: LinkedRecipePickerProps) {
  const searchRef = useRef<HTMLInputElement>(null);

  return (
    <Sheet
      title="Добави към „Върви с“"
      onClose={onClose}
      closeLabel="Затвори"
      focusRef={searchRef}
    >
      <RecipeSearch excluded={excluded} onPick={onPick} inputRef={searchRef} />
    </Sheet>
  );
}
