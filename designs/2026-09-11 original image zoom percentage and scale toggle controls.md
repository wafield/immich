# Original Image Zoom Percentage and Scale Toggle Controls

> Retrospective design document covering downstream commits `403a428df` ("Show zoom percentage when displaying original-size photos"), `d09567b5f` ("Zoom percentage shows actual image zoom ratio instead of always starts at 100%"), `60e98d568` ("Add 'scale to 100%' and 'scale to fit' buttons"), and the `v4.0.0` `pointer-events-auto` fix for upstream `#33468` (`abfb769b1`).

## Overview & Motivation

In upstream Immich, the photo viewer toolbar (`AssetViewerNavBar`) has a left back button and a right actions bar, with an empty center area. While viewing photos — especially high-resolution originals — users have no indicator of the actual pixel zoom percentage relative to the original image dimensions, nor quick toolbar buttons to toggle between fitting the image to the viewport and viewing it at 1:1 (100%) native resolution.

This feature adds a centered control section (`data-testid="asset-viewer-navbar-center"`) to the asset viewer navigation bar that appears whenever the original image has finished loading in `PhotoViewer` (triggered either by enabling the `alwaysLoadOriginalFile` preference or by zooming past `1x`):

1. A read-only **zoom percentage pill** (`data-testid="asset-viewer-navbar-zoom-level"`) showing the true rendered pixel ratio relative to the image's natural dimensions (e.g., `25%` when a large photo is fit to the viewport, `100%` at 1:1 pixels).
2. A **Scale to fit** button (`data-testid="asset-viewer-navbar-scale-to-fit"`) that animates zoom back to fit the viewport (`assetViewerManager.animatedZoom(1)`).
3. A **Scale to 100%** button (`data-testid="asset-viewer-navbar-scale-to-100"`) that animates zoom to 1:1 native pixel resolution (`getScaleTo100Zoom(naturalDimensions, containerDimensions)`).

---

## Upstream vs. Custom Behavior

| Aspect | Upstream Immich | Custom Behavior |
|---|---|---|
| Asset viewer navbar center (`asset-viewer-navbar-center`) | Empty space between back button and right actions | Displays zoom percentage pill + **Scale to fit** and **Scale to 100%** buttons on `md:`+ viewports when a full-size original image (not a preview fallback) is loaded |
| `AdaptiveImage` original image loading | Loads `'original'` only after `assetViewerManager.zoom > 1` | Also loads `'original'` immediately when `$alwaysLoadOriginalFile` is enabled |
| `AdaptiveImageLoader` resolved URL tracking | Tracks requested `urls` only | Also tracks post-redirect `resolvedUrls` from `fetch` responses and exports `isFullSizeOriginalLoaded()` to detect preview fallbacks |
| `assetViewerManager.imageLoaderStatus` cleanup | Not cleared on `AdaptiveImage` teardown | Cleared to `undefined` in `AdaptiveImage` `$effect.pre` cleanup |
| `PhotoViewer` container size tracking | Local `container` derived only inside `PhotoViewer` | Synced to `assetViewerManager.containerSize` and cleared on destroy |
| Zoom math helpers (`container-utils.ts`) | `scaleToFit` computes scale inline | Extracts `getScaleFactor`, adds `getZoomPercentage`, `getZoomForPercentage`, and `getScaleTo100Zoom` |
| Toolbar pointer events (`#33468` / `abfb769b1`) | Navbar wrapper has `pointer-events-none`; only left (`Close`) and right (`asset-viewer-navbar-actions`) groups set `pointer-events-auto` | The center button group (`<div class="dark pointer-events-auto flex items-center gap-1">`) also sets `pointer-events-auto`, while the empty navbar area and zoom percentage pill remain `pointer-events-none` for OCR text selection |

---

## Data Schema & Migrations

None. This is a purely frontend change with no database tables, columns, triggers, or server API changes.

---

## Key Code Changes

