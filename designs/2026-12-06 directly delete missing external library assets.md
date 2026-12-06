# Directly Delete Missing External Library Assets

## Overview & Motivation

In upstream Immich, when an external library scan detects that an asset's file is no longer accessible on disk (`stat` fails), Immich marks the asset with `isOffline: true` and `deletedAt: new Date()`, leaving the row in the database (effectively in a trashed/offline state) until `trash.days` elapse and the expired-trash cron cleans it up.

If a user moves or reorganizes files directly in a file browser outside Immich, that offline record causes friction:
1. The asset lingers in trash/offline until `trash.days` expire instead of disappearing immediately.
2. When the next library scan discovers the file at its new path, `LibraryService.handleSyncFiles` finds the old offline row with the matching checksum and skips importing the new path as a duplicate.

This change updates external library scanning so that **active assets missing from disk are immediately queued for permanent database removal** (without touching files on disk, since `deleteOnDisk: false`), rather than being marked offline/trashed to wait out `trash.days`. Additionally, per the tombstone filtering rule, these system-initiated removals do **not** create entries in `deleted_asset_tombstone`.

---

## Upstream vs. Custom Behavior

| Scenario | Upstream Immich | Custom Behavior |
|---|---|---|
| Active external library asset missing from disk during scan | Marked `isOffline = true`, `deletedAt = now()`, kept until `trash.days` expire | Immediately queued for `JobName.AssetDelete` with `{ id, deleteOnDisk: false }` (`status` remains `AssetStatus.Active`) |
| Previously offlined active asset still missing on subsequent scan | Returns `DO_NOTHING` while waiting for `trash.days` | Queued for `JobName.AssetDelete` (`deleteOnDisk: false`) |
| User-trashed asset (`status = Trashed`) missing from disk | Marked `isOffline = true` (keeps original `deletedAt`) | Unchanged: marked `isOffline = true` without overwriting `deletedAt`, preserving trash behavior and tombstone eligibility |
| Asset outside `importPaths` or matched by `exclusionPatterns` (file still on disk) | Marked `isOffline = true`, `deletedAt = now()` by `detectOfflineExternalAssets`; re-checked via `CHECK_OFFLINE` | Unchanged when file exists (`stat` succeeds); only missing-from-disk checks in `handleSyncAssets` trigger `DELETE` |

---

## When Missing-from-Disk Assets Are Detected

Missing external library files are detected through two mechanisms:

1. **External Library Scan (`LibraryService.handleSyncAssets`)**:
   - Triggered by the scheduled `CronJob.LibraryScan` (`LibraryScanQueueAll`) or a manual library scan (`LibraryService.queueScan`).
   - `handleQueueSyncAssets` streams library assets into `JobName.LibrarySyncAssets` batches; `handleSyncAssets` calls `this.storageRepository.stat(asset.originalPath)` on each asset in the batch.
   - Any active asset where `stat` fails is classified as `AssetSyncResult.DELETE` and queued for `JobName.AssetDelete` with `deleteOnDisk: false`.
2. **External Library File Watcher (`LibraryService.handleAssetRemoval`)**:
   - When `library.watch.enabled` is true, filesystem `unlink` events queue `JobName.LibraryRemoveAsset`.
   - `handleAssetRemoval` calls `this.assetRepository.remove(asset)` directly with `status = AssetStatus.Active`.

---

## Key Code Changes

### Repository Enum
- **`server/src/repositories/library.repository.ts`**:
  - Added `DELETE` member to `AssetSyncResult` (`DO_NOTHING`, `UPDATE`, `OFFLINE`, `CHECK_OFFLINE`, `DELETE`).

