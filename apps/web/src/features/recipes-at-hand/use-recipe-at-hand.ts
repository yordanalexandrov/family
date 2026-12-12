import type { Recipe } from '@family/shared';
import { useMemo } from 'react';
import {
  type OfflineCachedData,
  useOfflineCachedQuery,
} from '../../lib/use-offline-cached-query';
import { useRecipe } from '../recipes/queries';
import { recipeAtHand } from './kept-recipes';
import { keepRecipePhotos } from './use-recipes-at-hand';

/**
 * Рецептата за четене и Готвене: от api-то, а без връзка запазената, ако е под ръка (`offline`). Прясно заредената
 * обновява запазената, напр. след редакция на това устройство.
 */
export function useRecipeAtHand(id: string): OfflineCachedData<Recipe> {
  const cache = useMemo(
    () => recipeAtHand(id, () => void keepRecipePhotos()),
    [id],
  );
  return useOfflineCachedQuery(useRecipe(id), cache);
}
