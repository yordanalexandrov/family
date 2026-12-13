import type { LinkedRecipe } from '@family/shared';
import { useRef } from 'react';
import { Sheet } from '../../components/Sheet';
import { RecipeSearch } from './RecipeSearch';

interface LinkedRecipePickerProps {
  /** Заглавието на листа; по подразбиране „Добави към „Върви с““. */
  title?: string;
  /** Рецептите, които не се предлагат: самата рецепта и вече избраните. */
  excluded: ReadonlySet<string>;
  onPick: (recipe: LinkedRecipe) => void;
  onClose: () => void;
}

/** Лист за избор на рецепта от регистъра („Върви с“ във формата, „Ползвай моята…“ за отделена част): `RecipeSearch`. */
export function LinkedRecipePicker({
  title = 'Добави към „Върви с“',
  excluded,
  onPick,
  onClose,
}: LinkedRecipePickerProps) {
  const searchRef = useRef<HTMLInputElement>(null);

  return (
    <Sheet
      title={title}
      onClose={onClose}
      closeLabel="Затвори"
      focusRef={searchRef}
    >
      <RecipeSearch excluded={excluded} onPick={onPick} inputRef={searchRef} />
    </Sheet>
  );
}
