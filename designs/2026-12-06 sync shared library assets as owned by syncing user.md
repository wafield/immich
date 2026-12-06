# Sync Shared Library Assets as Owned by Syncing User

## Overview & Motivation

In upstream Immich, the mobile app's SQLite (Drift) database tracks which local photos/videos still need to be uploaded by joining `local_asset_entity` against `remote_asset_entity` in `BackupRepository`:

```sql
FROM local_asset_entity lae
LEFT JOIN main.remote_asset_entity rae
    ON lae.checksum = rae.checksum AND rae.owner_id = ?1
```

A local asset is only considered backed up when `remote_asset_entity` contains a matching `checksum` **with `owner_id = currentUserId`**. Neither `200 DUPLICATE` upload responses nor Partner/Album sync rows with another user's `ownerId` satisfy `rae.owner_id = ?1`.

In this fork, shared external libraries (`library.shared = true`) already treat all users as co-owners on the server (commit `94c739cba`) and reject uploads whose checksum already exists in a shared library (commit `79174e5e0`). However, because `AssetSync.getUpserts()` only streamed rows where `asset.ownerId = options.userId`, a non-owner's iOS/Android app never stored those shared-library assets under `owner_id = currentUserId`. On every app restart, all matching local files (e.g., 2,000 duplicates already stored in a shared library) re-appeared in the upload queue, repeatedly hitting the server's duplicate check.

Mutating `asset.ownerId` in PostgreSQL during duplicate upload was rejected because it causes an ownership ping-pong loop when two users share photos on their phones, corrupts `asset_face.ownerId` triggers, leaves `asset_exif` / `stack` / `asset_edit` out of sync, and still requires a full upload pass first.

Instead, this change solves the issue **purely server-side** (compatible with stock App Store / Play Store mobile clients) by:
1. Streaming assets from active shared libraries (`library.shared = true AND library.deletedAt IS NULL`) to every user in `AssetV2` (and their companion EXIF, edits, OCR, and stacks) while **leaving `asset.ownerId` untouched in PostgreSQL**.
2. Projecting `ownerId: options.userId` in the serialized `AssetV2` / `AlbumAsset*V2` / `StackV1` sync payloads so each mobile client stores them in SQLite with `owner_id = currentUserId` — eliminating duplicate re-uploads immediately on sync and displaying shared-library assets in everyone's mobile timeline.

---

## Upstream vs. Custom Behavior

| Aspect | Upstream Immich | Custom Behavior |
|---|---|---|
| `AssetSync` (`AssetsV2`) | Streams only `asset.ownerId = userId` | Streams `asset.ownerId = userId` OR assets in active shared libraries, projecting `ownerId: userId` in `SyncAssetV2` |
| `AssetExifSync` / `AssetEditSync` / `AssetOcrSync` | Scoped to `asset.ownerId = userId` | Also includes assets in active shared libraries |
| `StackSync` (`StacksV1`) | Streams only `stack.ownerId = userId` | Streams `stack.ownerId = userId` OR stacks whose `primaryAssetId` is in an active shared library, projecting `ownerId: userId` |
| `PartnerAssetsSync` / `PartnerAssetExifsSync` / `PartnerStackSync` | Streams all partner-owned assets/stacks | Excludes items in active shared libraries (or `isShared = true` deletes) so they don't overwrite `owner_id` back to the real owner |
| `AlbumAssetSync` (`AlbumAssetsV2`) | Always emits real `asset.ownerId` and hides `isFavorite` when `asset.ownerId != userId` | Projects `ownerId: userId` and preserves `isFavorite` when the asset is in an active shared library |
| `asset_audit` / `stack_audit` | Only records `(assetId, ownerId)` / `(stackId, userId)` | Adds `isShared` boolean column snapshotted at `DELETE` time by `asset_delete_audit` / `stack_delete_audit` |
| Toggling `library.shared` | Updates `library` row only | Calls `SessionRepository.markAllPendingSyncReset()` so mobile clients perform a clean re-sync |

---

## Data Schema & Migrations

### 1. Audit Table Columns
- **`server/src/schema/tables/asset-audit.table.ts`** (`AssetAuditTable`):
  - Added `isShared!: Generated<boolean>` (`boolean NOT NULL DEFAULT false`).
- **`server/src/schema/tables/stack-audit.table.ts`** (`StackAuditTable`):
  - Added `isShared!: Generated<boolean>` (`boolean NOT NULL DEFAULT false`).

