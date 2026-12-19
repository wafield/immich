<script lang="ts">
  import AssetViewerEvents from '#lib/components/AssetViewerEvents.svelte';
  import Thumbnail from '#lib/components/assets/thumbnail/Thumbnail.svelte';
  import Month from '#lib/components/timeline/Month.svelte';
  import Scrubber from '#lib/components/timeline/Scrubber.svelte';
  import TimelineAssetViewer from '#lib/components/timeline/TimelineAssetViewer.svelte';
  import TimelineKeyboardActions from '#lib/components/timeline/actions/TimelineKeyboardActions.svelte';
  import { focusAsset } from '#lib/components/timeline/actions/focus-actions.ts';
  import HotModuleReload from '#lib/elements/HotModuleReload.svelte';
  import Portal from '#lib/elements/Portal.svelte';
  import Skeleton from '#lib/elements/Skeleton.svelte';
  import type { AssetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { isIntersecting } from '#lib/managers/timeline-manager/internal/intersection-support.svelte.ts';
  import type { TimelineDay } from '#lib/managers/timeline-manager/timeline-day.svelte.ts';
  import { TimelineManager } from '#lib/managers/timeline-manager/timeline-manager.svelte.ts';
  import type { TimelineMonth } from '#lib/managers/timeline-manager/timeline-month.svelte.ts';
  import type {
    TimelineAsset,
    TimelineManagerOptions,
    ViewportTopMonth,
  } from '#lib/managers/timeline-manager/types.ts';
  import { assetsSnapshot } from '#lib/managers/timeline-manager/utils.svelte.ts';
  import AlbumDayDescriptionModal from '#lib/modals/AlbumDayDescriptionModal.svelte';
  import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { handleUpdateAlbumDay } from '#lib/services/album.service.ts';
  import { keyboardManager } from '#lib/stores/keyboard-manager.svelte.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { ROW_SIZE_LAYOUT_OPTIONS, RowSize, assetInfoDisplay, rowSize } from '#lib/stores/preferences.store.ts';
  import { isAssetViewerRoute, navigate } from '#lib/utils/navigation.ts';
  import {
    fromTimelinePlainDate,
    getDateLocaleString,
    getTimes,
    toTimelineAsset,
    type ScrubberListener,
  } from '#lib/utils/timeline-util.ts';
  import {
    type AlbumDayResponseDto,
    type AlbumResponseDto,
    type AssetResponseDto,
    type PersonResponseDto,
    type UserResponseDto,
  } from '@immich/sdk';
  import { Icon, modalManager } from '@immich/ui';
  import { mdiCalendar, mdiNoteEditOutline } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { onDestroy, onMount, tick, type Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { UpdatePayload } from 'vite';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { page } from '$app/state';

  interface Props {
    isSelectionMode?: boolean;
    singleSelect?: boolean;
    /** `true` if this asset grid is responds to navigation events; if `true`, then look at the
    `AssetViewingStore.gridScrollTarget` and load and scroll to the asset specified, and
    additionally, update the page location/url with the asset as the timeline is scrolled */
    enableRouting: boolean;
    timelineManager?: TimelineManager;
    options?: TimelineManagerOptions;
    assetInteraction: AssetMultiSelectManager;
    withStacked?: boolean;
    showArchiveIcon?: boolean;
    showMissingGpsIcon?: boolean;
    isShared?: boolean;
    album?: AlbumResponseDto;
    albumDays?: AlbumDayResponseDto[];
    albumUsers?: UserResponseDto[];
    person?: PersonResponseDto;
    onAlbumDayUpdate?: (day: AlbumDayResponseDto) => void;
    onSelect?: (asset: TimelineAsset) => void;
    onEscape?: () => void;
    onAssetHover?: (asset: TimelineAsset | null) => void;
    onAssetGpsClick?: (asset: TimelineAsset) => void;
    children?: Snippet;
    empty?: Snippet;
    customThumbnailLayout?: Snippet<[TimelineAsset]>;
    onThumbnailClick?: (
      asset: TimelineAsset,
      timelineManager: TimelineManager,
      timelineDay: TimelineDay,
      onClick: (
        timelineManager: TimelineManager,
        assets: TimelineAsset[],
        groupTitle: string,
        asset: TimelineAsset,
      ) => void,
    ) => void;
  }

  let {
    isSelectionMode = false,
    singleSelect = false,
    enableRouting,
    timelineManager: boundTimelineManager = $bindable(),
    options,
    assetInteraction,
    withStacked = false,
    showArchiveIcon = false,
    showMissingGpsIcon = false,
    isShared = false,
    album = $bindable(),
    albumDays,
    albumUsers = [],
    person,
    onAlbumDayUpdate,
    onSelect = () => {},
    onEscape = () => assetInteraction.clear(),
    onAssetHover,
    onAssetGpsClick,
    children,
    empty,
    customThumbnailLayout,
    onThumbnailClick,
  }: Props = $props();

  const timelineManager = new TimelineManager();
  boundTimelineManager = timelineManager;
  onDestroy(() => {
    timelineManager.destroy();
    onAssetHover?.(null);
  });
  $effect(() => options && void timelineManager.updateOptions(options));

  const onAssetReturn = async (asset: AssetResponseDto) => {
    timelineManager.upsertAssets([toTimelineAsset(asset)]);
    assetViewerManager.setAsset(await queryClient.query(getAssetInfoQuery({ ...authManager.params, id: asset.id })));
    await navigate({ targetRoute: 'current', assetId: asset.id });
  };

  let scrollableElement: HTMLElement | undefined = $state();
  let invisible = $state(true);
  // The percentage of scroll through the month that is currently intersecting the top boundary of the viewport.
  // Note: There may be multiple months visible within the viewport at any given time.
  let viewportTopMonthScrollPercent = $state(0);
  // The timeline month intersecting the top position of the viewport
  let viewportTopMonth: ViewportTopMonth = $state(undefined);
  // Overall scroll percentage through the entire timeline (0-1)
  let timelineScrollPercent: number = $state(0);
  let scrubberWidth = $state(0);

  const isEmpty = $derived(timelineManager.isInitialized && timelineManager.months.length === 0);
  const usingMobileDevice = $derived(mediaQueryManager.pointerCoarse);

  $effect(() => {
    const layoutOptions = ROW_SIZE_LAYOUT_OPTIONS[$rowSize] ?? ROW_SIZE_LAYOUT_OPTIONS[RowSize.M];
    timelineManager.setLayoutOptions(layoutOptions);
  });

  $effect(() => {
    timelineManager.assetInfoDisplay = $assetInfoDisplay;
  });

  $effect(() => {
    timelineManager.scrollableElement = scrollableElement;
  });

  const getAssetPosition = (assetId: string, timelineMonth: TimelineMonth) =>
    timelineMonth.findAssetAbsolutePosition(assetId);

  const scrollToAssetPosition = (assetId: string, timelineMonth: TimelineMonth) => {
    const position = getAssetPosition(assetId, timelineMonth);

    if (!position) {
      return;
    }

    // Need to update window positions/intersections because <Portal> may have
    // gone from invisible to visible.
    timelineManager.updateSlidingWindow();

    const assetTop = position.top;
    const assetBottom = position.top + position.height;
    const visibleTop = timelineManager.visibleWindow.top;
    const visibleBottom = timelineManager.visibleWindow.bottom;

    // Check if the asset is already at least partially visible in the viewport
    if (isIntersecting(assetTop, assetBottom, visibleTop, visibleBottom)) {
      return;
    }

    const currentTop = scrollableElement?.scrollTop || 0;
    const viewportHeight = visibleBottom - visibleTop;

    // Calculate the minimum scroll needed to bring the asset into view.
    // Compare two alignment strategies and choose whichever requires less scroll distance:
    // 1. Align asset top with viewport top
    // 2. Align asset bottom with viewport bottom

    // Option 1: Scroll so the top of the asset is at the top of the viewport
    const scrollToAlignTop = assetTop;
    const distanceToAlignTop = Math.abs(scrollToAlignTop - currentTop);

    // Option 2: Scroll so the bottom of the asset is at the bottom of the viewport
    const scrollToAlignBottom = assetBottom - viewportHeight;
    const distanceToAlignBottom = Math.abs(scrollToAlignBottom - currentTop);

    // Choose whichever option requires the minimum scroll distance
    const scrollTarget = distanceToAlignTop < distanceToAlignBottom ? scrollToAlignTop : scrollToAlignBottom;

    timelineManager.scrollTo(scrollTarget);
  };

  const scrollAndLoadAsset = async (assetId: string) => {
    try {
      // This flag prevents layout deferral to fix scroll positioning issues.
      // When layouts are deferred and we scroll to an asset at the end of the timeline,
      // we can calculate the asset's position, but the scrollableElement's scrollHeight
      // hasn't been updated yet to reflect the new layout. This creates a mismatch that
      // breaks scroll positioning. By disabling layout deferral in this case, we maintain
      // the performance benefits of deferred layouts while still supporting deep linking
      // to assets at the end of the timeline.
      timelineManager.isScrollingOnLoad = true;
      const timelineMonth = await timelineManager.findTimelineMonthForAsset({ id: assetId });
      if (!timelineMonth) {
        return false;
      }
      scrollToAssetPosition(assetId, timelineMonth);
      return true;
    } finally {
      timelineManager.isScrollingOnLoad = false;
    }
  };

  const scrollToTimelineAsset = (asset: TimelineAsset) => {
    const timelineMonth = timelineManager.getTimelineMonthByAssetId(asset.id);
    if (!timelineMonth) {
      return false;
    }
    scrollToAssetPosition(asset.id, timelineMonth);
    return true;
  };

  export const scrollToAsset = async (assetId: string) => {
    const scrolled = await scrollAndLoadAsset(assetId);
    await tick();
    focusAsset(assetId);
    return scrolled;
  };

  export const scrollToDate = async (dateStr: string) => {
    const [yearStr, monthStr, dayStr] = dateStr.split('-');
    const year = Number.parseInt(yearStr, 10);
    const month = Number.parseInt(monthStr, 10);
    const dayNum = Number.parseInt(dayStr, 10);

    const timelineMonth = timelineManager.months.find((m) => m.yearMonth.year === year && m.yearMonth.month === month);
    if (!timelineMonth) {
      return false;
    }

    timelineManager.isScrollingOnLoad = true;
    try {
      if (!timelineMonth.isLoaded) {
        await timelineManager.loadTimelineMonth(timelineMonth.yearMonth, { cancelable: false });
        await tick();
      }

      const timelineDay = timelineMonth.findTimelineDayByDay(dayNum);
      const targetScrollTop = timelineDay ? timelineMonth.top + timelineDay.top : timelineMonth.top;

      if (scrollableElement) {
        scrollableElement.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
      } else {
        timelineManager.scrollTo(targetScrollTop);
      }
      return true;
    } finally {
      timelineManager.isScrollingOnLoad = false;
    }
  };

  export const scrollAfterNavigate = async () => {
    if (timelineManager.viewportHeight === 0 || timelineManager.viewportWidth === 0) {
      // this can happen if you do the following navigation order
      // /photos?at=<id>, /photos/<id>, https://example.com, browser back, browser back
      const rect = scrollableElement?.getBoundingClientRect();
      if (rect) {
        timelineManager.viewportHeight = rect.height;
        timelineManager.viewportWidth = rect.width;
      }
    }
    const scrollTarget = assetViewerManager.gridScrollTarget?.at;
    const scrolled = scrollTarget ? await scrollAndLoadAsset(scrollTarget) : false;
    if (!scrolled) {
      timelineManager.scrollTo(scrollTarget ? lastVisibleScrollTop : 0);
    }

    invisible = false;

    if (scrolled && scrollTarget) {
      await tick();
      focusAsset(scrollTarget);
    }
  };

  // note: only modified once in afterNavigate()
  let initialLoadWasAssetViewer: boolean | null = null;
  // only modified in beforeNavigate()
  let hasNavigatedToOrFromAssetViewer: boolean = false;
  // The layout sets `display: none` on this subtree while the viewer is open.
  // Browsers drop the scroll offset of a hidden element.
  let lastVisibleScrollTop = 0;

  const setTopSectionHeight = (height: number) => {
    if (!assetViewerManager.isViewing) {
      timelineManager.topSectionHeight = height;
    }
  };

  // beforeNavigate is only called AFTER a svelte route has already been loaded
  // and a new route is being navigated to. It will never be called on direct
  // navigations by the browser.
  beforeNavigate(({ from, to, shallow, type }) => {
    if (shallow && type === 'goto') return;

    timelineManager.suspendTransitions = true;
    const isNavigatingToAssetViewer = isAssetViewerRoute(to);
    const isNavigatingFromAssetViewer = isAssetViewerRoute(from);
    hasNavigatedToOrFromAssetViewer = isNavigatingToAssetViewer !== isNavigatingFromAssetViewer;
  });

  // afterNavigate is only called after navigation to a new URL, {complete} will resolve
  // after successful navigation.
  afterNavigate(({ complete, shallow, type }) => {
    if (shallow && type === 'goto') return;

    void complete.finally(() => {
      const isAssetViewerPage = isAssetViewerRoute(page);

      // Set initial load state only once - if initialLoadWasAssetViewer is null, then
      // this is a direct browser navigation.
      const isDirectNavigation = initialLoadWasAssetViewer === null;
      if (isDirectNavigation) {
        initialLoadWasAssetViewer = isAssetViewerPage && !hasNavigatedToOrFromAssetViewer;
      }

      void scrollAfterNavigate();
    });
  });

  const updateIsScrolling = () => (timelineManager.scrolling = true);

  // note: don't throttle, debounch, or otherwise do this function async - it causes flicker
  onMount(() => {
    if (!enableRouting) {
      invisible = false;
    }
    scrollableElement?.focus({ preventScroll: true });
  });

  const scrollToSegmentPercentage = (segmentTop: number, segmentHeight: number, timelineMonthScrollPercent: number) => {
    const topOffset = segmentTop;
    const maxScrollPercent = timelineManager.maxScrollPercent;
    const delta = segmentHeight * timelineMonthScrollPercent;
    const scrollToTop = (topOffset + delta) * maxScrollPercent;

    timelineManager.scrollTo(scrollToTop);
  };

  // note: don't throttle, debounce, or otherwise make this function async - it causes flicker
  // this function scrolls the timeline to the specified month group and offset, based on scrubber interaction
  const onScrub: ScrubberListener = (scrubberData) => {
    const { scrubberMonth, overallScrollPercent, scrubberMonthScrollPercent } = scrubberData;

    const leadIn = scrubberMonth === 'lead-in';
    const leadOut = scrubberMonth === 'lead-out';
    const noMonth = !scrubberMonth;

    if (noMonth || timelineManager.limitedScroll) {
      // edge case - scroll limited due to size of content, must adjust - use use the overall percent instead
      const maxScroll = timelineManager.maxScrollPercent;
      const offset = maxScroll * overallScrollPercent * timelineManager.totalViewerHeight;
      timelineManager.scrollTo(offset);
    } else if (leadIn) {
      scrollToSegmentPercentage(0, timelineManager.topSectionHeight, scrubberMonthScrollPercent);
    } else if (leadOut) {
      scrollToSegmentPercentage(
        timelineManager.topSectionHeight + timelineManager.bodySectionHeight,
        timelineManager.bottomSectionHeight,
        scrubberMonthScrollPercent,
      );
    } else {
      const timelineMonth = timelineManager.months.find(
        ({ yearMonth: { year, month } }) => year === scrubberMonth.year && month === scrubberMonth.month,
      );
      if (!timelineMonth) {
        return;
      }
      scrollToSegmentPercentage(timelineMonth.top, timelineMonth.height, scrubberMonthScrollPercent);
    }
  };

  let viewportTopDayTitle = $state<string | undefined>();
  let viewportTopDayDate = $state<string | undefined>();
  let dayDescriptions = $state<Record<string, string>>({});

  $effect(() => {
    const map: Record<string, string> = {};
    const list = albumDays ?? album?.albumDays ?? [];
    for (const item of list) {
      if (item.date) {
        const key = item.date.split('T')[0];
        map[key] = item.description ?? '';
      }
    }
    dayDescriptions = map;
  });

  const currentDayDescription = $derived(
    viewportTopDayDate && album ? (dayDescriptions[viewportTopDayDate.split('T')[0]] ?? '') : '',
  );

  const handleEditDayDescription = async () => {
    if (!album || !viewportTopDayDate) {
      return;
    }

    const currentDate = viewportTopDayDate.split('T')[0];
    const currentTitle = viewportTopDayTitle;
    const initialDesc = dayDescriptions[currentDate] ?? '';

    const newDescription = await modalManager.show(AlbumDayDescriptionModal, {
      date: currentDate,
      dateTitle: currentTitle,
      initialDescription: initialDesc,
    });

    if (newDescription !== undefined) {
      dayDescriptions[currentDate] = newDescription;

      if (album.albumDays) {
        const existing = album.albumDays.find((d) => d.date?.split('T')[0] === currentDate);
        if (existing) {
          existing.description = newDescription;
        } else {
          album.albumDays.push({ date: currentDate, description: newDescription });
        }
      }

      const updated = await handleUpdateAlbumDay(album.id, currentDate, newDescription);
      if (updated) {
        onAlbumDayUpdate?.(updated);
      }
    }
  };

  // note: don't throttle, debounce, or otherwise make this function async - it causes flicker
  const handleTimelineScroll = () => {
    if (!scrollableElement) {
      return;
    }
    if (!assetViewerManager.isViewing) {
      lastVisibleScrollTop = scrollableElement.scrollTop;
    }

    if (timelineManager.limitedScroll) {
      // edge case - scroll limited due to size of content, must adjust -  use the overall percent instead
      const maxScroll = timelineManager.maxScroll;

      timelineScrollPercent = Math.min(1, scrollableElement.scrollTop / maxScroll);
      viewportTopMonth = undefined;
      viewportTopMonthScrollPercent = 0;
      viewportTopDayTitle = undefined;
      viewportTopDayDate = undefined;
    } else {
      timelineScrollPercent = 0;

      let top = scrollableElement.scrollTop;
      let maxScrollPercent = timelineManager.maxScrollPercent;

      const monthsLength = timelineManager.months.length;
      viewportTopDayTitle = undefined;
      viewportTopDayDate = undefined;

      for (let i = -1; i < monthsLength + 1; i++) {
        let timelineMonth: ViewportTopMonth;
        let timelineMonthHeight: number;
        if (i === -1) {
          // lead-in
          timelineMonth = 'lead-in';
          timelineMonthHeight = timelineManager.topSectionHeight;
        } else if (i === monthsLength) {
          // lead-out
          timelineMonth = 'lead-out';
          timelineMonthHeight = timelineManager.bottomSectionHeight;
        } else {
          timelineMonth = timelineManager.months[i].yearMonth;
          timelineMonthHeight = timelineManager.months[i].height;
        }

        let next = top - timelineMonthHeight * maxScrollPercent;
        // instead of checking for < 0, add a little wiggle room for subpixel resolution
        if (next < -1 && timelineMonth) {
          viewportTopMonth = timelineMonth;

          // allowing next to be at least 1 may cause percent to go negative, so ensure positive percentage
          viewportTopMonthScrollPercent = Math.max(0, top / (timelineMonthHeight * maxScrollPercent));

          // compensate for lost precision/rounding errors advance to the next bucket, if present
          if (viewportTopMonthScrollPercent > 0.9999 && i + 1 < monthsLength - 1) {
            viewportTopMonth = timelineManager.months[i + 1].yearMonth;
            viewportTopMonthScrollPercent = 0;
          }

          const currentMonth = viewportTopMonth;
          if (scrollableElement.scrollTop > 10 && typeof currentMonth === 'object' && currentMonth !== null) {
            const currentMonthObj = timelineManager.months.find(
              (m) => m.yearMonth.year === currentMonth.year && m.yearMonth.month === currentMonth.month,
            );
            if (currentMonthObj && currentMonthObj.isLoaded) {
              const monthTop = currentMonthObj.top;
              const viewportScrollY = scrollableElement.scrollTop - monthTop;
              const day = currentMonthObj.getDayAtOffset(viewportScrollY);
              if (day) {
                const date = fromTimelinePlainDate({
                  year: currentMonthObj.yearMonth.year,
                  month: currentMonthObj.yearMonth.month,
                  day: day.day,
                });
                viewportTopDayTitle = getDateLocaleString(date);
                viewportTopDayDate =
                  date.toISODate() ??
                  `${String(currentMonthObj.yearMonth.year).padStart(4, '0')}-${String(currentMonthObj.yearMonth.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
              }
            }
          }
          break;
        }
        top = next;
      }
    }
  };

  const handleSelectAsset = (asset: TimelineAsset) => {
    if (!timelineManager.albumAssets.has(asset.id)) {
      assetInteraction.selectAsset(asset);
    }
  };

  let lastAssetMouseEvent: TimelineAsset | null = $state(null);

  const handleSelectAssetCandidates = (asset: TimelineAsset | null) => {
    if (asset) {
      void selectAssetCandidates(asset);
    }
    lastAssetMouseEvent = asset;
  };

  const handleGroupSelect = (timelineDay: TimelineDay, assets: TimelineAsset[]) => {
    const group = timelineDay.groupTitle;
    if (assetInteraction.selectedGroup.has(group)) {
      assetInteraction.removeGroupFromMultiselectGroup(group);
      for (const asset of assets) {
        assetInteraction.removeAssetFromMultiselectGroup(asset.id);
      }
    } else {
      assetInteraction.addGroupToMultiselectGroup(group);
      for (const asset of assets) {
        handleSelectAsset(asset);
      }
    }

    assetInteraction.selectAll = timelineManager.assetCount === assetInteraction.assets.length;
  };

  const onSelectAssets = async (asset: TimelineAsset) => {
    if (!asset) {
      return;
    }
    onSelect(asset);

    const rangeSelection = assetInteraction.candidates.length > 0;
    const deselect = assetInteraction.hasSelectedAsset(asset.id);

    // Select/deselect already loaded assets
    if (deselect) {
      for (const candidate of assetInteraction.candidates) {
        assetInteraction.removeAssetFromMultiselectGroup(candidate.id);
      }
      assetInteraction.removeAssetFromMultiselectGroup(asset.id);
    } else {
      for (const candidate of assetInteraction.candidates) {
        handleSelectAsset(candidate);
      }
      handleSelectAsset(asset);
    }

    assetInteraction.clearCandidates();

    if (assetInteraction.startAsset && rangeSelection) {
      const startBucket = timelineManager.getTimelineMonthByAssetId(assetInteraction.startAsset.id);
      const endBucket = timelineManager.getTimelineMonthByAssetId(asset.id);

      if (!startBucket || !endBucket) {
        return;
      }

      const timelineMonths = timelineManager.months;
      const startBucketIndex = timelineMonths.indexOf(startBucket);
      const endBucketIndex = timelineMonths.indexOf(endBucket);

      if (startBucketIndex === -1 || endBucketIndex === -1) {
        return;
      }

      const rangeStartIndex = Math.min(startBucketIndex, endBucketIndex);
      const rangeEndIndex = Math.max(startBucketIndex, endBucketIndex);

      // Select/deselect assets in range (start,end)
      for (let index = rangeStartIndex + 1; index < rangeEndIndex; index++) {
        const timelineMonth = timelineMonths[index];
        await timelineManager.loadTimelineMonth(timelineMonth.yearMonth);
        for (const monthAsset of timelineMonth.assetsIterator()) {
          if (deselect) {
            assetInteraction.removeAssetFromMultiselectGroup(monthAsset.id);
          } else {
            handleSelectAsset(monthAsset);
          }
        }
      }

      // Update date group selection in range [start,end]
      for (let index = rangeStartIndex; index <= rangeEndIndex; index++) {
        const timelineMonth = timelineMonths[index];

        // Split month group into day groups and check each group
        for (const timelineDay of timelineMonth.timelineDays) {
          const timelineDayTitle = timelineDay.groupTitle;
          if (timelineDay.getAssets().every((a) => assetInteraction.hasSelectedAsset(a.id))) {
            assetInteraction.addGroupToMultiselectGroup(timelineDayTitle);
          } else {
            assetInteraction.removeGroupFromMultiselectGroup(timelineDayTitle);
          }
        }
      }
    }

    assetInteraction.setAssetSelectionStart(deselect ? null : asset);
  };

  const selectAssetCandidates = async (endAsset: TimelineAsset) => {
    if (!keyboardManager.shift) {
      return;
    }

    const startAsset = assetInteraction.startAsset;
    if (!startAsset) {
      return;
    }

    const assets = assetsSnapshot(await timelineManager.retrieveRange(startAsset, endAsset));
    assetInteraction.setAssetSelectionCandidates(assets);
  };

  $effect(() => {
    if (!lastAssetMouseEvent) {
      assetInteraction.clearCandidates();
    }
  });

  $effect(() => {
    if (!keyboardManager.shift) {
      assetInteraction.clearCandidates();
    }
  });

  $effect(() => {
    if (keyboardManager.shift && lastAssetMouseEvent) {
      void selectAssetCandidates(lastAssetMouseEvent);
    }
  });

  $effect(() => {
    if (!(assetViewerManager.asset && assetViewerManager.isViewing)) {
      return;
    }

    const { localDateTime } = getTimes(assetViewerManager.asset.fileCreatedAt, DateTime.local().offset / 60);
    void timelineManager.loadTimelineMonth({ year: localDateTime.year, month: localDateTime.month });
  });

  const assetSelectHandler = (
    timelineManager: TimelineManager,
    asset: TimelineAsset,
    assetsInTimelineDay: TimelineAsset[],
    groupTitle: string,
  ) => {
    void onSelectAssets(asset);

    // Check if all assets are selected in a group to toggle the group selection's icon
    let selectedAssetsInGroupCount = assetsInTimelineDay.filter(({ id }) =>
      assetInteraction.hasSelectedAsset(id),
    ).length;

    // if all assets are selected in a group, add the group to selected group
    if (selectedAssetsInGroupCount === assetsInTimelineDay.length) {
      assetInteraction.addGroupToMultiselectGroup(groupTitle);
    } else {
      assetInteraction.removeGroupFromMultiselectGroup(groupTitle);
    }

    assetInteraction.selectAll = timelineManager.assetCount === assetInteraction.assets.length;
  };

  const _onClick = (
    timelineManager: TimelineManager,
    assets: TimelineAsset[],
    groupTitle: string,
    asset: TimelineAsset,
  ) => {
    if (isSelectionMode || assetInteraction.selectionActive) {
      assetSelectHandler(timelineManager, asset, assets, groupTitle);
      return;
    }
    void navigate({ targetRoute: 'current', assetId: asset.id });
  };
</script>

<HotModuleReload
  onAfterUpdate={() => {
    const asset = page.url.searchParams.get('at');
    if (asset) {
      assetViewerManager.gridScrollTarget = { at: asset };
    }
    void scrollAfterNavigate();
  }}
  onBeforeUpdate={(payload: UpdatePayload) => {
    const timelineUpdate = payload.updates.some((update) => update.path.endsWith('Timeline.svelte'));
    if (timelineUpdate) {
      timelineManager.destroy();
    }
  }}
/>

<AssetViewerEvents {onAssetReturn} />

<TimelineKeyboardActions
  scrollToAsset={(asset) => scrollToTimelineAsset(asset) ?? false}
  {timelineManager}
  {assetInteraction}
  {onEscape}
/>

{#if timelineManager.months.length > 0}
  <Scrubber
    {timelineManager}
    height={timelineManager.viewportHeight}
    timelineTopOffset={timelineManager.topSectionHeight}
    timelineBottomOffset={timelineManager.bottomSectionHeight}
    {timelineScrollPercent}
    {viewportTopMonthScrollPercent}
    {viewportTopMonth}
    {onScrub}
    bind:scrubberWidth
    onScrubKeyDown={(evt) => {
      evt.preventDefault();
      let amount = keyboardManager.shift ? 500 : 50;
      if (evt.key === 'ArrowUp') {
        amount = -amount;
        if (keyboardManager.shift) {
          scrollableElement?.scrollBy({ top: amount, behavior: 'smooth' });
        }
      } else if (evt.key === 'ArrowDown') {
        scrollableElement?.scrollBy({ top: amount, behavior: 'smooth' });
      }
    }}
  />
{/if}

<!-- Right margin MUST be equal to the width of scrubber -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  id="asset-grid"
  class={[
    'h-full scrollbar-hidden overflow-y-auto outline-none bg-white dark:bg-immich-dark-bg rounded-t-lg',
    { 'm-0': isEmpty },
    { 'ms-0': !isEmpty },
  ]}
  style:margin-inline-end={(usingMobileDevice ? 0 : scrubberWidth) + 'px'}
  tabindex="-1"
  bind:clientHeight={timelineManager.viewportHeight}
  bind:clientWidth={timelineManager.viewportWidth}
  bind:this={scrollableElement}
  onscroll={() => (handleTimelineScroll(), timelineManager.updateSlidingWindow(), updateIsScrolling())}
  onmouseleave={() => onAssetHover?.(null)}
>
  {#if viewportTopDayTitle}
    <div
      class="pointer-events-none sticky top-1 z-20 float-left transition-opacity duration-200"
      in:fade={{ duration: 150 }}
      out:fade={{ duration: 150 }}
    >
      <div
        class="pointer-events-auto flex items-center gap-1.5 rounded-full border border-gray-200/80 bg-white/90 px-3 py-1.5 text-xs font-semibold text-gray-800 shadow-md backdrop-blur-md dark:border-gray-700/80 dark:bg-gray-900/90 dark:text-gray-100"
      >
        <Icon icon={mdiCalendar} size="16" class="text-primary shrink-0" />
        <span class="truncate">{viewportTopDayTitle}</span>
        {#if album}
          {#if currentDayDescription}
            <span class="text-gray-400 dark:text-gray-500 shrink-0">·</span>
            <span
              class="max-w-xs md:max-w-md truncate font-normal text-gray-600 dark:text-gray-300"
              title={currentDayDescription}
            >
              {currentDayDescription}
            </span>
          {/if}
          <button
            type="button"
            class="ms-0.5 inline-flex shrink-0 items-center justify-center rounded-full p-0.5 text-gray-500 transition-colors hover:bg-gray-200/70 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700/70 dark:hover:text-gray-100 focus:outline-none"
            title="Edit day description"
            aria-label="Edit day description"
            onclick={handleEditDayDescription}
          >
            <Icon icon={mdiNoteEditOutline} size="15" />
          </button>
        {/if}
      </div>
    </div>
  {/if}

  <section id="virtual-timeline" class:invisible style:height={timelineManager.totalViewerHeight + 'px'}>
    <section
      bind:clientHeight={null, setTopSectionHeight}
      class:invisible
      style:position="absolute"
      style:left="0"
      style:right="0"
    >
      {@render children?.()}
      {#if isEmpty}
        <!-- (optional) empty placeholder -->
        {@render empty?.()}
      {/if}
    </section>

    {#each timelineManager.months as timelineMonth (timelineMonth.viewId)}
      {#if !timelineMonth.isLoaded}
        <div
          style:height={timelineMonth.height + 'px'}
          style:position="absolute"
          style:transform={`translate3d(0,${timelineMonth.top}px,0)`}
          style:width="100%"
        >
          <Skeleton {invisible} height={timelineMonth.height} title={timelineMonth.title} />
        </div>
      {:else if timelineMonth.isInOrNearViewport}
        <div
          class="timeline-month"
          style:height={timelineMonth.height + 'px'}
          style:position="absolute"
          style:transform={`translate3d(0,${timelineMonth.top}px,0)`}
          style:width="100%"
        >
          <Month
            {assetInteraction}
            {customThumbnailLayout}
            {singleSelect}
            {timelineMonth}
            assetInfoDisplay={$assetInfoDisplay}
            manager={timelineManager}
            onTimelineDaySelect={handleGroupSelect}
          >
            {#snippet thumbnail({ asset, position, timelineDay, groupIndex })}
              {const isAssetSelectionCandidate = $derived(assetInteraction.hasSelectionCandidate(asset.id))}
              {const isAssetSelected = $derived(
                assetInteraction.hasSelectedAsset(asset.id) || timelineManager.albumAssets.has(asset.id),
              )}
              {const isAssetDisabled = $derived(timelineManager.albumAssets.has(asset.id))}
              <Thumbnail
                showStackedIcon={withStacked}
                {showArchiveIcon}
                {showMissingGpsIcon}
                onGpsClick={onAssetGpsClick}
                {asset}
                {albumUsers}
                {groupIndex}
                onClick={(asset) => {
                  if (typeof onThumbnailClick === 'function') {
                    onThumbnailClick(asset, timelineManager, timelineDay, _onClick);
                  } else {
                    _onClick(timelineManager, timelineDay.getAssets(), timelineDay.groupTitle, asset);
                  }
                }}
                onSelect={() => {
                  if (isSelectionMode || assetInteraction.selectionActive) {
                    assetSelectHandler(timelineManager, asset, timelineDay.getAssets(), timelineDay.groupTitle);
                    return;
                  }
                  void onSelectAssets(asset);
                }}
                onMouseEvent={(event) => {
                  handleSelectAssetCandidates(asset);
                  onAssetHover?.(event.isMouseOver ? asset : null);
                }}
                onPreview={isSelectionMode || assetInteraction.selectionActive
                  ? (asset) => void navigate({ targetRoute: 'current', assetId: asset.id })
                  : undefined}
                selected={isAssetSelected}
                selectionCandidate={isAssetSelectionCandidate}
                disabled={isAssetDisabled}
                thumbnailWidth={position.width}
                thumbnailHeight={position.height}
              />
            {/snippet}
          </Month>
        </div>
      {/if}
    {/each}
    <!-- spacer for leadout -->
    <div
      style:height={timelineManager.bottomSectionHeight + 'px'}
      style:position="absolute"
      style:left="0"
      style:right="0"
      style:transform={`translate3d(0,${timelineManager.topSectionHeight + timelineManager.bodySectionHeight}px,0)`}
    ></div>
  </section>
</section>

<Portal target="body">
  {#if assetViewerManager.isViewing}
    <TimelineAssetViewer bind:invisible {timelineManager} {withStacked} {isShared} {album} {person} />
  {/if}
</Portal>

<style>
  #asset-grid {
    contain: strict;
    scrollbar-width: none;
  }

  .timeline-month {
    contain: layout size paint;
    transform-style: flat;
    backface-visibility: hidden;
    transform-origin: center center;
  }
</style>
