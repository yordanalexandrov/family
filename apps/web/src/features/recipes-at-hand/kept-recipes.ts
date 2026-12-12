import { type Recipe, recipeSchema } from '@family/shared';
import { type OfflineCache, offlineCache } from '../../lib/offline-cache';
import { logger } from '../../logger';

/*
 * Рецептите под ръка (GLOSSARY) на устройството: по един запис в localStorage на рецепта, с кога е взета. Кои са те,
 * решава менюто (`use-recipes-at-hand.ts`); снимките им са отделно (`photos.ts`).
 */
const PREFIX = 'family.recipesAtHand.';

function cacheOf(id: string): OfflineCache<Recipe> {
  return offlineCache(PREFIX + id, recipeSchema, 'рецептата под ръка');
}

/** Id-тата на рецептите, които устройството държи. */
function keptIds(): string[] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => key.slice(PREFIX.length));
  } catch (error) {
    logger.warn('Рецептите под ръка не се прочетоха', error);
    return [];
  }
}

/** Записва рецептата, освен ако вече държи по-ново взета (напр. записана, докато обновяването е чакало отговора). */
export function keepRecipe(recipe: Recipe, fetchedAt: Date): void {
  const cache = cacheOf(recipe.id);
  const kept = cache.read();
  if (!kept || kept.fetchedAt <= fetchedAt) {
    cache.write(recipe, fetchedAt);
  }
}

/** Маха всички рецепти освен `ids`. */
export function dropRecipesExcept(ids: readonly string[]): void {
  for (const id of keptIds()) {
    if (!ids.includes(id)) {
      localStorage.removeItem(PREFIX + id);
    }
  }
}

/** Снимките на стъпките на всички рецепти, които устройството държи. */
export function keptPhotoIds(): string[] {
  return keptIds().flatMap((id) =>
    (cacheOf(id).read()?.data.steps ?? []).flatMap((step) =>
      step.photoId ? [step.photoId] : [],
    ),
  );
}

/**
 * Записът на една рецепта за екрана ѝ (`useOfflineCachedQuery`): чете я, ако е под ръка, а прясно заредената записва
 * само тогава и вика `onKept` — другите рецепти от регистъра не се пазят.
 */
export function recipeAtHand(
  id: string,
  onKept: () => void,
): OfflineCache<Recipe> {
  return {
    read: () => cacheOf(id).read(),
    write(recipe, fetchedAt) {
      if (keptIds().includes(id)) {
        keepRecipe(recipe, fetchedAt);
        onKept();
      }
    },
  };
}
