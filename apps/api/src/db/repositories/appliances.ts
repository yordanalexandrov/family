import type { Appliance, CreateAppliance } from '@family/shared';
import { asc, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../client.js';
import { appliance } from '../schema/appliance.js';

/** The unique index that keeps a name once in any case. */
export const APPLIANCE_NAME_UNIQUE = 'appliance_name_unique';

const columns = {
  id: appliance.id,
  name: appliance.name,
  enabled: appliance.enabled,
};

/** In the order they were added. */
export function listAppliances(db: DbExecutor): Promise<Appliance[]> {
  return db
    .select(columns)
    .from(appliance)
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
 * {@link findApplianceByName} with the row locked `FOR SHARE` until the transaction ends: a recipe that takes the name
 * is written before a rename ({@link lockAppliance}), which then renames it there too, or sees the new name.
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
  values: CreateAppliance,
): Promise<Appliance> {
  const [row] = await db.insert(appliance).values(values).returning(columns);
  if (!row) {
    throw new Error('insert into appliance returned no row');
  }
  return row;
}

/**
 * The appliance with its row locked until the transaction ends, so that its name holds while the recipes are renamed;
 * `undefined` when there is no such appliance.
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

/** The deleted appliance; `undefined` when there was no such. */
export async function deleteAppliance(
  db: DbExecutor,
  id: string,
): Promise<Appliance | undefined> {
  const [row] = await db
    .delete(appliance)
    .where(eq(appliance.id, id))
    .returning(columns);
  return row;
}