### Navigation Bar UI
- **`web/src/lib/components/asset-viewer/AssetViewerNavBar.svelte`**:
  - Accepts optional `viewerKind?: ViewerKind` prop.
  - Computes:
    - `isPhotoViewer = $derived(viewerKind === 'PhotoViewer')`
    - `isDisplayedAssetReady = $derived(isFullSizeOriginalLoaded(assetViewerManager.imageLoaderStatus))`
    - `naturalDimensions`: prefers `getNaturalSize(assetViewerManager.imgRef)` when positive, falling back to `{ width: asset.width ?? 0, height: asset.height ?? 0 }`.
    - `containerDimensions = $derived(assetViewerManager.containerSize ?? { width: 0, height: 0 })`
    - `zoomPercentage = $derived(getZoomPercentage(naturalDimensions, containerDimensions, assetViewerManager.zoom))`
    - `showZoomPercentage = $derived(isPhotoViewer && isDisplayedAssetReady && zoomPercentage > 0)`
  - Handlers:
    - `onScaleToFit`: calls `assetViewerManager.animatedZoom(1)`.
    - `onScaleTo100`: calls `assetViewerManager.animatedZoom(getScaleTo100Zoom(naturalDimensions, containerDimensions))`.
  - Renders `data-testid="asset-viewer-navbar-center"` (`hidden items-center justify-center gap-2 md:flex`):
    - Zoom percentage `<p>` with `pointer-events-none` and `data-testid="asset-viewer-navbar-zoom-level"`.
    - Button wrapper `<div class="dark pointer-events-auto flex items-center gap-1">` containing `IconButton`s for `mdiFitToScreenOutline` (`scale_to_fit`) and `mdiFitToPageOutline` (`scale_to_100`).

### Viewer Wiring & State
- **`web/src/lib/components/asset-viewer/AssetViewer.svelte`**:
  - Exports `ViewerKind` from `viewerKind = $derived.by(...)` and passes `{viewerKind}` into `<AssetViewerNavBar />`.
  - Wraps `<AssetViewerNavBar />` in `<div class="pointer-events-none col-span-4 col-start-1 row-span-1 row-start-1 transition-transform">` (from upstream `#33468` so OCR text underneath the toolbar stays selectable).
- **`web/src/lib/components/asset-viewer/PhotoViewer.svelte`**:
  - Syncs `container` dimensions into `assetViewerManager.containerSize` via `$effect` and clears `assetViewerManager.containerSize = undefined` in `onDestroy`.
- **`web/src/lib/managers/asset-viewer-manager.svelte.ts`**:
  - Adds `containerSize = $state<Size | undefined>()`.
  - Tracks `imageLoaderStatus = $state<ImageLoaderStatus | undefined>()`.
- **`web/src/lib/components/AdaptiveImage.svelte`**:
  - Triggers `'original'` in `afterThumbnail` and in the reactive `$effect` when `assetViewerManager.zoom > 1 || $alwaysLoadOriginalFile`.
  - Clears `assetViewerManager.imageLoaderStatus = undefined` during `$effect.pre` cleanup so stale status does not leak across assets.
- **`web/src/lib/utils/adaptive-image-loader.svelte.ts`**:
  - Adds `resolvedUrls: Record<ImageQuality, string | undefined>` to `ImageLoaderStatus`, initialized to `undefined` and cleared alongside `urls[quality]` in `onError`.
  - In `downloadWithProgress`, records `this.status.resolvedUrls[quality] = response.url || targetUrl` after checking `response.ok` so server HTTP 302 redirects (such as `?size=fullsize` → `?size=preview`) are visible to the UI.
  - Exports `isFullSizeOriginalLoaded(status)`, which returns `false` when `quality.original !== 'success'`, when either the requested or resolved `original` URL has `size=preview`/`size=thumbnail`, or when a `size=fullsize` request has not yet recorded `resolvedUrls.original`.
- **`web/src/lib/stores/preferences.store.ts`**:
  - Uses existing persisted preference `alwaysLoadOriginalFile` (`'always-load-original-file'`, default `false`).

### Zoom Ratio Utilities
- **`web/src/lib/utils/container-utils.ts`**:
  - `getScaleFactor(dimensions, container)`: returns `Math.min(container.width / dimensions.width, container.height / dimensions.height)`, or `0` if either size is non-measurable/non-finite.
  - `getZoomPercentage(dimensions, container, zoom = 1)`: returns `Math.round(scale * zoom * 100)`.
  - `getZoomForPercentage(dimensions, container, targetPercentage = 100)`: returns `targetPercentage / (scale * 100)`, or `1` if `scale <= 0`.
  - `getScaleTo100Zoom(dimensions, container)`: delegates to `getZoomForPercentage(dimensions, container, 100)`.
  - `scaleToFit(dimensions, container)`: delegates to `getScaleFactor`.

### Translations
- **`i18n/en.json`**:
  - `"scale_to_100": "Scale to 100%"`
  - `"scale_to_fit": "Scale to fit"`

### Tests
- **`web/src/lib/utils/container-utils.spec.ts`**: covers `getScaleFactor`, `getZoomPercentage`, `getZoomForPercentage`, and `getScaleTo100Zoom`.
- **`web/src/lib/utils/adaptive-image-loader.spec.ts`**: covers `resolvedUrls` capture on redirects, cleanup on `onError`, and `isFullSizeOriginalLoaded` edge cases.
- **`web/src/lib/components/asset-viewer/AssetViewerNavBar.spec.ts`**: originally added in `403a428df` and extended in `d09567b5f` and `60e98d568` (no longer present on `main` after subsequent refactors/merges).

