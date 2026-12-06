import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_audit" ADD "isShared" boolean NOT NULL DEFAULT false;`.execute(db);
  await sql`ALTER TABLE "stack_audit" ADD "isShared" boolean NOT NULL DEFAULT false;`.execute(db);
  await sql`CREATE OR REPLACE FUNCTION asset_delete_audit()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO asset_audit ("assetId", "ownerId", "isShared")
      SELECT o."id", o."ownerId", COALESCE(l."shared", false)
      FROM OLD o
      LEFT JOIN library l ON l."id" = o."libraryId";
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`CREATE OR REPLACE FUNCTION stack_delete_audit()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO stack_audit ("stackId", "userId", "isShared")
      SELECT o."id", o."ownerId", COALESCE(l."shared", false)
      FROM OLD o
      LEFT JOIN asset a ON a."id" = o."primaryAssetId"
      LEFT JOIN library l ON l."id" = a."libraryId";
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"asset_delete_audit","sql":"CREATE OR REPLACE FUNCTION asset_delete_audit()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      INSERT INTO asset_audit (\\"assetId\\", \\"ownerId\\", \\"isShared\\")\\n      SELECT o.\\"id\\", o.\\"ownerId\\", COALESCE(l.\\"shared\\", false)\\n      FROM OLD o\\n      LEFT JOIN library l ON l.\\"id\\" = o.\\"libraryId\\";\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_asset_delete_audit';`.execute(
    db,
  );
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"stack_delete_audit","sql":"CREATE OR REPLACE FUNCTION stack_delete_audit()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      INSERT INTO stack_audit (\\"stackId\\", \\"userId\\", \\"isShared\\")\\n      SELECT o.\\"id\\", o.\\"ownerId\\", COALESCE(l.\\"shared\\", false)\\n      FROM OLD o\\n      LEFT JOIN asset a ON a.\\"id\\" = o.\\"primaryAssetId\\"\\n      LEFT JOIN library l ON l.\\"id\\" = a.\\"libraryId\\";\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_stack_delete_audit';`.execute(
    db,
  );
  await sql`UPDATE "session" SET "isPendingSyncReset" = true WHERE EXISTS (SELECT 1 FROM "library" WHERE "shared" = true AND "deletedAt" IS NULL);`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`CREATE OR REPLACE FUNCTION asset_delete_audit()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO asset_audit ("assetId", "ownerId")
      SELECT "id", "ownerId"
      FROM OLD;
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`CREATE OR REPLACE FUNCTION stack_delete_audit()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO stack_audit ("stackId", "userId")
      SELECT "id", "ownerId"
      FROM OLD;
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"asset_delete_audit","sql":"CREATE OR REPLACE FUNCTION asset_delete_audit()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      INSERT INTO asset_audit (\\"assetId\\", \\"ownerId\\")\\n      SELECT \\"id\\", \\"ownerId\\"\\n      FROM OLD;\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_asset_delete_audit';`.execute(
    db,
  );
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"stack_delete_audit","sql":"CREATE OR REPLACE FUNCTION stack_delete_audit()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      INSERT INTO stack_audit (\\"stackId\\", \\"userId\\")\\n      SELECT \\"id\\", \\"ownerId\\"\\n      FROM OLD;\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_stack_delete_audit';`.execute(
    db,
  );
  await sql`ALTER TABLE "stack_audit" DROP COLUMN "isShared";`.execute(db);
  await sql`ALTER TABLE "asset_audit" DROP COLUMN "isShared";`.execute(db);
}
