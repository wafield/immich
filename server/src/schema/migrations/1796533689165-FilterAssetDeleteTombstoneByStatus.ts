import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE OR REPLACE FUNCTION asset_delete_tombstone()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO deleted_asset_tombstone ("assetId", "ownerId", "checksum")
      SELECT DISTINCT ON ("ownerId", "checksum") "id", "ownerId", "checksum"
      FROM OLD
      WHERE "status" IN ('trashed', 'deleted')
      ON CONFLICT ("ownerId", "checksum") DO NOTHING;
      RETURN NULL;
    END
  $$;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`CREATE OR REPLACE FUNCTION asset_delete_tombstone()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO deleted_asset_tombstone ("assetId", "ownerId", "checksum")
      SELECT DISTINCT ON ("ownerId", "checksum") "id", "ownerId", "checksum"
      FROM OLD
      ON CONFLICT ("ownerId", "checksum") DO NOTHING;
      RETURN NULL;
    END
  $$;`.execute(db);
}