### Library Sync Service
- **`server/src/services/library.service.ts`**:
  - **`checkExistingAsset(asset, stat)`**: Updated the `if (!stat)` branch:
    - If `asset.status === AssetStatus.Deleted`: returns `AssetSyncResult.DO_NOTHING` (already queued for deletion).
    - If `asset.status === AssetStatus.Trashed`: marks `AssetSyncResult.OFFLINE` if not already offline, or `AssetSyncResult.DO_NOTHING` if already offline.
    - Otherwise (`AssetStatus.Active`, regardless of `asset.isOffline`): logs a debug message and returns `AssetSyncResult.DELETE`.
  - **`handleSyncAssets(job)`**:
    - Replaced `assetIdsToOffline` with `assetIdsToDelete`.
    - Handles `AssetSyncResult.DELETE` by collecting `asset.id` into `assetIdsToDelete`.
    - Queues deletion jobs in batch:
      ```ts
      this.jobRepository.queueAll(
        assetIdsToDelete.map((id) => ({ name: JobName.AssetDelete, data: { id, deleteOnDisk: false } })),
      )
      ```
    - Updated `remainingCount` and the batch progress log line to report `${assetIdsToDelete.length} deleted` alongside offlined/onlined/updated counts.

### Unit Tests
- **`server/src/services/library.service.spec.ts`**:
  - Updated `describe('handleSyncAssets')` tests to verify:
    - Missing or unreadable active assets immediately queue `JobName.AssetDelete` with `{ id: asset.id, deleteOnDisk: false }` and do not call `assetRepository.updateAll`.
    - Previously offlined active assets still missing from disk queue `JobName.AssetDelete` (`deleteOnDisk: false`).
    - Trashed missing assets still call `assetRepository.updateAll([asset.id], { isOffline: true })` without queueing deletion.
    - Offline trashed missing assets and `AssetStatus.Deleted` missing assets take no action.

---

## Interactions & Edge Cases

- **Execution via `JobName.AssetDelete` (`AssetService.handleAssetDeletion`)**:
  - Dissolves or updates any stack membership containing the asset.
  - Deletes the row from `asset` (cascading derived metadata/relations) and emits `AssetDelete` for WebSocket/sync clients.
  - Queues `JobName.FileDelete` only for Immich-generated artifacts (thumbnails, previews, encoded videos), leaving `originalPath` and any sidecar files untouched because `deleteOnDisk` is `false`.
  - If the asset had a unique `livePhotoVideoId` motion video, queues `JobName.AssetDelete` for it with `deleteOnDisk: false` as well.
- **No Tombstone Written**:
  - Because `checkExistingAsset` and `handleSyncAssets` do not change `asset.status` to `Trashed` or `Deleted`, the deleted row still has `status = 'active'` when `assetRepository.remove(asset)` executes.
  - As documented in [2026-12-06 deleted asset tombstone to prevent re-uploads.md](./2026-12-06%20deleted%20asset%20tombstone%20to%20prevent%20re-uploads.md), the `asset_delete_tombstone` trigger checks `WHERE "status" IN ('trashed', 'deleted')`, so missing-from-disk removals never add tombstones.
- **Moved External Files**:
  - Because `LibraryService.handleQueueSyncFiles` and `LibraryService.handleQueueSyncAssets` run asynchronously in queues, if a moved file's old record is still being processed while a scan discovers the new path, subsequent scans will succeed cleanly once `AssetDelete` has finished.
- **Offline Exclusion Paths vs. Unmounted Storage**:
  - Note that unlike upstream's `trash.days` grace period for unmounted network drives, this behavior removes missing active files on the first scan that fails `stat`. Ensure external storage mounts are online before running library scans.
  - Assets still accessible on disk that become excluded by import path or exclusion pattern rules are offlined by `AssetRepository.detectOfflineExternalAssets` (which checks paths without `stat`) rather than immediately deleted.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich changes, verify:
1. `AssetSyncResult.DELETE` remains present in `server/src/repositories/library.repository.ts`.
2. `LibraryService.checkExistingAsset` in `server/src/services/library.service.ts` continues returning `AssetSyncResult.DELETE` for missing `Active` assets (and preserving `Trashed` / `Deleted` branches).
3. `LibraryService.handleSyncAssets` continues queueing `JobName.AssetDelete` with `deleteOnDisk: false` for `AssetSyncResult.DELETE` items without setting `status` to `Trashed` or `Deleted`.
4. `LibraryService.handleAssetRemoval` continues removing unlinked assets directly without setting `status` to `Trashed` or `Deleted`.
5. `server/src/services/library.service.spec.ts` `handleSyncAssets` tests continue to cover immediate deletion queuing and pass.