---

## Interactions & Edge Cases

- **Original image gating & preview fallback**: The center section only displays when `viewerKind === 'PhotoViewer'`, `isFullSizeOriginalLoaded(assetViewerManager.imageLoaderStatus)` is `true`, and `zoomPercentage > 0`. Videos, Live Photo videos, panoramas, and crop mode do not show it. In addition, the controls stay hidden when the full-size image cannot be served and the viewer falls back to `preview`:
  - **Non-browser-compatible formats** (e.g., Sony `.HIF` / `image/heif` on Chrome/Firefox/Edge, RAW, TIFF): `targetImageSize` requests `/api/assets/:id/thumbnail?size=fullsize`. When `image.fullsize.enabled` is disabled or the full-size file has not been generated, the server returns HTTP 302 redirecting to `?size=preview`. Previously, the `<img>` silently loaded the preview and marked `quality.original = 'success'`, displaying bogus zoom controls against preview dimensions; now `resolvedUrls.original` captures the redirected `?size=preview` URL and `isFullSizeOriginalLoaded` returns `false`.
  - **Browser decode failure** (e.g., Safari 17+ requesting `/api/assets/:id/original` for a `.HIF` variant it cannot decode): `quality.original` becomes `'error'`, so controls remain hidden.
  - **Restricted shared links** (`!allowDownload || !showMetadata`): `getAssetUrl` directly sets `urls.original` to `?size=preview`, which `isFullSizeOriginalLoaded` rejects immediately.
  - Enabling **Fullsize Image** generation in Administration → Image Settings and running thumbnail generation makes `?size=fullsize` return `200 OK` without redirecting, causing zoom controls to appear automatically.
- **`alwaysLoadOriginalFile` vs. manual zoom**: Users with `alwaysLoadOriginalFile` enabled see the controls immediately after the original finishes downloading. Users with it disabled see the controls once they zoom past `1x` and the original finishes loading.
- **OCR text selection under toolbar (`pointer-events` layering)**: Upstream commit `abfb769b1` (`#33468`) sets `pointer-events-none` on the navbar wrapper div in `AssetViewer.svelte`. Any interactive control group inside `AssetViewerNavBar.svelte` **must** carry `pointer-events-auto` — otherwise it renders visibly but ignores all clicks and hover events. The zoom percentage `<p>` intentionally stays `pointer-events-none` so text underneath remains selectable.
- **Asset transitions**: Clearing `imageLoaderStatus` in `AdaptiveImage.svelte` and `containerSize` in `PhotoViewer.svelte` prevents stale percentages or buttons from briefly flashing when switching between images and non-photo viewers.
- **Responsive visibility**: The center container uses `hidden ... md:flex`, so it only renders on medium and wider viewports to avoid crowding the mobile viewer toolbar.
- **Natural dimension fallback**: Uses `getNaturalSize(assetViewerManager.imgRef)` when loaded, falling back to `asset.width` / `asset.height` from metadata if the `imgRef` has zero dimensions.

---

## Upstream Merge Preservation Checklist

When pulling or merging upstream Immich changes, verify:

1. `AssetViewer.svelte` still derives/exports `ViewerKind` and passes `{viewerKind}` to `<AssetViewerNavBar />`.
2. `AssetViewerNavBar.svelte` retains `data-testid="asset-viewer-navbar-center"` with `showZoomPercentage`, zoom percentage pill (`pointer-events-none`), and both **Scale to fit** / **Scale to 100%** `IconButton`s.
3. **Critical after `#33468`:** The button wrapper inside `asset-viewer-navbar-center` (`<div class="dark pointer-events-auto flex items-center gap-1">`) retains `pointer-events-auto` so clicks are not blocked by `AssetViewer.svelte`'s `pointer-events-none` navbar wrapper.
4. `AdaptiveImage.svelte` still triggers `'original'` when `$alwaysLoadOriginalFile` is true and resets `assetViewerManager.imageLoaderStatus = undefined` on cleanup.
5. `adaptive-image-loader.svelte.ts` retains `resolvedUrls` tracking (recorded from `response.url || targetUrl` in `downloadWithProgress` and cleared in `onError`) and the exported `isFullSizeOriginalLoaded` helper used by `AssetViewerNavBar.svelte`.
6. `PhotoViewer.svelte` still updates `assetViewerManager.containerSize` and clears it in `onDestroy`, and `asset-viewer-manager.svelte.ts` retains `containerSize` and `imageLoaderStatus`.
7. `container-utils.ts` retains `getScaleFactor`, `getZoomPercentage`, `getZoomForPercentage`, and `getScaleTo100Zoom`.
8. `i18n/en.json` retains `scale_to_fit` and `scale_to_100`.
