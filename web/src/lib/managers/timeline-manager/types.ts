import type { CameraFilter } from '#lib/utils/camera-utils.ts';
import type { TimelineDate, TimelineDateTime, TimelineYearMonth } from '#lib/utils/timeline-util.ts';
import type { AssetStackResponseDto, AssetVisibility } from '@immich/sdk';

export type { CameraFilter } from '#lib/utils/camera-utils.ts';

export type ViewportTopMonth = TimelineYearMonth | undefined | 'lead-in' | 'lead-out';

type AssetApiGetTimeBucketsRequest = Parameters<typeof import('@immich/sdk').getTimeBuckets>[0];

export type TimelineManagerOptions = Omit<AssetApiGetTimeBucketsRequest, 'size'> & {
  /**
   * If provided, only assets belonging to this album will be loaded and displayed.
   */
  timelineAlbumId?: string;
  /**
   * If true, the timeline will not be initialized automatically on creation.
   * Use this if you want to initialize the timeline manually.
   */
  deferInit?: boolean;
  /**
   * Filter assets by this set of IDs.
   */
  assetFilter?: Set<string>;
  /**
   * If true, only assets not belonging to any album will be loaded and displayed.
   */
  notInAnyAlbum?: boolean;
  cameraFilter?: CameraFilter;
};

export type AssetDescriptor = { id: string };

export type Direction = 'earlier' | 'later';

export type TimelineAsset = {
  id: string;
  ownerId: string;
  tags?: string[];
  ratio: number;
  thumbhash: string | null;

  /** Front-end-only concept. Derived from fileCreatedAt and localOffsetHours. */
  localDateTime: TimelineDateTime;
  createdAt: TimelineDateTime;
  deletedAt?: TimelineDateTime | null;
  fileCreatedAt: TimelineDateTime;
  localOffsetHours?: number | null;
  visibility: AssetVisibility;
  isFavorite: boolean;
  isTrashed: boolean;
  isNotInAnyAlbum?: boolean;
  isEdited: boolean;
  hasSidecar: boolean;
  libraryId: string | null;
  isVideo: boolean;
  isImage: boolean;
  stack: AssetStackResponseDto | null;
  duration: number | null;
  projectionType: string | null;
  livePhotoVideoId: string | null;
  city: string | null;
  country: string | null;
  people: string[] | null;
  latitude?: number | null;
  longitude?: number | null;
  originalFileName?: string;
  model?: string | null;
  dateTimeOriginal?: TimelineDateTime | null;
  description?: string | null;
  timeZone?: string | null;
};

export type MoveAsset = { asset: TimelineAsset; date: TimelineDate };

export interface Viewport {
  width: number;
  height: number;
}

interface AddAsset {
  type: 'add';
  values: TimelineAsset[];
}

interface UpdateAsset {
  type: 'update';
  values: TimelineAsset[];
}

interface DeleteAsset {
  type: 'delete';
  values: string[];
}

interface TrashAssets {
  type: 'trash';
  values: string[];
}

export type PendingChange = AddAsset | UpdateAsset | DeleteAsset | TrashAssets;

export type ScrubberMonth = {
  height: number;
  assetCount: number;
  year: number;
  month: number;
  title: string;
};

export interface UpdateGeometryOptions {
  invalidateHeight: boolean;
  noDefer?: boolean;
}
