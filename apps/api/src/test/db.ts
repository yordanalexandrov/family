import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { expect, vi } from 'vitest';
import { closeDb, createDb, type Db, type DbExecutor } from '../db/client.js';
import { dataMigrations } from '../db/seed/migrations.js';

/** The throwaway Postgres server from `docker compose -p family-test --profile test up -d postgres-test`. */
const TEST_SERVER_URL =
  process.env.DATABASE_URL_TEST ??
  'postgres://family:test@127.0.0.1:5433/family';

/**
 * The test database of this worker: same server, own database `family_<hash of the checkout path>_w<worker>`, so neither
 * parallel worktrees nor the spec files Vitest runs in parallel truncate each other's tables. A worker runs one file at a
 * time and the next run reuses the number. Created by {@link ensureTestDatabase}.
 */
export const TEST_DATABASE_URL = (() => {
  const checkout = fileURLToPath(new URL('../../../..', import.meta.url));
  const url = new URL(TEST_SERVER_URL);
  const hash = createHash('sha256').update(checkout).digest('hex').slice(0, 12);
  url.pathname = `/family_${hash}_w${process.env.VITEST_POOL_ID ?? 1}`;
  return url.href;
})();

/** Creates this worker's test database on the test server when it is not there yet. */
export async function ensureTestDatabase(): Promise<void> {
  const name = new URL(TEST_DATABASE_URL).pathname.slice(1);
  const client = new pg.Client({ connectionString: TEST_SERVER_URL });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      'select 1 from pg_database where datname = $1',
      [name],
    );
    if (!rowCount) {
      await client.query(`create database "${name}"`).catch((error) => {
        // 42P04 duplicate_database: another run of this checkout created it first.
        if (error?.code !== '42P04') throw error;
      });
    }
  } finally {
    await client.end();
  }
}

let db: Db | undefined;

/** One pool to the test database per worker; `src/test/setup.ts` migrates it and closes it. */
export function testDb(): Db {
  db ??= createDb(TEST_DATABASE_URL);
  return db;
}

export async function closeTestDb(): Promise<void> {
  if (db) {
    await closeDb(db);
    db = undefined;
  }
}

/**
 * Empties every application table (all of `public`; Drizzle keeps its own in schema `drizzle`)
 * and re-applies the data migrations, so each test starts from the migrated state.
 */
export async function resetDatabase(db: Db): Promise<void> {
  const { rows } = await db.execute<{ table_name: string }>(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
  `);
  if (rows.length > 0) {
    const tables = sql.join(
      rows.map((row) => sql.identifier(row.table_name)),
      sql`, `,
    );
    await db.execute(sql`truncate ${tables} restart identity cascade`);
  }
  // The pool runs each file as one simple-protocol query, so several statements are fine.
  // The data migrations (`<n>_seed_*`: Дани and Поли, the seed ingredients) are idempotent (`on conflict do nothing`).
  for (const migration of await dataMigrations()) {
    await db.$client.query(await readFile(migration.path, 'utf8'));
  }
}

/**
 * Runs a migration of `apps/api/drizzle` again, found by the end of its name (`_recipe_step_object`), not its number:
 * the setup ran it once over empty tables, so a spec that stores rows in their old shape runs it over them. One that has
 * to bring an old column back first does both in one transaction, so that a failure leaves the migrated schema.
 */
export async function rerunMigration(
  db: DbExecutor,
  nameEnd: string,
): Promise<void> {
  const drizzle = new URL('../../drizzle/', import.meta.url);
  const file = (await readdir(drizzle)).find((name) =>
    name.endsWith(`${nameEnd}.sql`),
  );
  if (!file) {
    throw new Error(`no migration *${nameEnd}.sql`);
  }
  const text = await readFile(new URL(file, drizzle), 'utf8');
  for (const statement of text.split('--> statement-breakpoint')) {
    await db.execute(sql.raw(statement));
  }
}

/**
 * Until exactly `count` queries on this worker's database wait for a lock: a spec that holds a row knows then that the
 * calls it started are under way together, instead of hoping that they overlap.
 */
export function waitingForLock(db: Db, count: number): Promise<void> {
  return vi.waitFor(
    async () => {
      const { rows } = await db.execute(sql`
        select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`);
      expect(rows).toHaveLength(count);
    },
    { timeout: 3_000, interval: 20 },
  );
}

/**
 * Starts `first`, which must stop at the row of recipe `heldId`, and only then `second`, which must wait for `first`;
 * both go on once the row is let go. Answers what they answered.
 */
export async function overlapping<A, B>(
  db: Db,
  heldId: string,
  first: () => PromiseLike<A>,
  second: () => PromiseLike<B>,
): Promise<[A, B]> {
  const running = await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from recipe where id = ${heldId} for update`);
    // `inject` sends nothing until it is awaited, hence `Promise.resolve`.
    const started = Promise.resolve(first());
    await waitingForLock(db, 1);
    const next = Promise.resolve(second());
    await waitingForLock(db, 2);
    return [started, next] as const;
  });
  return Promise.all(running);
}