### 2. Trigger Functions (`server/src/schema/functions.ts`)
- **`asset_delete_audit`**:
  ```sql
  BEGIN
    INSERT INTO asset_audit ("assetId", "ownerId", "isShared")
    SELECT o."id", o."ownerId", COALESCE(l."shared", false)
    FROM OLD o
    LEFT JOIN library l ON l."id" = o."libraryId";
    RETURN NULL;
  END
  ```
- **`stack_delete_audit`**:
  ```sql
  BEGIN
    INSERT INTO stack_audit ("stackId", "userId", "isShared")
    SELECT o."id", o."ownerId", COALESCE(l."shared", false)
    FROM OLD o
    LEFT JOIN asset a ON a."id" = o."primaryAssetId"
    LEFT JOIN library l ON l."id" = a."libraryId";
    RETURN NULL;
  END
  ```
- **Why `l."deletedAt" IS NULL` is intentionally NOT checked inside the triggers**: `LibraryService.handleDeleteLibrary` calls `libraryRepository.softDelete(id)` before queueing `JobName.AssetDelete` for all assets in that library. Because `isShared` reflects whether the library had `shared = true` when the asset/stack was deleted, non-owners who already synced those assets still receive `AssetDeleteV1` / `StackDeleteV1` even after the library is soft-deleted.

### 3. Migration & `ORDER`
- **`server/src/schema/migrations/1796578800000-AddIsSharedToAuditTables.ts`**:
  - Adds `"isShared" boolean NOT NULL DEFAULT false` to `"asset_audit"` and `"stack_audit"`.
  - Replaces `asset_delete_audit()` and `stack_delete_audit()` and updates their JSON definitions in `"migration_overrides"`.
  - Marks existing sessions for sync reset when an active shared library exists:
    ```sql
    UPDATE "session"
    SET "isPendingSyncReset" = true
    WHERE EXISTS (SELECT 1 FROM "library" WHERE "shared" = true AND "deletedAt" IS NULL);
    ```
  - `down(db)` restores the original trigger functions/overrides and drops both `isShared` columns.
- **`server/src/schema/migrations/ORDER`**:
  - Appends `1796578800000-AddIsSharedToAuditTables`.

---

## Key Code Changes

### Sync Queries (`server/src/repositories/sync.repository.ts`)
- Added shared-library query helpers:
  - `inActiveSharedLibrary()`: `EXISTS` check against `library` where `library.id = asset.libraryId`, `library.shared = true`, and `library.deletedAt IS NULL`.
  - `isOwnedOrInSharedLibrary(userId)`: `asset.ownerId = userId OR inActiveSharedLibrary()`.
  - `isStackInActiveSharedLibrary()`: `EXISTS` check joining `asset` (`asset.id = stack.primaryAssetId`) and active shared `library`.
- **`AssetSync`**:
  - `getUpserts`: filters by `isOwnedOrInSharedLibrary(options.userId)`.
  - `getDeletes`: filters by `ownerId = options.userId OR isShared = true`.
- **`PartnerAssetsSync`**, **`PartnerAssetExifsSync`**, **`PartnerStackSync`**:
  - Exclude active shared-library items (`NOT inActiveSharedLibrary()` / `NOT isStackInActiveSharedLibrary()`) in `getUpserts` and `getBackfill`, and filter `getDeletes` with `isShared = false`.
- **`AlbumAssetSync`** (`getBackfill`, `getUpdates`, `getCreates`):
  - Uses `isOwnedOrInSharedLibrary(userId)` in the `isFavorite` `CASE` expression.
  - Selects `inActiveSharedLibrary().as('isShared')` so `SyncService` can project `ownerId` for shared-library album assets.
- **`AssetExifSync`**, **`AssetEditSync`**, **`AssetOcrSync`**:
  - Expanded `getUpserts` (and `getDeletes` for edits/OCR) to use `isOwnedOrInSharedLibrary(...)`.
- **`StackSync`**:
  - `getUpserts`: filters by `ownerId = options.userId OR isStackInActiveSharedLibrary()`.
  - `getDeletes`: filters by `userId = options.userId OR isShared = true`.
- **`AssetMetadataSync`**:
  - Intentionally kept scoped to `asset.ownerId = userId` because `iCloudId` metadata is Apple-account/device-specific.

### Sync Stream Projection (`server/src/services/sync.service.ts`)
- **`syncAssetsV2`**: passes `{ ...data, ownerId: options.userId }` to `mapSyncAssetV2`.
- **`syncAlbumAssetsV2`**: strips `isShared` from the serialized payload and emits `ownerId: isShared ? options.userId : data.ownerId` across backfill, update, and create streams.
- **`syncStackV1`**: emits `{ ...data, ownerId: options.userId }`.

