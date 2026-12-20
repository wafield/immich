import { AssetInfoDisplay, defaultLang } from '#lib/constants.ts';
import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
import { convertBCP47, getPreferredLocale } from '#lib/utils/i18n.ts';
import { persisted } from 'svelte-persisted-store';
import { derived } from 'svelte/store';
import { browser } from '$app/env';

// Locale to use for formatting dates, numbers, etc.
export const localeSetting = persisted('locale', 'default', {
  serializer: {
    parse: (text) => convertBCP47(text) || 'default',
    stringify: (object = '') => object,
  },
});

const browserLocale = browser ? navigator.language : defaultLang.code;
export const locale = derived(localeSetting, (value) => (value === 'default' ? browserLocale : value));

const preferredLocale = browser ? getPreferredLocale() : undefined;
export const lang = persisted<string>('lang', preferredLocale || defaultLang.code, {
  serializer: {
    parse: (text) => convertBCP47(text),
    stringify: (object = '') => object,
  },
});

export interface MapSettings {
  allowDarkMode: boolean;
  includeArchived: boolean;
  onlyFavorites: boolean;
  withPartners: boolean;
  withSharedAlbums: boolean;
  showAssetPanel: boolean;
  relativeDate: string;
  dateAfter?: string;
  dateBefore?: string;
}

const defaultMapSettings = {
  allowDarkMode: true,
  includeArchived: false,
  onlyFavorites: false,
  withPartners: false,
  withSharedAlbums: false,
  showAssetPanel: false,
  relativeDate: '',
};

const persistedObject = <T>(key: string, defaults: T) =>
  persisted<T>(key, defaults, {
    serializer: {
      parse: (text) => ({ ...defaults, ...JSON.parse(text ?? null) }),
      stringify: JSON.stringify,
    },
  });

export const mapSettings = persistedObject<MapSettings>('map-settings', defaultMapSettings);

export interface AlbumViewSettings {
  view: string;
  filter: string;
  groupBy: string;
  groupOrder: string;
  sortBy: string;
  sortOrder: string;
  collapsedGroups: {
    // Grouping Option => Array<Group ID>
    [group: string]: string[];
  };
}

export interface PlacesViewSettings {
  groupBy: string;
  collapsedGroups: {
    // Grouping Option => Array<Group ID>
    [group: string]: string[];
  };
}

export enum SortOrder {
  Asc = 'asc',
  Desc = 'desc',
}

export enum AlbumViewMode {
  Cover = 'Cover',
  List = 'List',
}

export enum AlbumFilter {
  All = 'All',
  Owned = 'Owned',
  Shared = 'Shared',
}

export enum AlbumGroupBy {
  None = 'None',
  Year = 'Year',
  Owner = 'Owner',
}

export enum AlbumSortBy {
  Title = 'Title',
  ItemCount = 'ItemCount',
  DateModified = 'DateModified',
  DateCreated = 'DateCreated',
  MostRecentPhoto = 'MostRecentPhoto',
  OldestPhoto = 'OldestPhoto',
}

export const albumViewSettings = persisted<AlbumViewSettings>('album-view-settings', {
  view: AlbumViewMode.Cover,
  filter: AlbumFilter.All,
  groupBy: AlbumGroupBy.Year,
  groupOrder: SortOrder.Desc,
  sortBy: AlbumSortBy.MostRecentPhoto,
  sortOrder: SortOrder.Desc,
  collapsedGroups: {},
});

export enum PlacesGroupBy {
  None = 'None',
  Country = 'Country',
}

export const placesViewSettings = persisted<PlacesViewSettings>('places-view-settings', {
  groupBy: PlacesGroupBy.None,
  collapsedGroups: {},
});

export const showDeleteModal = persisted<boolean>('delete-confirm-dialog', true, {});

export const alwaysLoadOriginalFile = persisted<boolean>('always-load-original-file', false, {});

export const playVideoThumbnailOnHover = persisted<boolean>('play-video-thumbnail-on-hover', true, {});

export const loopVideo = persisted<boolean>('loop-video', true, {});

