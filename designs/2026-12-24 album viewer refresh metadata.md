# Album Viewer Refresh Metadata

## Overview & Motivation

In upstream Immich, refreshing metadata on demand requires either:

- Calling the admin-only `PUT /jobs/metadataExtraction` endpoint for the entire library, or
- Manually multi-selecting assets in views such as Photos, Search, Folders, Recently Added, or Map and triggering **Refresh metadata** from the selection bar (`POST /assets/jobs`).

The Album viewer has neither an album-level refresh action nor a **Refresh metadata** item in its multi-select context menu. Users who modify files on disk (for example, updating EXIF timezone offsets) need a quick way to re-extract metadata for a single album or a selected subset of its assets without refreshing the entire library.

This feature adds both actions purely in the frontend using the existing `POST /assets/jobs` endpoint (`AssetJobName.RefreshMetadata`):

1. A **Refresh metadata** item in the Album viewer toolbar's **More** (`album_options`) menu that always refreshes all owned assets in the album, even when the camera model filter is active.
2. A **Refresh metadata** item (`Actions.RefreshMetadataJob`) in the Album viewer's multi-select context menu (`AssetSelectControlBar`) for refreshing a manually selected subset.

---

## Upstream vs. Custom Behavior

| Aspect | Upstream Immich | Custom Behavior |
|---|---|---|
| Server API / OpenAPI / SDK | `POST /assets/jobs` accepts `{ assetIds, name: 'refresh-metadata' }` | Unchanged (no server, DB, OpenAPI, SDK, or mobile changes) |
| `handleRunAssetJob` in `asset.service.ts` | File-private helper | Exported for reuse from the Album viewer |
| `getOwnedAssetsWithWarning` in `asset-utils.ts` | Accepts `TimelineAsset[]` | Accepts `Pick<TimelineAsset, 'id' \| 'ownerId' \| 'libraryId'>[]` |
| Album toolbar **More** menu (`album_options`) | Has Share, Pin, Options, Slideshow, Download, Select album cover, Delete/Leave | Adds **Refresh metadata** when `isEditor && album.assetCount > 0` |
| Album multi-select context menu (`AssetSelectControlBar`) | Omits `RefreshMetadataJob` | Adds `<hr />` and `<ActionMenuItem action={Actions.RefreshMetadataJob} />` when `assetMultiSelectManager.isAllUserOwned` |
| Translations (`i18n/en.json`) | Already defines `refresh_metadata`, `refreshing_metadata`, `errors.unable_to_submit_job` | Unchanged |

---

## Data Schema & Migrations

None. This is a purely frontend change with no database tables, columns, triggers, or server API changes.

---

## Key Code Changes

### Frontend Helpers
- **`web/src/lib/services/asset.service.ts`**: Exports existing `handleRunAssetJob(dto)` so the album-level action reuses `runAssetJobsMutation` and the `"Refreshing metadata"` toast without a confirmation prompt.
- **`web/src/lib/utils/asset-utils.ts`**: Widens `getOwnedAssetsWithWarning` parameter type to `Pick<TimelineAsset, 'id' | 'ownerId' | 'libraryId'>[]` so lightweight bucket entries can be passed directly (backwards-compatible with `TimelineAsset[]`).

### Album Viewer UI
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/+page.svelte`**:
  - Adds `isRefreshingMetadata` re-entrancy guard and `handleRefreshAlbumMetadata()`, which:
    1. Queries `getTimeBucketsQuery({ ...authManager.params, albumId: album.id })` and all corresponding `getTimeBucketQuery` responses directly, ensuring every asset in the album is gathered regardless of `selectedCameraFilter` or `timelineManager` loading state.
    2. Maps each bucket's `id`, `ownerId`, and `libraryId` entries and filters them with `getOwnedAssetsWithWarning(..., authManager.user)`.
    3. Submits `handleRunAssetJob({ name: AssetJobName.RefreshMetadata, assetIds })` immediately (no confirmation prompt) when at least one owned asset exists.
    4. Surfaces bucket-query failures via `handleError(error, $t('errors.unable_to_submit_job'))` without double-toasting mutation errors (which `MutationCache` already handles).
  - Adds `<MenuOption icon={mdiDatabaseRefreshOutline} text={$t('refresh_metadata')} onClick={handleRefreshAlbumMetadata} />` inside the album toolbar's `ButtonContextMenu` (`title={$t('album_options')}`), gated on `isEditor && album.assetCount > 0`.
  - Adds `<hr />` and `<ActionMenuItem action={Actions.RefreshMetadataJob} />` inside the `AssetSelectControlBar` context menu under `{#if assetMultiSelectManager.isAllUserOwned}`, matching the Photos page.

### Tests
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/page.spec.ts`**: Adds page tests covering:
  - Refreshing all owned assets across multiple months from the toolbar menu even while a camera model filter is active.
  - Skipping unowned assets in a shared album (and skipping the API call when an editor owns zero assets in the album).
  - Hiding **Refresh metadata** on empty albums and for read-only viewers.
  - Refreshing only the selected subset via the multi-select context menu.

---

## Interactions & Edge Cases

- **Camera filter bypass**: `handleRefreshAlbumMetadata` queries the unfiltered album time buckets directly rather than reading filtered `timelineManager` days, so all owned assets in the album are refreshed even while `selectedCameraFilter` is active.
- **Shared albums and ownership**: `POST /assets/jobs` enforces `Permission.AssetUpdate` for every submitted ID and rejects the entire request if any ID is not updatable by the caller. Filtering through `getOwnedAssetsWithWarning` preserves both directly owned assets and assets in shared libraries (via `isAssetOwner`), skips unowned assets, and warns the user when any are skipped.
- **Re-entrancy guard**: `isRefreshingMetadata` prevents duplicate `runAssetJobs` calls while bucket queries or the submission are in flight.
- **Visibility gating**: The toolbar menu option is shown only when `isEditor && album.assetCount > 0`. Note that the parent `ButtonContextMenu` is already rendered only for `isOwned || containsEditors`, so read-only viewers do not see it.
- **Multi-select subset refresh**: Selecting a subset of owned assets and clicking **Refresh metadata** in `AssetSelectControlBar`'s menu sends `AssetJobName.RefreshMetadata` for only the selected IDs, shows the toast, and clears the selection.
- **Locked EXIF properties / sidecars**: On the server, `MetadataService.handleMetadataExtraction` calls `upsertExif` with `lockedPropertiesBehavior: 'skip'`. Fields previously edited inside Immich (locked properties / `.xmp` sidecar overrides) are not overwritten by **Refresh metadata**.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich updates, verify:

1. `web/src/lib/services/asset.service.ts` exports `handleRunAssetJob`.
2. `web/src/lib/utils/asset-utils.ts` keeps `getOwnedAssetsWithWarning` accepting `Pick<TimelineAsset, 'id' | 'ownerId' | 'libraryId'>[]`.
3. Album `+page.svelte` retains `handleRefreshAlbumMetadata`, its `isRefreshingMetadata` guard, and the `getTimeBucketsQuery`/`getTimeBucketQuery` imports (unfiltered by `selectedCameraFilter`).
4. Album `+page.svelte` renders the **Refresh metadata** `MenuOption` inside the toolbar `album_options` menu gated by `isEditor && album.assetCount > 0`.
5. Album `+page.svelte` renders `<hr />` and `<ActionMenuItem action={Actions.RefreshMetadataJob} />` inside `AssetSelectControlBar`'s `{#if assetMultiSelectManager.isAllUserOwned}` block.
6. Album `page.spec.ts` retains the refresh metadata tests.
