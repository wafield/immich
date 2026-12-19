import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { loadUserLibraries } from '#lib/stores/library.store.ts';
import { findOrFail, removeById, replaceById } from '#lib/utils/array-utils.ts';
import {
  createLibrary,
  deleteLibrary,
  getAllLibraries,
  getLibraryStatistics,
  scanLibrary,
  updateLibrary,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getAllLibrariesQuery = () =>
  queryOptions({
    queryKey: QueryKeys.libraries(),
    queryFn: ({ signal }) => getAllLibraries({ signal }),
  });

export const getLibraryQuery = (id: string) =>
  queryOptions({
    ...getAllLibrariesQuery(),
    select: findOrFail(id),
  });

export const getLibraryStatisticsQuery = (id: string) =>
  queryOptions({
    queryKey: QueryKeys.libraryStatistics({ id }),
    queryFn: ({ signal }) => getLibraryStatistics({ id }, { signal }),
    refetchInterval: 30_000,
  });

export const createLibraryMutation = () =>
  asMutation(createLibrary, {
    onSuccess: async () => {
      void loadUserLibraries(true);
      await queryClient.invalidateQueries({ queryKey: QueryKeys.libraries(), exact: true });
    },
    meta: { error: { toast: 'errors.unable_to_create_library' } },
  });

export const updateLibraryMutation = () =>
  asMutation(updateLibrary, {
    onSuccess: async (library) => {
      void loadUserLibraries(true);
      queryClient.setQueryData(getAllLibrariesQuery().queryKey, (libraries) =>
        libraries?.map((item) => {
          if (item.id === library.id) {
            return library;
          }
          if (item.ownerId === library.ownerId) {
            return {
              ...item,
              automatedDailyMove: library.automatedDailyMove ? false : item.automatedDailyMove,
              isUploadDestination: library.isUploadDestination ? false : item.isUploadDestination,
            };
          }
          return item;
        }),
      );
      await queryClient.invalidateQueries({ queryKey: QueryKeys.libraryStatistics({ id: library.id }) });
    },
    meta: { success: { toast: 'admin.library_updated' }, error: { toast: 'errors.unable_to_update_library' } },
  });

export const deleteLibraryMutation = () =>
  asMutation(deleteLibrary, {
    onSuccess: (_, [{ id }]) => {
      void loadUserLibraries(true);
      queryClient.setQueryData(getAllLibrariesQuery().queryKey, removeById(id));
      queryClient.removeQueries({ queryKey: QueryKeys.libraryStatistics({ id }) });
    },
    meta: { success: { toast: 'admin.library_deleted' }, error: { toast: 'errors.unable_to_remove_library' } },
  });

export const scanLibraryMutation = () =>
  asMutation(scanLibrary, {
    meta: {
      success: { toast: { color: 'info', description: 'admin.scanning_library' } },
      error: { toast: 'errors.unable_to_scan_library' },
    },
  });