### Sync Reset on Library Share Toggle
- **`server/src/repositories/session.repository.ts`**:
  - Added `markAllPendingSyncReset()`, setting `isPendingSyncReset = true` on all `session` rows.
- **`server/src/services/library.service.ts`**:
  - In `update(id, dto)`, if `dto.shared !== undefined && dto.shared !== currentLibrary.shared`, calls `await this.sessionRepository.markAllPendingSyncReset()`.

### Tests
- **`server/src/services/library.service.spec.ts`**: Unit tests verifying `markAllPendingSyncReset` is called only when `shared` actually changes.
- **`server/test/medium/specs/sync/`**: Medium integration tests in `sync-asset.spec.ts`, `sync-partner-asset.spec.ts`, `sync-partner-asset-exif.spec.ts`, `sync-album-asset.spec.ts`, `sync-asset-exif.spec.ts`, `sync-asset-edit.spec.ts`, `sync-asset-ocr.spec.ts`, `sync-stack.spec.ts`, and `sync-partner-stack.spec.ts`.

---

## Interactions & Edge Cases

- **Partner Sharing & Shared Albums (`SYNC_TYPES_ORDER`)**: `AssetsV2` runs before `PartnerAssetsV2` and `AlbumAssetsV2`, and mobile SQLite uses `ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id`. Excluding shared-library items from `PartnerAssetsSync` and projecting `ownerId` in `AlbumAssetsV2` prevents later sync stages from overwriting `owner_id` back to the real owner.
- **Stacked Shared-Library Assets**: Mobile's `merged_asset.drift` joins `remote_asset_entity` against `stack_entity` and hides non-primary assets (`rae.stack_id IS NULL OR rae.id = se.primary_asset_id`). Syncing shared-library stacks in `StackSync` with projected `ownerId` ensures stacked shared-library photos remain visible on mobile timelines.
- **Mobile SQLite Unique Index (`UQ_remote_assets_owner_library_checksum`)**: Mobile enforces `UNIQUE (owner_id, library_id, checksum) WHERE library_id IS NOT NULL`. Because commit `79174e5e0` prevents uploading duplicates into a shared library, new duplicates cannot arise. However, if a database has **pre-existing** duplicate rows in the *same* shared library with identical `(libraryId, checksum)` under two different `ownerId`s, projecting both with `ownerId = options.userId` will trigger a SQLite unique constraint error during sync. Check and clean up any pre-existing duplicates before syncing:
  ```sql
  SELECT a."libraryId", encode(a.checksum, 'hex') AS checksum_hex, COUNT(*)
  FROM asset a
  JOIN library l ON l.id = a."libraryId"
  WHERE l.shared = true AND l."deletedAt" IS NULL
  GROUP BY a."libraryId", a.checksum
  HAVING COUNT(*) > 1;
  ```
- **Live WebSocket Upload Events**: `JobService` still emits `AssetUploadReadyV2` only to `asset.ownerId`; other users receive newly uploaded shared-library assets on their next sync stream.
- **Android `manageLocalMediaAndroid`**: If an Android user enables two-way local media deletion (`manageLocalMediaAndroid`), deleting/trashing a shared-library asset will also trash any matching local copy on their device.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich changes, verify:
1. `AssetAuditTable` and `StackAuditTable` retain `isShared` (`boolean`, default `false`), and `asset_delete_audit` / `stack_delete_audit` in `server/src/schema/functions.ts` continue populating `isShared` via `LEFT JOIN library` without filtering `library.deletedAt`.
2. `1796578800000-AddIsSharedToAuditTables` remains present in `server/src/schema/migrations/` and listed in `server/src/schema/migrations/ORDER`.
3. `SyncRepository` (`sync.repository.ts`) retains `inActiveSharedLibrary`, `isOwnedOrInSharedLibrary`, and `isStackInActiveSharedLibrary` across `AssetSync`, `PartnerAssetsSync`, `PartnerAssetExifsSync`, `AlbumAssetSync`, `AssetExifSync`, `AssetEditSync`, `AssetOcrSync`, `StackSync`, and `PartnerStackSync` (`AssetMetadataSync` remains owner-only).
4. `SyncService` (`sync.service.ts`) continues projecting `ownerId: options.userId` in `syncAssetsV2`, `syncStackV1`, and (when `isShared` is true) `syncAlbumAssetsV2`, without leaking `isShared` into the serialized `SyncAssetV2` payload.
5. `LibraryService.update` continues calling `sessionRepository.markAllPendingSyncReset()` whenever `library.shared` toggles.
6. All unit and medium sync tests (`server/test/medium/specs/sync/*.spec.ts`) continue to pass.
