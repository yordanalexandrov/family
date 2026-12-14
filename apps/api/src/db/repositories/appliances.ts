import type { Appliance, ListedAppliance } from '@family/shared';
import { asc, count, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import { appliance } from '../schema/appliance.js';
import { recipe } from '../schema/food.js';

/** The unique index that keeps a name once in any case. */
export const APPLIANCE_NAME_UNIQUE = 'appliance_name_unique';

const columns = {
  id: appliance.id,
  name: appliance.name,
  enabled: appliance.enabled,
};

/** In the order they were added, with how many recipes each has, the archived too. */
export function listAppliances(db: DbExecutor): Promise<ListedAppliance[]> {
  return db
    .select({ ...columns, recipeCount: count(recipe.id) })
    .from(appliance)
    .leftJoin(recipe, eq(recipe.applianceId, appliance.id))
    .groupBy(appliance.id)
    .orderBy(asc(appliance.createdAt), asc(appliance.id));
}

/** The names of the enabled appliances, in their order: what `recipe.suggest` gets. */
export async function listEnabledApplianceNames(
  db: DbExecutor,
): Promise<string[]> {
  const rows = await db
    .select({ name: appliance.name })
    .from(appliance)
    .where(eq(appliance.enabled, true))
    .orderBy(asc(appliance.createdAt), asc(appliance.id));
  return rows.map((row) => row.name);
}

/** The appliance with this name in any case, as {@link APPLIANCE_NAME_UNIQUE} compares them. */
export async function findApplianceByName(
  db: DbExecutor,
  name: string,
): Promise<Appliance | undefined> {
  const [row] = await db
    .select(columns)
    .from(appliance)
    .where(eq(sql`lower(${appliance.name})`, sql`lower(${name})`));
  return row;
}

/**
 * {@link findApplianceByName} with the row locked `FOR SHARE` until the transaction ends: nobody renames, turns off or
 * deletes the appliance before the recipe that takes it is written.
 */
export async function holdApplianceByName(
  db: DbExecutor,
  name: string,
): Promise<Appliance | undefined> {
  const [row] = await db
    .select(columns)
    .from(appliance)
    .where(eq(sql`lower(${appliance.name})`, sql`lower(${name})`))
    .for('share');
  return row;
}

export async function insertAppliance(
  db: DbExecutor,
  values: { name: string; enabled: boolean },
): Promise<Appliance> {
  const [row] = await db.insert(appliance).values(values).returning(columns);
  if (!row) {
    throw new Error('insert into appliance returned no row');
  }
  return row;
}

/**
 * The appliance with its row locked until the transaction ends, so that no recipe takes it while it is being deleted
 * ({@link holdApplianceByName}); `undefined` when there is no such appliance.
 */
export async function lockAppliance(
  db: DbExecutor,
  id: string,
): Promise<Appliance | undefined> {
  const [row] = await db
    .select(columns)
    .from(appliance)
    .where(eq(appliance.id, id))
    .for('update');
  return row;
}

/** Changes the given fields; `undefined` when there is no such appliance. */
export async function updateAppliance(
  db: DbExecutor,
  id: string,
  values: { name?: string; enabled?: boolean },
): Promise<Appliance | undefined> {
  const [row] = await db
    .update(appliance)
    .set(values)
    .where(eq(appliance.id, id))
    .returning(columns);
  return row;
}

/** A no-op for an unknown id. */
export async function deleteAppliance(
  db: DbExecutor,
  id: string,
): Promise<void> {
  await db.delete(appliance).where(eq(appliance.id, id));
}
