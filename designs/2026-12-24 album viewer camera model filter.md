# Album Viewer Camera Model Filter

## Overview & Motivation

In upstream Immich, the Album viewer toolbar (`#album-menu-bar`) provides album actions (share, map, cast, jump-to, etc.) but has no quick way to filter an album's timeline by camera model.

This feature adds a frontend-only camera filter dropdown (`CameraFilterMenu.svelte`) right next to `JumpToMenu` in the Album viewer toolbar, using the `model` array already returned by `GET /timeline/bucket`. It lets users filter the album timeline to:

- **All cameras** (default unfiltered view)
- Any distinct non-empty camera `model` present in the album (trimmed via `getCameraModelName(model)`, e.g., `ILCE-7M4`, `Canon EOS R6m2`)
- **Unknown**, shown only when the album contains at least one asset whose EXIF `model` is missing, empty, or whitespace-only (including assets where `make` is non-empty but `model` is empty)

The selected filter is kept strictly in component state and is not persisted in the URL.

---

## Upstream vs. Custom Behavior

| Aspect | Upstream Immich | Custom Behavior |
|---|---|---|
| `GET /timeline/bucket` API & SDK | Returns `model` (EXIF camera model) when metadata is visible | Unchanged (no server, OpenAPI, SDK, or schema changes) |
| `TimelineMonth` | Does not track per-month camera options | Collects unfiltered trimmed `model` names (plus `''` for missing/empty `model`) per month in `TimelineMonth.cameras` |
| `TimelineManagerOptions` / `isExcluded` | No camera filter option | Supports client-side `cameraFilter?: CameraFilter`, stripped before API calls so TanStack Query caches are reused |
| Scrubber months | Includes all `this.months` | Filters out loaded months with `assetsCount === 0` and refreshes scrubber months after each month loads |
| Album viewer toolbar (`#album-menu-bar`) | Has `JumpToMenu` only | Adds `CameraFilterMenu` dropdown next to `JumpToMenu` and updates the toolbar `items_count` label when a camera filter is active |
| Translations (`i18n/en.json`) | Has `camera`, `camera_model`, `unknown` | Adds `all_cameras` and `filter_by_camera` |

---

## Data Schema & Migrations

None. This is a purely frontend change with no database tables, columns, triggers, or server API changes.

---

## Key Code Changes

### Frontend Helpers & Timeline Manager
- **`web/src/lib/utils/camera-utils.ts`**: Exports `CameraFilter` (`{ type: 'camera'; name: string } | { type: 'unknown' }`), `getCameraModelName(model)` (returns `model?.trim() ?? ''`), and `matchesCameraFilter(asset, filter)`. `getCameraName(make, model)` remains untouched for `DetailPanel.svelte`.
- **`web/src/lib/managers/timeline-manager/types.ts`**: Adds `cameraFilter?: CameraFilter` to `TimelineManagerOptions` and re-exports `CameraFilter`.
- **`web/src/lib/managers/timeline-manager/timeline-month.svelte.ts`**: Adds `cameras: Set<string> = new SvelteSet()`, clears it on loader reset, and records `getCameraModelName(timelineAsset.model)` before calling `isExcluded`.
- **`web/src/lib/managers/timeline-manager/timeline-manager.svelte.ts`**:
  - Strips `cameraFilter` before calling `getTimeBucketsQuery` in `#initializeTimelineMonths()`.
  - Checks `matchesCameraFilter(asset, this.#options.cameraFilter)` in `isExcluded(asset)`.
  - Excludes loaded months with `assetsCount === 0` in `#createScrubberMonths()` and invokes `#createScrubberMonths()` when a month finishes loading in `loadTimelineMonth`.
- **`web/src/lib/managers/timeline-manager/internal/load-support.svelte.ts`**: Strips `cameraFilter` before calling `queryTimeBucket` so switching filters hits cached bucket responses immediately.