export const autoPlayVideo = persisted<boolean>('auto-play-video', true, {});

export const alwaysLoadOriginalVideo = persisted<boolean>('always-load-original-video', false, {});

export const recentAlbumsDropdown = persisted<boolean>('recent-albums-open', true, {});

export const hideBackupsReminder = persisted<boolean>('hide-backups-reminder', false, {});

export const hideScreenshots = persisted<boolean>('hide-screenshots', false, {});

export const selectedLibraries = persisted<string[]>('selected-libraries', [], {});

export const showLibraryIndicator = persisted<boolean>('show-library-indicator', false, {});

export const highlightAlbumAssets = persisted<boolean>('highlight-album-assets', false, {});

export const notInAnyAlbum = persisted<boolean>('not-in-any-album', false, {});

export const highlightMissingTimezone = persisted<boolean>('highlight-missing-timezone', false, {});

export const highlightMissingGps = persisted<boolean>('highlight-missing-gps', false, {});

export enum FolderAssetsSortBy {
  CaptureTime = 'capture-time',
  AddedTime = 'added-time',
  FileName = 'file-name',
}

export interface FolderViewSettings {
  sortBy: FolderAssetsSortBy;
  sortOrder: SortOrder;
}

export const folderViewSettings = persisted<FolderViewSettings>('folder-view-settings', {
  sortBy: FolderAssetsSortBy.FileName,
  sortOrder: SortOrder.Asc,
});

export enum RowSize {
  S = 'S',
  M = 'M',
  L = 'L',
  XL = 'XL',
}

export interface RowSizeLayout {
  rowHeight: number;
  headerHeight: number;
  gap: number;
}

export const ROW_SIZE_LAYOUT_OPTIONS_LARGE: Record<RowSize, RowSizeLayout> = {
  [RowSize.S]: { rowHeight: 150, headerHeight: 32, gap: 2 },
  [RowSize.M]: { rowHeight: 240, headerHeight: 48, gap: 3 },
  [RowSize.L]: { rowHeight: 320, headerHeight: 60, gap: 4 },
  [RowSize.XL]: { rowHeight: 540, headerHeight: 60, gap: 4 },
};

export const ROW_SIZE_LAYOUT_OPTIONS_SMALL: Record<RowSize, RowSizeLayout> = {
  [RowSize.S]: { rowHeight: 120, headerHeight: 32, gap: 2 },
  [RowSize.M]: { rowHeight: 180, headerHeight: 32, gap: 2 },
  [RowSize.L]: { rowHeight: 220, headerHeight: 32, gap: 2 },
  [RowSize.XL]: { rowHeight: 220, headerHeight: 32, gap: 2 },
};

export const ROW_SIZE_LAYOUT_OPTIONS: Record<RowSize, RowSizeLayout> = {
  get [RowSize.S]() {
    return mediaQueryManager.isLarge
      ? ROW_SIZE_LAYOUT_OPTIONS_LARGE[RowSize.S]
      : ROW_SIZE_LAYOUT_OPTIONS_SMALL[RowSize.S];
  },
  get [RowSize.M]() {
    return mediaQueryManager.isLarge
      ? ROW_SIZE_LAYOUT_OPTIONS_LARGE[RowSize.M]
      : ROW_SIZE_LAYOUT_OPTIONS_SMALL[RowSize.M];
  },
  get [RowSize.L]() {
    return mediaQueryManager.isLarge
      ? ROW_SIZE_LAYOUT_OPTIONS_LARGE[RowSize.L]
      : ROW_SIZE_LAYOUT_OPTIONS_SMALL[RowSize.L];
  },
  get [RowSize.XL]() {
    return mediaQueryManager.isLarge
      ? ROW_SIZE_LAYOUT_OPTIONS_LARGE[RowSize.XL]
      : ROW_SIZE_LAYOUT_OPTIONS_SMALL[RowSize.XL];
  },
};

export const rowSize = persisted<RowSize>('row-size', RowSize.M, {});

export const assetInfoDisplay = persisted<AssetInfoDisplay>('asset-info-display', AssetInfoDisplay.NONE, {});
