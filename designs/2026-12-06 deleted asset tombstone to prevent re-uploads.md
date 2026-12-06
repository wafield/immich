# Deleted Asset Tombstone to Prevent Re-uploads

## Overview & Motivation

In upstream Immich, permanently deleting an asset completely removes its row from the `asset` table. When a mobile client later checks or attempts to upload the same file again (for example, if the asset still exists in the phone's local camera roll and was not deleted from the device), the server finds no matching `(ownerId, checksum)` row in `asset` and accepts the file as a brand-new upload.

This feature prevents previously permanently deleted assets from being re-uploaded by clients using **purely server-side changes** (requiring no mobile or web client changes). By recording a persistent tombstone of the deleted asset's `(ownerId, checksum)` pair and returning `AssetMediaStatus.DUPLICATE` during duplicate checks and uploads, mobile/web clients treat the file as already backed up on the server and skip re-uploading it.

In addition, the tombstone trigger was refined so that **only user-initiated deletions** create tombstones — system or external library removals (such as files missing from disk after being moved outside Immich) are excluded.

---

## Upstream vs. Custom Behavior

| Aspect | Upstream Immich | Custom Behavior |
|---|---|---|
| Permanent asset deletion | Removes row from `asset`; no record of checksum remains | `AFTER DELETE` trigger records `(assetId, ownerId, checksum)` in `deleted_asset_tombstone` when `status IN ('trashed', 'deleted')` |
| Upload check (`checkUpload` / `uploadAsset`) | Checks only active `asset` table by checksum | Checks active `asset` table first, then falls back to `deleted_asset_tombstone`; returns `AssetMediaStatus.DUPLICATE` if a tombstone exists |
| Missing-from-disk / unlinked external library files | N/A | Deleted with `status = 'active'` so no tombstone is written |

---

## Data Schema & Migrations

### 1. Table: `deleted_asset_tombstone`

Defined in `server/src/schema/tables/deleted-asset-tombstone.table.ts` (`DeletedAssetTombstoneTable`) and registered in `server/src/schema/index.ts` (both `ImmichDatabase` and `DB` interface):

- `id`: `uuid`, primary key (`@PrimaryGeneratedUuidV7Column()`, default `immich_uuid_v7()`)
- `assetId`: `uuid`, nullable (`assetId?: string | null`) — preserves the original deleted asset ID to return in `DUPLICATE` responses when available
- `ownerId`: `uuid`, NOT NULL, foreign key to `user(id)` (`ON UPDATE CASCADE ON DELETE CASCADE`)
- `checksum`: `bytea`, NOT NULL — SHA-1 asset checksum
- `deletedAt`: `timestamp with time zone`, NOT NULL, default `clock_timestamp()`
- **Unique Index**: `UQ_deleted_asset_tombstone_owner_checksum` on `("ownerId", "checksum")`

### 2. Trigger Function: `asset_delete_tombstone`

Defined in `server/src/schema/functions.ts` and attached to `AssetTable` in `server/src/schema/tables/asset.table.ts` via:

```ts
@AfterDeleteTrigger({
  scope: 'statement',
  function: asset_delete_tombstone,
  referencingOldTableAs: 'old',
  when: 'pg_trigger_depth() = 0',
})
```

Trigger SQL body:

```sql
BEGIN
  INSERT INTO deleted_asset_tombstone ("assetId", "ownerId", "checksum")
  SELECT DISTINCT ON ("ownerId", "checksum") "id", "ownerId", "checksum"
  FROM OLD
  WHERE "status" IN ('trashed', 'deleted')
  ON CONFLICT ("ownerId", "checksum") DO NOTHING;
  RETURN NULL;
END
```

### 3. Migrations & `ORDER`

1. `server/src/schema/migrations/1794161516821-AddDeletedAssetTombstoneTable.ts`
   - Creates `deleted_asset_tombstone`, `UQ_deleted_asset_tombstone_owner_checksum`, the initial `asset_delete_tombstone()` trigger function, and the `asset_delete_tombstone` `AFTER DELETE` trigger on `asset`.
2. `server/src/schema/migrations/1796533689165-FilterAssetDeleteTombstoneByStatus.ts`
   - Updates `asset_delete_tombstone()` with `WHERE "status" IN ('trashed', 'deleted')`.
3. `server/src/schema/migrations/ORDER`
   - Must contain both entries in order (`1794161516821-AddDeletedAssetTombstoneTable`, `1796533689165-FilterAssetDeleteTombstoneByStatus`).

---

## Key Code Changes

### Repository Layer
- **`server/src/repositories/asset.repository.ts`**:
  - `getDeletedAssetTombstone(ownerId: string, checksum: Buffer)`: queries `deleted_asset_tombstone` for `(ownerId, checksum)` and returns `{ id, assetId }` if found.
- **`server/test/repositories/asset.repository.mock.ts`**:
  - Includes `getDeletedAssetTombstone: vitest.fn()` mock method.

### Upload & Duplicate Detection
- **`server/src/services/asset-media.service.ts`**:
  - `getUploadAssetIdByChecksum(auth, checksum)`: if `assetRepository.getUploadAssetIdByChecksum` finds no existing asset, calls `assetRepository.getDeletedAssetTombstone(auth.user.id, bufferChecksum)`. If found, returns `{ id: tombstone.assetId ?? tombstone.id, status: AssetMediaStatus.DUPLICATE }`.
  - `uploadAsset(auth, dto, file, ...)`: safeguard check after duplicate asset lookup; calls `assetRepository.getDeletedAssetTombstone(auth.user.id, file.checksum)`. If a tombstone exists, queues `JobName.FileDelete` to remove the newly uploaded file(s) from disk, logs `Duplicate asset upload rejected (tombstone check): deleted asset ${id}`, and returns `{ status: AssetMediaStatus.DUPLICATE, id }`.

### Live Photo Motion Video Deletion
- **`server/src/services/asset.service.ts`**:
  - `handleAssetDeletion(job)`: when an asset with `livePhotoVideoId` is deleted and `getLivePhotoCount(asset.livePhotoVideoId) === 0`, if `deleteOnDisk` is `true`, updates the orphaned motion video's status to `AssetStatus.Deleted` via `this.assetRepository.updateAll([asset.livePhotoVideoId], { status: AssetStatus.Deleted })` before queueing `JobName.AssetDelete` for it. This ensures the motion component of a user-deleted Live Photo also satisfies `status IN ('trashed', 'deleted')` and receives a tombstone.

### Tests
- **`server/src/services/asset-media.service.spec.ts`**: Unit tests covering `getUploadAssetIdByChecksum` and `uploadAsset` returning `AssetMediaStatus.DUPLICATE` when a tombstone exists.
- **`server/src/services/asset.service.spec.ts`**: Unit test assertions in `handleAssetDeletion` verifying `status: AssetStatus.Deleted` is set on orphaned Live Photo motion videos when `deleteOnDisk` is `true`, and skipped when `false`.

---

## Excluding Non-User & Missing-from-Disk Deletions

Initially, `asset_delete_tombstone` fired unconditionally for every `DELETE FROM asset`. However, moving or renaming files directly in an external library outside Immich causes Immich to lose track of those paths and remove the old asset records, which would be re-indexed on the next scan. Recording tombstones for such removals pollutes `deleted_asset_tombstone` and would wrongly block future mobile/web uploads of those checksums.

Filtering by `WHERE "status" IN ('trashed', 'deleted')` cleanly separates user deletions from system/disk-sync removals:

| Deletion Path | `status` at `DELETE` Time | Tombstone Created? |
|---|---|---|
| Manual permanent delete (`force: true`) | `'deleted'` | Yes |
| Empty trash (`TrashService.empty`) | `'deleted'` | Yes |
| Expired trash auto-cleanup (`AssetService.handleAssetDeletionCheck`) | `'trashed'` | Yes |
| Orphaned Live Photo motion video on user delete | `'deleted'` | Yes |
| Missing-from-disk external library removal (`LibraryService.handleSyncAssets`) | `'active'` | No |
| External library file watcher `onUnlink` (`LibraryService.handleAssetRemoval`) | `'active'` | No |
| Whole external library deletion (`LibraryService.handleDeleteLibrary`) | `'active'` | No |
| Failed upload cleanup rollback (`AssetMediaService.uploadAsset`) | `'active'` | No |

Note: External library scanning (`LibraryService.handleSyncFiles`) does not consult `deleted_asset_tombstone`; only upload endpoints (`AssetMediaService`) check tombstones.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich changes, verify:
1. `DeletedAssetTombstoneTable` remains defined in `server/src/schema/tables/deleted-asset-tombstone.table.ts` and registered in `server/src/schema/index.ts`.
2. `asset_delete_tombstone` remains in `server/src/schema/functions.ts` with `WHERE "status" IN ('trashed', 'deleted')`, and the `@AfterDeleteTrigger` remains attached to `AssetTable` in `server/src/schema/tables/asset.table.ts`.
3. Both migrations (`1794161516821-AddDeletedAssetTombstoneTable` and `1796533689165-FilterAssetDeleteTombstoneByStatus`) remain listed in `server/src/schema/migrations/ORDER`.
4. `AssetMediaService.getUploadAssetIdByChecksum` and `AssetMediaService.uploadAsset` continue checking `assetRepository.getDeletedAssetTombstone(...)` before accepting new uploads.
5. `AssetService.handleAssetDeletion` continues marking orphaned Live Photo motion videos as `AssetStatus.Deleted` when `deleteOnDisk` is `true`, and `assetRepository.remove` / `AssetService.handleAssetDeletion` preserves the `status` value of incoming rows.
6. Upload and deletion unit tests in `asset-media.service.spec.ts` and `asset.service.spec.ts` continue to pass.