### Album Viewer UI & Translations
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/CameraFilterMenu.svelte`**: Fixed-position (`fixed z-70`) dropdown menu matching `JumpToMenu.svelte` to avoid clipping inside `#album-menu-bar`'s `overflow-x-auto overflow-y-hidden`. Displays `all_cameras`, sorted camera model names, and (when `hasUnknown` is true) `unknown` with `menuitemradio` semantics and active check indicator.
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/+page.svelte`**:
  - Manages `selectedCameraFilter` and `cachedCameraOptions` (reset when `albumId` changes).
  - Derives available models and `hasUnknown` from loaded `timelineManager.months` without clearing cached options during brief filter resets.
  - Passes `cameraFilter: selectedCameraFilter` into timeline `options` outside `SELECT_ASSETS` mode.
  - Clears selection and scrolls timeline to top (`timelineManager?.scrollTo(0)`) when the user changes the filter.
  - Renders `<CameraFilterMenu>` beside `<JumpToMenu>` and displays `timelineManager?.assetCount ?? 0` in the toolbar count badge when a filter is active.
- **`i18n/en.json`**: Adds `"all_cameras": "All cameras"` and `"filter_by_camera": "Filter by camera"` (reusing existing `"unknown": "Unknown"`).

### Tests
- **`web/test/common/data.ts`**: Adds `model` array to `MockData.timeBucket`.
- **`web/src/lib/utils/camera-utils.spec.ts`**: Adds unit tests for `getCameraModelName` and `matchesCameraFilter`.
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/CameraFilterMenu.spec.ts`**: Component tests covering button states, option lists, `unknown` toggling, selection display, and `onSelect` callbacks.
- **`web/src/lib/managers/timeline-manager/timeline-manager.svelte.spec.ts`**: Adds `cameraFilter` cases under `isExcluded`.
- **`web/src/routes/(user)/albums/[albumId=id]/[[photos=photos]]/[[assetId=id]]/page.spec.ts`**: Adds integration test confirming model-only options, non-empty `make` with empty `model` grouped under `unknown`, and resetting to `all_cameras`.

---

## Interactions & Edge Cases

- **Model-only matching**: Uses only the EXIF `model` field (trimmed). `make` is not fetched or concatenated in the Album viewer filter.
- **Unknown camera option**: `getCameraModelName` trims whitespace and returns `''` when `model` is null, undefined, empty, or whitespace-only — even if `make` is non-empty. The `Unknown` menu item is shown only when at least one asset in the album produces `''`.
- **Unfiltered camera option list without flicker**: `month.cameras` is populated before `isExcluded(timelineAsset)` runs, and `cachedCameraOptions` is only overwritten when at least one month is loaded, so switching between filters keeps all album models selectable and avoids button flicker.
- **Scrubber and Jump To alignment**: Loaded months with zero matching assets are omitted from `scrubberMonths`, and `JumpToMenu` derives `distinctAlbumDates` from loaded `month.timelineDays` (which already reflect the active filter).
- **Album navigation reset**: Navigating to a different album resets both `selectedCameraFilter` and `cachedCameraOptions`. The filter is not encoded in the URL.
- **Shared links / hidden metadata**: When `isMetadataHidden(auth)` is true, the server omits `model` from `getTimeBucket`; missing `model` values are safely treated as `null` (`''`).
- **Toolbar overflow clipping**: Because `#album-menu-bar` uses `overflow-x-auto overflow-y-hidden`, `CameraFilterMenu` renders its menu with `fixed` positioning computed from `getBoundingClientRect()`.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich updates, verify:

1. `web/src/lib/utils/camera-utils.ts` retains `CameraFilter`, `getCameraModelName`, and `matchesCameraFilter`.
2. `TimelineManagerOptions` retains `cameraFilter`, and `TimelineMonth` collects unfiltered `cameras` via `getCameraModelName(timelineAsset.model)` before `isExcluded`.
3. `TimelineManager.#initializeTimelineMonths` and `loadFromTimeBuckets` strip `cameraFilter` before calling `getTimeBucketsQuery` / `queryTimeBucket`, and `TimelineManager.isExcluded` applies `matchesCameraFilter`.
4. `TimelineManager.#createScrubberMonths` skips loaded months with `assetsCount === 0` and is invoked in `loadTimelineMonth` after loading.
5. Album `+page.svelte` renders `<CameraFilterMenu>` next to `<JumpToMenu>`, manages `selectedCameraFilter` and `cachedCameraOptions` (reset on `albumId` change), passes `cameraFilter` to timeline `options`, and shows filtered `timelineManager?.assetCount ?? 0` when active.
6. `i18n/en.json` retains `all_cameras` and `filter_by_camera`.
