import { BadRequestException } from '@nestjs/common';
import { Stats } from 'node:fs';
import path from 'node:path';
import { vitest } from 'vitest';
import { JOBS_LIBRARY_PAGINATION_SIZE } from 'src/constants.js';
import { SystemConfig, defaults } from 'src/dtos/config.dto.js';
import { CreateLibraryDto, UpdateLibraryDto, mapLibrary } from 'src/dtos/library.dto.js';
import { AssetStatus, AssetType, CronJob, ImmichWorker, JobName, JobStatus } from 'src/enum.js';
import { LibraryService } from 'src/services/library.service.js';
import type { ILibraryBulkIdsJob, ILibraryFileJob } from 'src/types.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { systemConfigStub } from 'test/fixtures/system-config.stub.js';
import { makeMockWatcher } from 'test/repositories/storage.repository.mock.js';
import { factory, newDate, newUuid } from 'test/small.factory.js';
import { ServiceMocks, makeStream, newTestService } from 'test/utils.js';

async function* mockWalk() {
  // eslint-disable-next-line unicorn/no-useless-promise-resolve-reject
  yield await Promise.resolve(['/data/user1/photo.jpg']);
}

describe(LibraryService.name, () => {
  let sut: LibraryService;

  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(LibraryService));

    mocks.database.tryLock.mockResolvedValue(true);
    mocks.config.getWorker.mockReturnValue(ImmichWorker.Microservices);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('onConfigInit', () => {
    it('should init cron job and handle config changes', async () => {
      mocks.cron.create.mockResolvedValue();
      mocks.cron.update.mockResolvedValue();

      await sut.onConfigInit({ newConfig: defaults });

      expect(mocks.cron.create).toHaveBeenCalled();

      await sut.onConfigUpdate({
        oldConfig: defaults,
        newConfig: {
          library: {
            scan: {
              enabled: true,
              cronExpression: '0 1 * * *',
            },
            watch: { enabled: false },
          },
        } as SystemConfig,
      });

      expect(mocks.cron.update).toHaveBeenCalledWith({
        name: CronJob.LibraryScan,
        expression: '0 1 * * *',
        start: true,
      });
    });

    it('should initialize watcher for all external libraries', async () => {
      const library1 = factory.library({ importPaths: ['/foo', '/bar'] });
      const library2 = factory.library({ importPaths: ['/xyz', '/asdf'] });

      mocks.library.getAll.mockResolvedValue([library1, library2]);

      mocks.library.get.mockImplementation((id) =>
        Promise.resolve([library1, library2].find((library) => library.id === id)),
      );
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });

      expect(mocks.storage.watch.mock.calls).toEqual(
        expect.arrayContaining([(library1.importPaths, expect.anything()), (library2.importPaths, expect.anything())]),
      );
    });

    it('should not initialize watcher when watching is disabled', async () => {
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchDisabled as SystemConfig });

      expect(mocks.storage.watch).not.toHaveBeenCalled();
    });

    it('should not initialize watcher when lock is taken', async () => {
      mocks.database.tryLock.mockResolvedValue(false);

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });

      expect(mocks.storage.watch).not.toHaveBeenCalled();
    });

    it('should not initialize library scan cron job when lock is taken', async () => {
      mocks.database.tryLock.mockResolvedValue(false);

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });

      expect(mocks.cron.create).not.toHaveBeenCalled();
    });
  });

  describe('onConfigUpdateEvent', () => {
    beforeEach(async () => {
      mocks.database.tryLock.mockResolvedValue(true);
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: defaults });
    });

    it('should do nothing if instance does not have the watch lock', async () => {
      mocks.database.tryLock.mockResolvedValue(false);
      await sut.onConfigInit({ newConfig: defaults });
      await sut.onConfigUpdate({ newConfig: systemConfigStub.libraryScan as SystemConfig, oldConfig: defaults });
      expect(mocks.cron.update).not.toHaveBeenCalled();
    });

    it('should update cron job and enable watching', async () => {
      mocks.library.getAll.mockResolvedValue([]);
      mocks.cron.create.mockResolvedValue();
      mocks.cron.update.mockResolvedValue();

      await sut.onConfigUpdate({
        newConfig: systemConfigStub.libraryScanAndWatch as SystemConfig,
        oldConfig: defaults,
      });

      expect(mocks.cron.update).toHaveBeenCalledWith({
        name: CronJob.LibraryScan,
        expression: systemConfigStub.libraryScan.library.scan.cronExpression,
        start: systemConfigStub.libraryScan.library.scan.enabled,
      });
    });

    it('should update cron job and disable watching', async () => {
      mocks.library.getAll.mockResolvedValue([]);
      mocks.cron.create.mockResolvedValue();
      mocks.cron.update.mockResolvedValue();

      await sut.onConfigUpdate({
        newConfig: systemConfigStub.libraryScanAndWatch as SystemConfig,
        oldConfig: defaults,
      });
      await sut.onConfigUpdate({
        newConfig: systemConfigStub.libraryScan as SystemConfig,
        oldConfig: defaults,
      });

      expect(mocks.cron.update).toHaveBeenCalledWith({
        name: CronJob.LibraryScan,
        expression: systemConfigStub.libraryScan.library.scan.cronExpression,
        start: systemConfigStub.libraryScan.library.scan.enabled,
      });
    });
  });

  describe('handleQueueSyncFiles', () => {
    it('should queue refresh of a new asset', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      mocks.library.get.mockResolvedValue(library);
      mocks.storage.walk.mockImplementation(mockWalk);
      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.asset.filterNewExternalAssetPaths.mockResolvedValue(['/data/user1/photo.jpg']);

      await sut.handleQueueSyncFiles({ id: library.id });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibrarySyncFiles,
        data: {
          libraryId: library.id,
          paths: ['/data/user1/photo.jpg'],
          progressCounter: 1,
        },
      });
    });

    it('should fail when library is not found', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      await expect(sut.handleQueueSyncFiles({ id: library.id })).resolves.toBe(JobStatus.Skipped);
    });

    it('should ignore import paths that do not exist', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });
      mocks.storage.stat.mockImplementation((path): Promise<Stats> => {
        if (path === library.importPaths[0]) {
          const error = { code: 'ENOENT' } as any;
          throw error;
        }
        return Promise.resolve({
          isDirectory: () => true,
        } as Stats);
      });

      mocks.storage.checkFileExists.mockResolvedValue(true);

      mocks.library.get.mockResolvedValue(library);

      await sut.handleQueueSyncFiles({ id: library.id });

      expect(mocks.storage.walk).toHaveBeenCalledWith({
        pathsToCrawl: [library.importPaths[1]],
        exclusionPatterns: [],
        includeHidden: false,
        take: JOBS_LIBRARY_PAGINATION_SIZE,
      });
    });
  });

  describe('handleQueueSyncFiles', () => {
    it('should queue refresh of a new asset', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      mocks.library.get.mockResolvedValue(library);
      mocks.storage.walk.mockImplementation(mockWalk);
      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.asset.filterNewExternalAssetPaths.mockResolvedValue(['/data/user1/photo.jpg']);

      await sut.handleQueueSyncFiles({ id: library.id });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibrarySyncFiles,
        data: {
          libraryId: library.id,
          paths: ['/data/user1/photo.jpg'],
          progressCounter: 1,
        },
      });
    });

    it("should fail when library can't be found", async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      await expect(sut.handleQueueSyncFiles({ id: library.id })).resolves.toBe(JobStatus.Skipped);
    });

    it('should ignore import paths that do not exist', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      mocks.storage.stat.mockImplementation((path): Promise<Stats> => {
        if (path === library.importPaths[0]) {
          const error = { code: 'ENOENT' } as any;
          throw error;
        }
        return Promise.resolve({
          isDirectory: () => true,
        } as Stats);
      });

      mocks.storage.checkFileExists.mockResolvedValue(true);

      mocks.library.get.mockResolvedValue(library);

      await sut.handleQueueSyncFiles({ id: library.id });

      expect(mocks.storage.walk).toHaveBeenCalledWith({
        pathsToCrawl: [library.importPaths[1]],
        exclusionPatterns: [],
        includeHidden: false,
        take: JOBS_LIBRARY_PAGINATION_SIZE,
      });
    });

    it('should merge sentinel exclusion patterns into walk', async () => {
      const library = factory.library({ importPaths: ['/foo'], exclusionPatterns: ['**/Raw/**'] });

      mocks.storage.stat.mockResolvedValue({
        isDirectory: () => true,
      } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.findSentinelPatterns.mockResolvedValue(['/foo/sub/**']);
      mocks.library.get.mockResolvedValue(library);

      await sut.handleQueueSyncFiles({ id: library.id });

      expect(mocks.storage.findSentinelPatterns).toHaveBeenCalledWith(['/foo'], '.nomedia', ['**/Raw/**']);
      expect(mocks.storage.walk).toHaveBeenCalledWith({
        pathsToCrawl: ['/foo'],
        exclusionPatterns: ['**/Raw/**', '/foo/sub/**'],
        includeHidden: false,
        take: JOBS_LIBRARY_PAGINATION_SIZE,
      });
    });
  });

  describe('handleQueueSyncAssets', () => {
    it('should offline assets outside the import paths or covered by an exclusion pattern', async () => {
      const library = factory.library({ importPaths: ['/import/'], exclusionPatterns: ['**/raw/**'] });
      const asset = AssetFactory.create({ libraryId: library.id, originalPath: '/import/photo.jpg' });

      mocks.library.get.mockResolvedValue(library);
      mocks.asset.getLibraryAssetCount.mockResolvedValue(3);
      mocks.asset.detectOfflineExternalAssets.mockResolvedValue(2);
      mocks.library.streamAssetIds.mockReturnValue(makeStream([asset]));

      await expect(sut.handleQueueSyncAssets({ id: library.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.detectOfflineExternalAssets).toHaveBeenCalledWith(library.id, expect.any(Function));
      const [, isInLibrary] = mocks.asset.detectOfflineExternalAssets.mock.calls[0];
      expect(isInLibrary('/import/photo.jpg')).toBe(true);
      expect(isInLibrary('/elsewhere/photo.jpg')).toBe(false);
      expect(isInLibrary('/import/RAW/photo.jpg')).toBe(false);
    });

    it('should not queue asset sync when every asset was offlined', async () => {
      const library = factory.library({ importPaths: ['/import/'] });

      mocks.library.get.mockResolvedValue(library);
      mocks.asset.getLibraryAssetCount.mockResolvedValue(1);
      mocks.asset.detectOfflineExternalAssets.mockResolvedValue(1);

      await expect(sut.handleQueueSyncAssets({ id: library.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.library.streamAssetIds).not.toHaveBeenCalled();
      expect(mocks.job.queue).not.toHaveBeenCalled();
    });

    it('should skip an empty library', async () => {
      const library = factory.library();

      mocks.library.get.mockResolvedValue(library);
      mocks.asset.getLibraryAssetCount.mockResolvedValue(0);

      const response = await sut.handleQueueSyncAssets({ id: library.id });

      expect(response).toBe(JobStatus.Success);
      expect(mocks.asset.detectOfflineExternalAssets).not.toHaveBeenCalled();
    });

    it('should queue asset sync', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });
      const asset = AssetFactory.create({ libraryId: library.id, isExternal: true });

      mocks.library.get.mockResolvedValue(library);
      mocks.asset.detectOfflineExternalAssets.mockResolvedValue(0);
      mocks.library.streamAssetIds.mockReturnValue(makeStream([asset]));
      mocks.asset.getLibraryAssetCount.mockResolvedValue(1);

      const response = await sut.handleQueueSyncAssets({ id: library.id });

      expect(mocks.job.queue).toBeCalledWith({
        name: JobName.LibrarySyncAssets,
        data: {
          libraryId: library.id,
          importPaths: library.importPaths,
          exclusionPatterns: library.exclusionPatterns,
          assetIds: [asset.id],
          progressCounter: 1,
          totalAssets: 1,
        },
      });

      expect(response).toBe(JobStatus.Success);
    });

    it('should merge sentinel exclusion patterns into offline check and sync queue', async () => {
      const library = factory.library({ importPaths: ['/foo'], exclusionPatterns: ['**/Raw/**'] });
      const asset = AssetFactory.create({ libraryId: library.id, isExternal: true });

      mocks.storage.stat.mockResolvedValue({
        isDirectory: () => true,
      } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.findSentinelPatterns.mockResolvedValue(['/foo/sub/**']);
      mocks.library.get.mockResolvedValue(library);
      mocks.library.streamAssetIds.mockReturnValue(makeStream([asset]));
      mocks.asset.getLibraryAssetCount.mockResolvedValue(1);
      mocks.asset.detectOfflineExternalAssets.mockResolvedValue(0);

      const response = await sut.handleQueueSyncAssets({ id: library.id });

      expect(response).toBe(JobStatus.Success);
      expect(mocks.storage.findSentinelPatterns).toHaveBeenCalledWith(['/foo'], '.nomedia', ['**/Raw/**']);
      expect(mocks.asset.detectOfflineExternalAssets).toHaveBeenCalledWith(library.id, library.importPaths, [
        '**/Raw/**',
        '/foo/sub/**',
      ]);
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibrarySyncAssets,
        data: {
          libraryId: library.id,
          importPaths: library.importPaths,
          exclusionPatterns: ['**/Raw/**', '/foo/sub/**'],
          assetIds: [asset.id],
          progressCounter: 1,
          totalAssets: 1,
        },
      });
    });

    it("should fail if library can't be found", async () => {
      await expect(sut.handleQueueSyncAssets({ id: newUuid() })).resolves.toBe(JobStatus.Skipped);
    });
  });

  describe('handleSyncAssets', () => {
    it('should immediately queue deletion for assets no longer on disk', async () => {
      const asset = AssetFactory.create({ libraryId: 'library-id', isExternal: true });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('ENOENT, no such file or directory'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.AssetDelete, data: { id: asset.id, deleteOnDisk: false } },
      ]);
      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
    });

    it('should immediately queue deletion for assets unreadable on disk', async () => {
      const asset = AssetFactory.create({ libraryId: 'library-id', isExternal: true });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/data/user2'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('Could not read file'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.AssetDelete, data: { id: asset.id, deleteOnDisk: false } },
      ]);
      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
    });

    it('should queue deletion for previously offlined active assets still missing from disk', async () => {
      const asset = AssetFactory.create({ isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/data/user2'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('Could not read file'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.AssetDelete, data: { id: asset.id, deleteOnDisk: false } },
      ]);
      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
    });

    it('should offline trashed assets missing from disk', async () => {
      const asset = AssetFactory.create({ status: AssetStatus.Trashed, isOffline: false, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/data/user2'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('Could not read file'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).toHaveBeenCalledWith([asset.id], { isOffline: true });
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should do nothing with offline trashed assets still missing from disk', async () => {
      const asset = AssetFactory.create({ status: AssetStatus.Trashed, isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/data/user2'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('Could not read file'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should do nothing with deleted assets missing from disk', async () => {
      const asset = AssetFactory.create({ status: AssetStatus.Deleted, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/data/user2'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockRejectedValue(new Error('Could not read file'));

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should un-trash an asset previously marked as offline', async () => {
      const asset = AssetFactory.create({ originalPath: '/original/path.jpg', isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/original/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime: newDate() } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).toHaveBeenCalledWith([asset.id], {
        isOffline: false,
        deletedAt: null,
      });
    });

    it('should do nothing with offline asset if covered by exclusion pattern', async () => {
      const asset = AssetFactory.create({ originalPath: '/original/path.jpg', isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/original/'],
        exclusionPatterns: ['**/path.jpg'],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime: newDate() } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).not.toHaveBeenCalled();

      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should do nothing with offline asset if not in import path', async () => {
      const asset = AssetFactory.create({ originalPath: '/original/path.jpg', isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/import/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime: newDate() } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).not.toHaveBeenCalled();

      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should do nothing with unchanged online assets', async () => {
      const asset = AssetFactory.create({ libraryId: 'library-id', isExternal: true });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime: asset.fileModifiedAt } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should not touch fileCreatedAt when un-trashing an asset previously marked as offline', async () => {
      const asset = AssetFactory.create({ isOffline: true, deletedAt: newDate() });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime: newDate() } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.updateAll).toHaveBeenCalledWith(
        [asset.id],
        expect.not.objectContaining({
          fileCreatedAt: expect.anything(),
        }),
      );
    });

    it('should update with online assets that have changed', async () => {
      const asset = AssetFactory.create({ libraryId: 'library-id', isExternal: true });
      const mockAssetJob: ILibraryBulkIdsJob = {
        assetIds: [asset.id],
        libraryId: newUuid(),
        importPaths: ['/'],
        exclusionPatterns: [],
        totalAssets: 1,
        progressCounter: 0,
      };

      const mtime = new Date(asset.fileModifiedAt.getDate() + 1);

      mocks.assetJob.getForSyncAssets.mockResolvedValue([asset]);
      mocks.storage.stat.mockResolvedValue({ mtime } as Stats);

      await expect(sut.handleSyncAssets(mockAssetJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        {
          name: JobName.SidecarCheck,
          data: {
            id: asset.id,
            source: 'upload',
          },
        },
      ]);
    });
  });

  describe('handleSyncFiles', () => {
    beforeEach(() => {
      mocks.storage.stat.mockResolvedValue({
        size: 100,
        mtime: new Date('2023-01-01'),
        ctime: new Date('2023-01-01'),
      } as Stats);
      mocks.crypto.hashFile.mockResolvedValue(Buffer.from('mock-hash'));
    });

    it('should import a new asset', async () => {
      const library = factory.library();
      const asset = AssetFactory.create();

      const mockLibraryJob: ILibraryFileJob = {
        libraryId: library.id,
        paths: ['/data/user1/photo.jpg'],
      };

      mocks.asset.createAll.mockResolvedValue([asset.id]);
      mocks.library.get.mockResolvedValue(library);

      await expect(sut.handleSyncFiles(mockLibraryJob)).resolves.toBe(JobStatus.Success);
      expect(mocks.asset.createAll).toHaveBeenCalledWith([
        expect.objectContaining({
          ownerId: library.ownerId,
          libraryId: library.id,
          originalPath: path.normalize('/data/user1/photo.jpg'),
          type: AssetType.Image,
          originalFileName: 'photo.jpg',
          isExternal: true,
        }),
      ]);
      expect(mocks.event.emit).toHaveBeenCalledWith('AssetCreate', {
        asset: { id: asset.id, ownerId: library.ownerId },
      });

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        {
          name: JobName.SidecarCheck,
          data: {
            id: asset.id,
            source: 'upload',
          },
        },
      ]);
    });

    it('should not import an asset to a soft deleted library', async () => {
      const library = factory.library({ deletedAt: new Date() });

      const mockLibraryJob: ILibraryFileJob = {
        libraryId: library.id,
        paths: ['/data/user1/photo.jpg'],
      };

      mocks.library.get.mockResolvedValue(library);

      await expect(sut.handleSyncFiles(mockLibraryJob)).resolves.toBe(JobStatus.Failed);

      expect(mocks.asset.createAll.mock.calls).toEqual([]);
    });

    it('should skip duplicate assets found across owned or shared libraries before insertion and create notifications', async () => {
      const library = factory.library();
      const hash1 = Buffer.from('hash-1');
      const hash2 = Buffer.from('hash-2');

      const mockLibraryJob: ILibraryFileJob = {
        libraryId: library.id,
        paths: ['/data/user1/photo1.jpg', '/data/user1/photo2.jpg'],
      };

      mocks.crypto.hashFile.mockResolvedValueOnce(hash1).mockResolvedValueOnce(hash2);
      mocks.library.get.mockResolvedValue(library);
      mocks.asset.getByChecksums.mockResolvedValue([
        {
          id: 'existing-id',
          checksum: hash2,
          deletedAt: null,
          originalPath: '/data/shared/existing.jpg',
          libraryName: 'Shared Library',
        },
      ]);
      mocks.asset.createAll.mockResolvedValue(['asset-id-1']);
      mocks.notification.create.mockResolvedValue({ id: 'notification-id' } as any);

      await expect(sut.handleSyncFiles(mockLibraryJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.getByChecksums).toHaveBeenCalledWith(library.ownerId, [hash1, hash2]);
      expect(mocks.asset.createAll).toHaveBeenCalledTimes(1);
      expect(mocks.asset.createAll).toHaveBeenCalledWith([
        expect.objectContaining({
          originalPath: path.normalize('/data/user1/photo1.jpg'),
        }),
      ]);
      expect(mocks.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: library.ownerId,
          type: 'SystemMessage',
          level: 'warning',
          title: 'Duplicate File Skipped',
          description: `File duplicate detected.\nNew: ${path.normalize('/data/user1/photo2.jpg')} from ${library.name}\nExisting: /data/shared/existing.jpg from Shared Library`,
        }),
      );
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_notification', library.ownerId, expect.anything());
    });

    it('should catch checksum unique constraint errors, insert non-duplicates individually, and create notifications', async () => {
      const library = factory.library();
      const hash1 = Buffer.from('hash-1');
      const hash2 = Buffer.from('hash-2');
      const duplicateAsset = AssetFactory.create({ checksum: hash2, originalPath: '/data/user1/existing.jpg' });

      const mockLibraryJob: ILibraryFileJob = {
        libraryId: library.id,
        paths: ['/data/user1/photo1.jpg', '/data/user1/photo2.jpg'],
      };

      mocks.crypto.hashFile.mockResolvedValueOnce(hash1).mockResolvedValueOnce(hash2);

      const dbError = new Error('unique constraint');
      (dbError as any).constraint_name = 'asset_ownerId_libraryId_checksum_idx';
      mocks.asset.createAll
        .mockRejectedValueOnce(dbError)
        .mockResolvedValueOnce(['asset-id-1'])
        .mockRejectedValueOnce(dbError);

      mocks.library.get.mockResolvedValue(library);
      mocks.asset.getByChecksums.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: duplicateAsset.id,
          checksum: duplicateAsset.checksum,
          deletedAt: null,
          originalPath: duplicateAsset.originalPath,
          libraryName: null,
        },
      ]);
      mocks.notification.create.mockResolvedValue({ id: 'notification-id' } as any);

      await expect(sut.handleSyncFiles(mockLibraryJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.asset.createAll).toHaveBeenCalledTimes(3);

      expect(mocks.asset.getByChecksums).toHaveBeenNthCalledWith(2, library.ownerId, [hash2]);

      expect(mocks.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: library.ownerId,
          type: 'SystemMessage',
          level: 'warning',
          title: 'Duplicate File Skipped',
          description: `File duplicate detected.\nNew: ${path.normalize('/data/user1/photo2.jpg')} from ${library.name}\nExisting: /data/user1/existing.jpg from Default Library`,
        }),
      );

      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_notification', library.ownerId, expect.anything());
    });
  });

  describe('delete', () => {
    it('should delete a library', async () => {
      const library = factory.library();

      mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(AssetFactory.create());
      mocks.library.get.mockResolvedValue(library);

      await sut.delete(library.id);

      expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.LibraryDelete, data: { id: library.id } });
      expect(mocks.library.softDelete).toHaveBeenCalledWith(library.id);
      expect(mocks.event.emit).toHaveBeenCalledWith('LibraryDelete');
    });

    it('should allow an external library to be deleted', async () => {
      const library = factory.library();

      mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(AssetFactory.create());
      mocks.library.get.mockResolvedValue(library);

      await sut.delete(library.id);

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibraryDelete,
        data: { id: library.id },
      });

      expect(mocks.library.softDelete).toHaveBeenCalledWith(library.id);
    });

    it('should unwatch an external library when deleted', async () => {
      const library = factory.library({ importPaths: ['/foo', '/bar'] });

      mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(AssetFactory.create());
      mocks.library.get.mockResolvedValue(library);
      mocks.library.getAll.mockResolvedValue([library]);

      const mockClose = vitest.fn();
      mocks.storage.watch.mockImplementation(makeMockWatcher({ close: mockClose }));
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });
      await sut.delete(library.id);

      expect(mockClose).toHaveBeenCalled();
    });
  });

  describe('get', () => {
    it('should return a library', async () => {
      const library = factory.library();

      mocks.library.get.mockResolvedValue(library);

      await expect(sut.get(library.id)).resolves.toEqual(
        expect.objectContaining({
          id: library.id,
          name: library.name,
          ownerId: library.ownerId,
        }),
      );

      expect(mocks.library.get).toHaveBeenCalledWith(library.id);
    });

    it('should throw an error when a library is not found', async () => {
      const library = factory.library();

      await expect(sut.get(library.id)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.library.get).toHaveBeenCalledWith(library.id);
    });
  });

  describe('getStatistics', () => {
    it('should return library statistics', async () => {
      const library = factory.library();

      mocks.library.getStatistics.mockResolvedValue({ photos: 10, videos: 0, total: 10, usage: 1337 });
      await expect(sut.getStatistics(library.id)).resolves.toEqual({
        photos: 10,
        videos: 0,
        total: 10,
        usage: 1337,
      });

      expect(mocks.library.getStatistics).toHaveBeenCalledWith(library.id);
    });
  });

  describe('create', () => {
    describe('external library', () => {
      it('should create with default settings', async () => {
        const library = factory.library();

        mocks.library.create.mockResolvedValue(library);
        await expect(sut.create({ ownerId: authStub.admin.user.id })).resolves.toEqual(
          expect.objectContaining({
            id: library.id,
            name: library.name,
            ownerId: library.ownerId,
            assetCount: 0,
            importPaths: [],
            exclusionPatterns: [],
            createdAt: library.createdAt,
            updatedAt: library.updatedAt,
            refreshedAt: null,
          }),
        );

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            name: expect.any(String),
            importPaths: [],
            exclusionPatterns: expect.any(Array),
          }),
        );
        expect(mocks.event.emit).toHaveBeenCalledWith('LibraryCreate');
      });

      it('should create with name', async () => {
        const library = factory.library();

        mocks.library.create.mockResolvedValue(library);

        await expect(sut.create({ ownerId: authStub.admin.user.id, name: 'My Awesome Library' })).resolves.toEqual(
          expect.objectContaining({
            id: library.id,
            name: library.name,
            ownerId: library.ownerId,
            assetCount: 0,
            importPaths: [],
            exclusionPatterns: [],
            createdAt: library.createdAt,
            updatedAt: library.updatedAt,
            refreshedAt: null,
          }),
        );

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'My Awesome Library',
            importPaths: [],
            exclusionPatterns: expect.any(Array),
          }),
        );
      });

      it('should create with import paths', async () => {
        const library = factory.library();

        mocks.library.create.mockResolvedValue(library);
        await expect(
          sut.create({
            ownerId: authStub.admin.user.id,
            importPaths: ['/data/images', '/data/videos'],
          }),
        ).resolves.toEqual(
          expect.objectContaining({
            id: library.id,
            name: library.name,
            ownerId: library.ownerId,
            assetCount: 0,
            importPaths: [],
            exclusionPatterns: [],
            createdAt: library.createdAt,
            updatedAt: library.updatedAt,
            refreshedAt: null,
          }),
        );

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            name: expect.any(String),
            importPaths: ['/data/images', '/data/videos'],
            exclusionPatterns: expect.any(Array),
          }),
        );
      });

      it('should create watched with import paths', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.create.mockResolvedValue(library);
        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([]);
        mocks.cron.create.mockResolvedValue();

        await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });
        await sut.create({ ownerId: authStub.admin.user.id, importPaths: library.importPaths });
      });

      it('should create with exclusion patterns', async () => {
        const library = factory.library();

        mocks.library.create.mockResolvedValue(library);
        await expect(
          sut.create({
            ownerId: authStub.admin.user.id,
            exclusionPatterns: ['*.tmp', '*.bak'],
          }),
        ).resolves.toEqual(
          expect.objectContaining({
            id: library.id,
            name: library.name,
            ownerId: library.ownerId,
            assetCount: 0,
            importPaths: [],
            exclusionPatterns: [],
            createdAt: library.createdAt,
            updatedAt: library.updatedAt,
            refreshedAt: null,
          }),
        );

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            name: expect.any(String),
            importPaths: [],
            exclusionPatterns: ['*.tmp', '*.bak'],
          }),
        );
      });

      it('should create with uiColor when provided', async () => {
        const library = factory.library({ uiColor: '#ff0000ff' });

        mocks.library.create.mockResolvedValue(library);
        await expect(
          sut.create({
            ownerId: authStub.admin.user.id,
            uiColor: '#ff0000ff',
          }),
        ).resolves.toEqual(expect.objectContaining({ uiColor: '#ff0000ff' }));

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            uiColor: '#ff0000ff',
          }),
        );
      });

      it('should create with shared when provided', async () => {
        const library = factory.library({ shared: true });

        mocks.library.create.mockResolvedValue(library);
        await expect(
          sut.create({
            ownerId: authStub.admin.user.id,
            shared: true,
          }),
        ).resolves.toEqual(expect.objectContaining({ shared: true }));

        expect(mocks.library.create).toHaveBeenCalledWith(
          expect.objectContaining({
            shared: true,
          }),
        );
      });
    });
  });

  describe('getAll', () => {
    it('should get all libraries for admin', async () => {
      const library = factory.library();

      mocks.library.getAll.mockResolvedValue([library]);

      await expect(sut.getAll(authStub.admin)).resolves.toEqual([expect.objectContaining({ id: library.id })]);
      expect(mocks.library.getAll).toHaveBeenCalledWith(false, undefined);
    });

    it('should get owned and shared libraries for non-admin', async () => {
      const library = factory.library();

      mocks.library.getAll.mockResolvedValue([library]);

      await expect(sut.getAll(authStub.user1)).resolves.toEqual([expect.objectContaining({ id: library.id })]);
      expect(mocks.library.getAll).toHaveBeenCalledWith(false, authStub.user1.user.id);
    });
  });

  describe('handleQueueCleanup', () => {
    it('should queue cleanup jobs', async () => {
      const library1 = factory.library({ deletedAt: new Date() });
      const library2 = factory.library({ deletedAt: new Date() });

      mocks.library.getAllDeleted.mockResolvedValue([library1, library2]);
      await expect(sut.handleQueueCleanup()).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.LibraryDelete, data: { id: library1.id } },
        { name: JobName.LibraryDelete, data: { id: library2.id } },
      ]);
    });
  });

  describe('update', () => {
    beforeEach(async () => {
      mocks.library.getAll.mockResolvedValue([]);
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });
    });

    it('should throw an error if an import path is invalid', async () => {
      const library = factory.library();

      mocks.library.update.mockResolvedValue(library);
      mocks.library.get.mockResolvedValue(library);

      await expect(sut.update('library-id', { importPaths: ['foo/bar'] })).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.library.update).not.toHaveBeenCalled();
    });

    it('should update library', async () => {
      const library = factory.library();

      mocks.library.update.mockResolvedValue(library);
      mocks.library.get.mockResolvedValue(library);
      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);

      const cwd = process.cwd();

      await expect(sut.update('library-id', { importPaths: [`${cwd}/foo/bar`] })).resolves.toEqual(mapLibrary(library));
      expect(mocks.library.update).toHaveBeenCalledWith(
        'library-id',
        expect.objectContaining({ importPaths: [`${cwd}/foo/bar`] }),
      );
      expect(mocks.event.emit).toHaveBeenCalledWith('LibraryUpdate');
    });

    it('should throw an error if an uploadPath is invalid', async () => {
      const library = factory.library();

      mocks.library.update.mockResolvedValue(library);
      mocks.library.get.mockResolvedValue(library);

      await expect(sut.update('library-id', { uploadPath: 'relative/upload/path' })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.library.update).not.toHaveBeenCalled();
    });

    it('should update library with uploadPath', async () => {
      const cwd = process.cwd();
      const validPath = `${cwd}/path/to/upload`;
      const library = factory.library({ uploadPath: validPath });

      mocks.library.update.mockResolvedValue(library);
      mocks.library.get.mockResolvedValue(library);
      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);

      await expect(sut.update('library-id', { uploadPath: validPath })).resolves.toEqual(mapLibrary(library));
      expect(mocks.library.update).toHaveBeenCalledWith(
        'library-id',
        expect.objectContaining({ uploadPath: validPath }),
      );
    });

    it('should reject update if uploadPath exceeds 128 characters', () => {
      expect(() => UpdateLibraryDto.create({ uploadPath: 'a'.repeat(129) })).toThrow();
    });

    it('should update shared status', async () => {
      const library = factory.library({ shared: true });

      mocks.library.get.mockResolvedValue(library);
      mocks.library.update.mockResolvedValue(library);

      await expect(sut.update('library-id', { shared: true })).resolves.toEqual(mapLibrary(library));
      expect(mocks.library.update).toHaveBeenCalledWith('library-id', expect.objectContaining({ shared: true }));
      expect(mocks.session.markAllPendingSyncReset).not.toHaveBeenCalled();
    });

    it('should mark all sessions pending sync reset when shared is enabled', async () => {
      const library = factory.library({ shared: false });
      const updatedLibrary = factory.library({ ...library, shared: true });

      mocks.library.get.mockResolvedValue(library);
      mocks.library.update.mockResolvedValue(updatedLibrary);
      mocks.session.markAllPendingSyncReset.mockResolvedValue();

      await expect(sut.update('library-id', { shared: true })).resolves.toEqual(mapLibrary(updatedLibrary));
      expect(mocks.session.markAllPendingSyncReset).toHaveBeenCalledTimes(1);
    });

    it('should mark all sessions pending sync reset when shared is disabled', async () => {
      const library = factory.library({ shared: true });
      const updatedLibrary = factory.library({ ...library, shared: false });

      mocks.library.get.mockResolvedValue(library);
      mocks.library.update.mockResolvedValue(updatedLibrary);
      mocks.session.markAllPendingSyncReset.mockResolvedValue();

      await expect(sut.update('library-id', { shared: false })).resolves.toEqual(mapLibrary(updatedLibrary));
      expect(mocks.session.markAllPendingSyncReset).toHaveBeenCalledTimes(1);
    });

    it('should not mark sessions pending sync reset when shared is omitted', async () => {
      const library = factory.library({ shared: false });
      const updatedLibrary = factory.library({ ...library, name: 'Renamed' });

      mocks.library.get.mockResolvedValue(library);
      mocks.library.update.mockResolvedValue(updatedLibrary);

      await expect(sut.update('library-id', { name: 'Renamed' })).resolves.toEqual(mapLibrary(updatedLibrary));
      expect(mocks.session.markAllPendingSyncReset).not.toHaveBeenCalled();
    });

    it('should reject enabling automatedDailyMove if no uploadPath is configured', async () => {
      const library = factory.library({ uploadPath: null });
      mocks.library.get.mockResolvedValue(library);

      await expect(sut.update('library-id', { automatedDailyMove: true })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should reject enabling automatedDailyMove if uploadPath does not exist on disk', async () => {
      const library = factory.library({ uploadPath: '/missing/path' });
      mocks.library.get.mockResolvedValue(library);
      mocks.storage.existsSync.mockReturnValue(false);

      await expect(sut.update('library-id', { automatedDailyMove: true })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should clear automatedDailyMove from other libraries owned by same user and update target library', async () => {
      const library = factory.library({ id: 'library-id', ownerId: 'user-1', uploadPath: '/valid/upload/path' });
      const updatedLibrary = factory.library({
        ...library,
        automatedDailyMove: true,
      });

      mocks.library.get.mockResolvedValue(library);
      mocks.storage.existsSync.mockReturnValue(true);
      mocks.library.clearDailyMoveForOwner.mockResolvedValue([]);
      mocks.library.update.mockResolvedValue(updatedLibrary);

      await expect(sut.update('library-id', { automatedDailyMove: true })).resolves.toEqual(mapLibrary(updatedLibrary));

      expect(mocks.library.clearDailyMoveForOwner).toHaveBeenCalledWith('user-1', 'library-id');
      expect(mocks.library.update).toHaveBeenCalledWith(
        'library-id',
        expect.objectContaining({ automatedDailyMove: true }),
      );
    });

    it('should reject enabling isUploadDestination if no uploadPath is configured', async () => {
      const library = factory.library({ uploadPath: null });
      mocks.library.get.mockResolvedValue(library);

      await expect(sut.update('library-id', { isUploadDestination: true })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should reject enabling isUploadDestination if uploadPath does not exist on disk', async () => {
      const library = factory.library({ uploadPath: '/missing/path' });
      mocks.library.get.mockResolvedValue(library);
      mocks.storage.existsSync.mockReturnValue(false);

      await expect(sut.update('library-id', { isUploadDestination: true })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should clear isUploadDestination from other libraries owned by same user and update target library', async () => {
      const library = factory.library({ id: 'library-id', ownerId: 'user-1', uploadPath: '/valid/upload/path' });
      const updatedLibrary = factory.library({
        ...library,
        isUploadDestination: true,
      });

      mocks.library.get.mockResolvedValue(library);
      mocks.storage.existsSync.mockReturnValue(true);
      mocks.library.clearUploadDestinationForOwner.mockResolvedValue([]);
      mocks.library.update.mockResolvedValue(updatedLibrary);

      await expect(sut.update('library-id', { isUploadDestination: true })).resolves.toEqual(
        mapLibrary(updatedLibrary),
      );

      expect(mocks.library.clearUploadDestinationForOwner).toHaveBeenCalledWith('user-1', 'library-id');
      expect(mocks.library.update).toHaveBeenCalledWith(
        'library-id',
        expect.objectContaining({ isUploadDestination: true }),
      );
    });
  });

  describe('create', () => {
    it('should create library with uploadPath when provided', async () => {
      const library = factory.library({ uploadPath: '/custom/upload/path' });

      mocks.library.create.mockResolvedValue(library);

      await expect(
        sut.create({ ownerId: 'owner-id', name: 'My Library', uploadPath: '/custom/upload/path' }),
      ).resolves.toEqual(mapLibrary(library));

      expect(mocks.library.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: 'owner-id',
          name: 'My Library',
          uploadPath: '/custom/upload/path',
        }),
      );
    });

    it('should reject creation if uploadPath exceeds 128 characters', () => {
      expect(() => CreateLibraryDto.create({ ownerId: newUuid(), uploadPath: 'a'.repeat(129) })).toThrow();
    });

    it('should reject creation with automatedDailyMove if uploadPath is missing', async () => {
      await expect(
        sut.create({ ownerId: 'owner-id', name: 'My Library', automatedDailyMove: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should create library with automatedDailyMove and clear previous library for owner', async () => {
      const library = factory.library({
        ownerId: 'owner-id',
        uploadPath: '/custom/upload/path',
        automatedDailyMove: true,
      });

      mocks.storage.existsSync.mockReturnValue(true);
      mocks.library.clearDailyMoveForOwner.mockResolvedValue([]);
      mocks.library.create.mockResolvedValue(library);

      await expect(
        sut.create({
          ownerId: 'owner-id',
          name: 'My Library',
          uploadPath: '/custom/upload/path',
          automatedDailyMove: true,
        }),
      ).resolves.toEqual(mapLibrary(library));

      expect(mocks.library.clearDailyMoveForOwner).toHaveBeenCalledWith('owner-id');
    });

    it('should reject creation with isUploadDestination if uploadPath is missing', async () => {
      await expect(
        sut.create({ ownerId: 'owner-id', name: 'My Library', isUploadDestination: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should create library with isUploadDestination and clear previous library for owner', async () => {
      const library = factory.library({
        ownerId: 'owner-id',
        uploadPath: '/custom/upload/path',
        isUploadDestination: true,
      });

      mocks.storage.existsSync.mockReturnValue(true);
      mocks.library.clearUploadDestinationForOwner.mockResolvedValue([]);
      mocks.library.create.mockResolvedValue(library);

      await expect(
        sut.create({
          ownerId: 'owner-id',
          name: 'My Library',
          uploadPath: '/custom/upload/path',
          isUploadDestination: true,
        }),
      ).resolves.toEqual(mapLibrary(library));

      expect(mocks.library.clearUploadDestinationForOwner).toHaveBeenCalledWith('owner-id');
    });
  });

  describe('onShutdown', () => {
    it('should do nothing if instance does not have the watch lock', async () => {
      await sut.onShutdown();
    });
  });

  describe('watchAll', () => {
    it('should return false if instance does not have the watch lock', async () => {
      await expect(sut.watchAll()).resolves.toBe(false);
    });

    describe('watching disabled', () => {
      beforeEach(async () => {
        mocks.cron.create.mockResolvedValue();

        await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchDisabled as SystemConfig });
      });

      it('should not watch library', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.getAll.mockResolvedValue([library]);

        await sut.watchAll();

        expect(mocks.storage.watch).not.toHaveBeenCalled();
      });
    });

    describe('watching enabled', () => {
      beforeEach(async () => {
        mocks.library.getAll.mockResolvedValue([]);
        mocks.cron.create.mockResolvedValue();

        await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });
      });

      it('should watch library', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);

        await sut.watchAll();

        expect(mocks.storage.watch).toHaveBeenCalledWith(library.importPaths, expect.anything(), expect.anything());
      });

      it('should exclude paths from the watcher', async () => {
        const library = factory.library({
          importPaths: ['/foo', '/bar'],
          exclusionPatterns: ['**/excluded/**'],
        });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);

        await sut.watchAll();

        expect(mocks.storage.watch).toHaveBeenCalledWith(
          library.importPaths,
          expect.objectContaining({ ignored: library.exclusionPatterns }),
          expect.anything(),
        );
      });

      it('should watch and unwatch library', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.getAll.mockResolvedValue([library]);
        mocks.library.get.mockResolvedValue(library);
        const mockClose = vitest.fn();
        mocks.storage.watch.mockImplementation(makeMockWatcher({ close: mockClose }));

        await sut.watchAll();
        await sut.unwatch(library.id);

        expect(mockClose).toHaveBeenCalled();
      });

      it('should not watch library without import paths', async () => {
        const library = factory.library();

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);

        await sut.watchAll();

        expect(mocks.storage.watch).not.toHaveBeenCalled();
      });

      it('should handle a new file event', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(AssetFactory.create());
        mocks.storage.watch.mockImplementation(makeMockWatcher({ items: [{ event: 'add', value: '/foo/photo.jpg' }] }));

        await sut.watchAll();

        expect(mocks.job.queue).toHaveBeenCalledWith({
          name: JobName.LibrarySyncFiles,
          data: {
            libraryId: library.id,
            paths: ['/foo/photo.jpg'],
          },
        });
      });

      it('should handle a file change event', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(AssetFactory.create());
        mocks.storage.watch.mockImplementation(
          makeMockWatcher({ items: [{ event: 'change', value: '/foo/photo.jpg' }] }),
        );

        await sut.watchAll();

        expect(mocks.job.queue).toHaveBeenCalledWith({
          name: JobName.LibrarySyncFiles,
          data: {
            libraryId: library.id,
            paths: ['/foo/photo.jpg'],
          },
        });
      });

      it('should handle a file unlink event', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });
        const asset = AssetFactory.create();

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(asset);
        mocks.storage.watch.mockImplementation(
          makeMockWatcher({ items: [{ event: 'unlink', value: asset.originalPath }] }),
        );

        await sut.watchAll();

        expect(mocks.job.queue).toHaveBeenCalledWith({
          name: JobName.LibraryRemoveAsset,
          data: {
            libraryId: library.id,
            paths: [asset.originalPath],
          },
        });
      });

      it('should handle an error event', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });
        const asset = AssetFactory.create({ libraryId: library.id, isExternal: true });

        mocks.library.get.mockResolvedValue(library);
        mocks.asset.getByLibraryIdAndOriginalPath.mockResolvedValue(asset);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.storage.watch.mockImplementation(
          makeMockWatcher({
            items: [{ event: 'error', value: 'Error!' }],
          }),
        );

        await expect(sut.watchAll()).resolves.toBeUndefined();
      });

      it('should not import a file with unknown extension', async () => {
        const library = factory.library({ importPaths: ['/foo', '/bar'] });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.storage.watch.mockImplementation(makeMockWatcher({ items: [{ event: 'add', value: '/foo/photo.xyz' }] }));

        await sut.watchAll();

        expect(mocks.job.queue).not.toHaveBeenCalled();
      });

      it('should ignore excluded paths', async () => {
        const library = factory.library({ importPaths: ['/xyz', '/asdf'], exclusionPatterns: ['**/dir1/**'] });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.storage.watch.mockImplementation(
          makeMockWatcher({ items: [{ event: 'add', value: '/dir1/photo.txt' }] }),
        );

        await sut.watchAll();

        expect(mocks.job.queue).not.toHaveBeenCalled();
      });

      it('should ignore excluded paths without case sensitivity', async () => {
        const library = factory.library({
          importPaths: ['/xyz', '/asdf'],
          exclusionPatterns: ['**/dir1/**'],
        });

        mocks.library.get.mockResolvedValue(library);
        mocks.library.getAll.mockResolvedValue([library]);
        mocks.storage.watch.mockImplementation(
          makeMockWatcher({ items: [{ event: 'add', value: '/DIR1/photo.txt' }] }),
        );

        await sut.watchAll();

        expect(mocks.job.queue).not.toHaveBeenCalled();
      });
    });
  });

  describe('teardown', () => {
    it('should tear down all watchers', async () => {
      const library1 = factory.library({ importPaths: ['/foo', '/bar'] });
      const library2 = factory.library({ importPaths: ['/xyz', '/asdf'] });

      mocks.library.getAll.mockResolvedValue([library1, library2]);
      mocks.library.get.mockImplementation((id) =>
        Promise.resolve([library1, library2].find((library) => library.id === id)),
      );

      const mockClose = vitest.fn();
      mocks.storage.watch.mockImplementation(makeMockWatcher({ close: mockClose }));
      mocks.cron.create.mockResolvedValue();

      await sut.onConfigInit({ newConfig: systemConfigStub.libraryWatchEnabled as SystemConfig });
      await sut.onShutdown();

      expect(mockClose).toHaveBeenCalledTimes(2);
    });
  });

  describe('handleDeleteLibrary', () => {
    it('should delete an empty library', async () => {
      const library = factory.library();

      mocks.library.get.mockResolvedValue(library);
      mocks.library.streamAssetIds.mockReturnValue(makeStream([]));

      await expect(sut.handleDeleteLibrary({ id: library.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.library.delete).toHaveBeenCalled();
    });

    it('should delete all assets in a library', async () => {
      const library = factory.library();

      mocks.library.get.mockResolvedValue(library);
      mocks.library.streamAssetIds.mockReturnValue(makeStream([AssetFactory.create()]));

      await expect(sut.handleDeleteLibrary({ id: library.id })).resolves.toBe(JobStatus.Success);
    });
  });

  describe('queueScan', () => {
    it('should queue a library scan', async () => {
      const library = factory.library();

      mocks.library.get.mockResolvedValue(library);

      await sut.queueScan(library.id);

      expect(mocks.job.queue).toHaveBeenCalledTimes(2);
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibrarySyncFilesQueueAll,
        data: { id: library.id },
      });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibrarySyncAssetsQueueAll,
        data: { id: library.id },
      });
    });
  });

  describe('handleQueueAllScan', () => {
    it('should queue the refresh job', async () => {
      const library = factory.library();

      mocks.library.getAll.mockResolvedValue([library]);

      await expect(sut.handleQueueScanAll()).resolves.toBe(JobStatus.Success);

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.LibraryDeleteCheck,
        data: {},
      });
      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.LibrarySyncFilesQueueAll, data: { id: library.id } },
      ]);
    });
  });

  describe('validate', () => {
    it('should not require import paths', async () => {
      await expect(sut.validate('library-id', {})).resolves.toEqual({ importPaths: [] });
    });

    it('should validate directory', async () => {
      mocks.storage.stat.mockResolvedValue({
        isDirectory: () => true,
      } as Stats);

      mocks.storage.checkFileExists.mockResolvedValue(true);

      await expect(sut.validate('library-id', { importPaths: ['/external/user1/'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: '/external/user1/',
            isValid: true,
            message: undefined,
          },
        ],
      });
    });

    it('should detect when path does not exist', async () => {
      mocks.storage.stat.mockImplementation(() => {
        const error = { code: 'ENOENT' } as any;
        throw error;
      });

      await expect(sut.validate('library-id', { importPaths: ['/external/user1/'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: '/external/user1/',
            isValid: false,
            message: 'Path does not exist (ENOENT)',
          },
        ],
      });
    });

    it('should detect when path is not a directory', async () => {
      mocks.storage.stat.mockResolvedValue({
        isDirectory: () => false,
      } as Stats);

      await expect(sut.validate('library-id', { importPaths: ['/external/user1/file'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: '/external/user1/file',
            isValid: false,
            message: 'Not a directory',
          },
        ],
      });
    });

    it('should return an unknown exception from stat', async () => {
      mocks.storage.stat.mockImplementation(() => {
        throw new Error('Unknown error');
      });

      await expect(sut.validate('library-id', { importPaths: ['/external/user1/'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: '/external/user1/',
            isValid: false,
            message: 'Error: Unknown error',
          },
        ],
      });
    });

    it('should detect when access rights are missing', async () => {
      mocks.storage.stat.mockResolvedValue({
        isDirectory: () => true,
      } as Stats);

      mocks.storage.checkFileExists.mockResolvedValue(false);

      await expect(sut.validate('library-id', { importPaths: ['/external/user1/'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: '/external/user1/',
            isValid: false,
            message: 'Lacking read permission for folder',
          },
        ],
      });
    });

    it('should detect when import path is not absolute', async () => {
      const cwd = process.cwd();

      await expect(sut.validate('library-id', { importPaths: ['relative/path'] })).resolves.toEqual({
        importPaths: [
          {
            importPath: 'relative/path',
            isValid: false,
            message: `Import path must be absolute, try ${cwd}/relative/path`,
          },
        ],
      });
    });

    it('should detect when import path is in immich media folder', async () => {
      const importPaths = ['/data/thumbs', `${process.cwd()}/xyz`, '/data/library'];
      const library = factory.library({ importPaths });

      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);

      mocks.storage.checkFileExists.mockImplementation((importPath) => Promise.resolve(importPath === importPaths[1]));

      await expect(sut.validate(library.id, { importPaths })).resolves.toEqual({
        importPaths: [
          {
            importPath: importPaths[0],
            isValid: false,
            message: 'Cannot use media upload folder for external libraries',
          },
          {
            importPath: importPaths[1],
            isValid: true,
          },
          {
            importPath: importPaths[2],
            isValid: false,
            message: 'Cannot use media upload folder for external libraries',
          },
        ],
      });
    });
  });
});
