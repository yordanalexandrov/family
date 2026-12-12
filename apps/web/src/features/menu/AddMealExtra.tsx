import type { Meal, RecipeSummary } from '@family/shared';
import { useEffect, useRef } from 'react';
import { useSheetHistory } from '../../components/sheet-history';
import { RecipeSearch } from '../recipes/RecipeSearch';

/**
 * „Добави“ в „Към ястието“: търсенето на рецепта, която да е допълнение за този ден (GLOSSARY: Допълнение към ястие).
 * Основната и вече закачените ги няма. Запис е в историята над под-изгледа: „назад“ (`onBack`) връща към допълненията.
 */
export function AddMealExtra({
  meal,
  onPick,
  onBack,
}: {
  meal: Meal;
  onPick: (recipe: RecipeSummary) => void;
  onBack: () => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  useSheetHistory(onBack);
  useEffect(() => searchRef.current?.focus(), []);
  const excluded = new Set(meal.extras.map((extra) => extra.recipeId));
  if (meal.recipeId !== null) {
    excluded.add(meal.recipeId);
  }

  return (
    <RecipeSearch excluded={excluded} onPick={onPick} inputRef={searchRef} />
  );
}
