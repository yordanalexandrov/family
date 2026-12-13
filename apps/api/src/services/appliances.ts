import type { Appliance, CreateAppliance } from '@family/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation } from '../db/errors.js';
import {
  APPLIANCE_NAME_UNIQUE,
  deleteAppliance,
  findApplianceByName,
  insertAppliance,
  listAppliances,
  lockAppliance,
  updateAppliance,
} from '../db/repositories/appliances.js';
import { renameRecipeAppliance } from '../db/repositories/recipes.js';
import { NotFoundError, refuse } from './errors.js';

function notFound(): NotFoundError {
  return new NotFoundError('Няма такъв уред');
}

/** GLOSSARY: Уред. In the order they were added. */
export function getAppliances(db: Db): Promise<Appliance[]> {
  return listAppliances(db);
}

/** The appliance that takes `name`, in any case; `undefined` when the name is free. */
export function getApplianceByName(
  db: Db,
  name: string,
): Promise<Appliance | undefined> {
  return findApplianceByName(db, name);
}

/** A name the household has already, in any case, is a `ConflictError` `appliance_exists`. */
export function addAppliance(
  db: Db,
  input: CreateAppliance,
): Promise<Appliance> {
  return refusingTakenName(() => insertAppliance(db, input));
}

/**
 * Turns an appliance on or off and/or renames it. A new name goes to the recipes that carry the old one as well, the
 * archived too, in the same transaction (ADR-0017); `renamedInRecipes` counts them. Recipe suggestions keep the old
 * name. A name of another appliance, in any case, is a `ConflictError` `appliance_exists`.
 */
export async function changeAppliance(
  db: Db,
  id: string,
  change: { name?: string; enabled?: boolean },
): Promise<{ appliance: Appliance; renamedInRecipes: number }> {
  return refusingTakenName(() =>
    db.transaction(async (tx) => {
      const before = await lockAppliance(tx, id);
      const appliance = before && (await updateAppliance(tx, id, change));
      if (!appliance) {
        throw notFound();
      }
      return {
        appliance,
        renamedInRecipes:
          appliance.name === before.name
            ? 0
            : await renameRecipeAppliance(tx, before.name, appliance.name),
      };
    }),
  );
}

/** Returns the removed appliance; the recipes keep its name. */
export async function removeAppliance(db: Db, id: string): Promise<Appliance> {
  const removed = await deleteAppliance(db, id);
  if (!removed) {
    throw notFound();
  }
  return removed;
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
