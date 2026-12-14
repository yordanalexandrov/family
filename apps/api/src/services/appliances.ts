import type {
  Appliance,
  CreateAppliance,
  ListedAppliance,
} from '@family/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation } from '../db/errors.js';
import {
  APPLIANCE_NAME_UNIQUE,
  type ApplianceChange,
  deleteAppliance,
  findAppliance,
  findApplianceByName,
  insertAppliance,
  listAppliances,
  lockAppliance,
  updateAppliance,
} from '../db/repositories/appliances.js';
import {
  clearRecipeAppliance,
  giveRecipesAppliance,
} from '../db/repositories/recipes.js';
import { NotFoundError, refuse } from './errors.js';

function notFound(): NotFoundError {
  return new NotFoundError('Няма такъв уред');
}

/** GLOSSARY: Уред. In the order they were added, with how many recipes each has. */
export function getAppliances(db: Db): Promise<ListedAppliance[]> {
  return listAppliances(db);
}

/** One appliance with how many recipes it has; an unknown id is a `NotFoundError`. */
export async function getAppliance(
  db: Db,
  id: string,
): Promise<ListedAppliance> {
  const appliance = await findAppliance(db, id);
  if (!appliance) {
    throw notFound();
  }
  return appliance;
}

/** The appliance that takes `name`, in any case; `undefined` when the name is free. */
export function getApplianceByName(
  db: Db,
  name: string,
): Promise<Appliance | undefined> {
  return findApplianceByName(db, name);
}

/**
 * A name the household has already, in any case, is a `ConflictError` `appliance_exists`. `recipeIds` are the recipes a
 * removed appliance left without one ({@link removeAppliance}): they get this one, unless they took another meanwhile.
 */
export function addAppliance(
  db: Db,
  { recipeIds, ...values }: CreateAppliance,
): Promise<Appliance> {
  return refusingTakenName(() =>
    db.transaction(async (tx) => {
      const appliance = await insertAppliance(tx, values);
      await giveRecipesAppliance(tx, recipeIds, appliance.id);
      return appliance;
    }),
  );
}

/**
 * Changes the given fields of an appliance (`null` removes the description or the manual) and returns it with how it was before. The
 * recipes point at it, so they show the new name; recipe suggestions keep the old one. A name of another appliance, in
 * any case, is a `ConflictError` `appliance_exists`.
 */
export function changeAppliance(
  db: Db,
  id: string,
  change: ApplianceChange,
): Promise<{ appliance: Appliance; previous: Appliance }> {
  return refusingTakenName(() =>
    db.transaction(async (tx) => {
      const previous = await lockAppliance(tx, id);
      const appliance = previous && (await updateAppliance(tx, id, change));
      if (!appliance) {
        throw notFound();
      }
      return { appliance, previous };
    }),
  );
}

/** Returns the removed appliance and the ids of the recipes, the archived too, that are now without one. */
export function removeAppliance(
  db: Db,
  id: string,
): Promise<{ appliance: Appliance; recipeIds: string[] }> {
  return db.transaction(async (tx) => {
    const appliance = await lockAppliance(tx, id);
    if (!appliance) {
      throw notFound();
    }
    const recipeIds = await clearRecipeAppliance(tx, id);
    await deleteAppliance(tx, id);
    return { appliance, recipeIds };
  });
}

async function refusingTakenName<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error, APPLIANCE_NAME_UNIQUE)) {
      throw refuse('appliance_exists', 'Този уред вече е в списъка');
    }
    throw error;
  }
}
