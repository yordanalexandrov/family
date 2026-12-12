import {
  addDays,
  type DateKey,
  dateKeyInSofia,
  type MealPlan,
  stepPhotoUrl,
  weekdayOf,
} from '@family/shared';
import { useEffect } from 'react';
import { apiFetchImage } from '../../api/client';
import { isInteractiveDevice, useDeviceMode } from '../../app/device-mode';
import { useNow } from '../../lib/use-now';
import { logger } from '../../logger';
import { usePlan } from '../menu/queries';
import { fetchRecipe } from '../recipes/queries';
import { THUMBNAIL_WIDTH } from '../step-photos/StepPhotoThumbnail';
import { dropRecipesExcept, keepRecipe, keptPhotoIds } from './kept-recipes';
import { keepPhotos } from './photos';

/** Рецептите на ястията от `days` и на допълненията към тях (и готовите), всяка веднъж, колкото и ястия да я искат. */
function recipeIdsOf(
  plans: readonly (MealPlan | null)[],
  days: readonly DateKey[],
): string[] {
  const ids = plans
    .flatMap((plan) => plan?.meals ?? [])
    .filter((meal) => days.includes(meal.date))
    .flatMap((meal) => [
      ...(meal.recipeId ? [meal.recipeId] : []),
      ...meal.extras.map((extra) => extra.recipeId),
    ]);
  return [...new Set(ids)];
}

/** Снимките на рецептите под ръка, в пълен размер и като миниатюри. */
export async function keepRecipePhotos(signal?: AbortSignal): Promise<void> {
  try {
    await keepPhotos(
      () =>
        keptPhotoIds().flatMap((id) => [
          stepPhotoUrl(id),
          stepPhotoUrl(id, THUMBNAIL_WIDTH),
        ]),
      (url) => apiFetchImage(url, signal),
    );
  } catch (error) {
    if (!signal?.aborted) {
      logger.warn('Снимките на рецептите под ръка не се запазиха', error);
    }
  }
}

/** Държи точно рецептите `ids`. Ненужните се махат само когато всички нужни са дошли, т.е. има мрежа. */
async function keepRecipesAtHand(
  ids: readonly string[],
  signal: AbortSignal,
): Promise<void> {
  const askedAt = new Date();
  const results = await Promise.allSettled(
    ids.map((id) => fetchRecipe(id, signal)),
  );
  if (signal.aborted) {
    return;
  }
  for (const result of results) {
    if (result.status === 'fulfilled') {
      keepRecipe(result.value, askedAt);
    } else {
      logger.warn('Рецепта под ръка не се обнови', result.reason);
    }
  }
  if (results.every((result) => result.status === 'fulfilled')) {
    dropRecipesExcept(ids);
  }
  await keepRecipePhotos(signal);
}

const weekStartOfDay = (day: DateKey) => addDays(day, -weekdayOf(day));

/**
 * Рецепти под ръка (GLOSSARY): държи на устройството рецептите на днешните и утрешните ястия и на допълненията към тях
 * със снимките на стъпките им. Обновява ги при всяко ново четене на менюто (промяна, сигнал `menu.changed`, върната
 * връзка, връщане към приложението) и при нов ден. Монтира се веднъж, в корена на приложението; на TV няма Готвене и
 * не прави нищо.
 */
export function useRecipesAtHand() {
  const enabled = isInteractiveDevice(useDeviceMode().mode);
  const today = dateKeyInSofia(useNow(60_000));
  const tomorrow = addDays(today, 1);
  // В неделя утре е в следващата седмица; иначе двете заявки са една.
  const todayPlan = usePlan(weekStartOfDay(today), enabled);
  const tomorrowPlan = usePlan(weekStartOfDay(tomorrow), enabled);
  const ids =
    enabled && todayPlan.data !== undefined && tomorrowPlan.data !== undefined
      ? recipeIdsOf([todayPlan.data, tomorrowPlan.data], [today, tomorrow])
      : undefined;
  // Низ, за да тръгва ефектът при смяна на рецептите, а не при всеки нов масив.
  const wanted = ids?.join(' ');

  // biome-ignore lint/correctness/useExhaustiveDependencies: новият ден и всяко ново четене на менюто обновяват и същите рецепти
  useEffect(() => {
    if (wanted === undefined || !navigator.onLine) {
      return;
    }
    const controller = new AbortController();
    void keepRecipesAtHand(
      wanted === '' ? [] : wanted.split(' '),
      controller.signal,
    );
    return () => controller.abort();
  }, [wanted, today, todayPlan.dataUpdatedAt, tomorrowPlan.dataUpdatedAt]);
}
