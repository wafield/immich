import { Kysely } from 'kysely';
import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { DB } from 'src/schema/index.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = async (db?: Kysely<DB>) => {
  const ctx = new SyncTestContext(db || defaultDatabase);
  const { auth, user, session } = await ctx.newSyncAuthUser();
  return { auth, user, session, ctx };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SyncEntityType.AssetV2, () => {
  it('should detect and sync the first asset', async () => {
    const originalFileName = 'firstAsset';
    const checksum = '1115vHcVkZzNp3Q9G+FEA0nu6zUbGb4Tj4UOXkN0wRA=';
    const thumbhash = '2225vHcVkZzNp3Q9G+FEA0nu6zUbGb4Tj4UOXkN0wRA=';
    const date = new Date().toISOString();

    const { auth, ctx } = await setup();
    const { asset } = await ctx.newAsset({
      originalFileName,
      ownerId: auth.user.id,
      checksum: Buffer.from(checksum, 'base64'),
      thumbhash: Buffer.from(thumbhash, 'base64'),
      fileCreatedAt: date,
      fileModifiedAt: date,
      localDateTime: date,
      createdAt: date,
      deletedAt: null,
      duration: 600_000,
      libraryId: null,
      width: 1920,
      height: 1080,
    });

    const response = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: {
          id: asset.id,
          originalFileName,
          ownerId: asset.ownerId,
          thumbhash,
          checksum,
          deletedAt: asset.deletedAt,
          fileCreatedAt: asset.fileCreatedAt,
          fileModifiedAt: asset.fileModifiedAt,
          createdAt: asset.createdAt,
          isFavorite: asset.isFavorite,
          localDateTime: asset.localDateTime,
          type: asset.type,
          visibility: asset.visibility,
          duration: asset.duration,
          stackId: null,
          livePhotoVideoId: null,
          libraryId: asset.libraryId,
          width: asset.width,
          height: asset.height,
          isEdited: asset.isEdited,
        },
        type: 'AssetV2',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should detect and sync a deleted asset', async () => {
    const { auth, ctx } = await setup();
    const assetRepo = ctx.get(AssetRepository);
    const { asset } = await ctx.newAsset({ ownerId: auth.user.id });
    await assetRepo.remove(asset);

    const response = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: {
          assetId: asset.id,
        },
        type: 'AssetDeleteV1',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should not sync an asset or asset delete for an unrelated user', async () => {
    const { auth, ctx } = await setup();
    const assetRepo = ctx.get(AssetRepository);
    const { user: user2 } = await ctx.newUser();
    const { session } = await ctx.newSession({ userId: user2.id });
    const { asset } = await ctx.newAsset({ ownerId: user2.id });
    const auth2 = factory.auth({ session, user: user2 });

    expect(await ctx.syncStream(auth2, [SyncRequestType.AssetsV2])).toEqual([
      expect.objectContaining({ type: SyncEntityType.AssetV2 }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);

    await assetRepo.remove(asset);
    expect(await ctx.syncStream(auth2, [SyncRequestType.AssetsV2])).toEqual([
      expect.objectContaining({ type: SyncEntityType.AssetDeleteV1 }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should sync an active shared-library asset owned by another user with ownerId projected to the syncing user', async () => {
    const { auth, ctx } = await setup(await getKyselyDB());
    const { user: user2 } = await ctx.newUser();
    const sharedLibrary = await ctx.newLibrary({ ownerId: user2.id, shared: true });
    const { asset } = await ctx.newAsset({ ownerId: user2.id, libraryId: sharedLibrary.id, isExternal: true });

    const response = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: expect.objectContaining({
          id: asset.id,
          ownerId: auth.user.id,
          libraryId: sharedLibrary.id,
        }),
        type: SyncEntityType.AssetV2,
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    const dbAsset = await ctx.get(AssetRepository).getById(asset.id);
    expect(dbAsset?.ownerId).toBe(user2.id);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should not sync assets in non-shared or soft-deleted shared libraries to non-owners', async () => {
    const { auth, ctx } = await setup(await getKyselyDB());
    const { user: user2 } = await ctx.newUser();
    const privateLibrary = await ctx.newLibrary({ ownerId: user2.id, shared: false });
    const deletedSharedLibrary = await ctx.newLibrary({ ownerId: user2.id, shared: true });
    await ctx.get(LibraryRepository).softDelete(deletedSharedLibrary.id);

    await ctx.newAsset({ ownerId: user2.id, libraryId: privateLibrary.id, isExternal: true });
    await ctx.newAsset({ ownerId: user2.id, libraryId: deletedSharedLibrary.id, isExternal: true });

    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should sync shared-library asset deletions to non-owners even if the library was soft-deleted first', async () => {
    const { auth, ctx } = await setup(await getKyselyDB());
    const assetRepo = ctx.get(AssetRepository);
    const { user: user2 } = await ctx.newUser();
    const sharedLibrary = await ctx.newLibrary({ ownerId: user2.id, shared: true });
    const { asset: activeLibAsset } = await ctx.newAsset({
      ownerId: user2.id,
      libraryId: sharedLibrary.id,
      isExternal: true,
    });
    const { asset: softDeletedLibAsset } = await ctx.newAsset({
      ownerId: user2.id,
      libraryId: sharedLibrary.id,
      isExternal: true,
    });

    const initialResponse = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    await ctx.syncAckAll(auth, initialResponse);

    await assetRepo.remove(activeLibAsset);
    await ctx.get(LibraryRepository).softDelete(sharedLibrary.id);
    await assetRepo.remove(softDeletedLibAsset);

    const deleteResponse = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(deleteResponse).toEqual([
      {
        ack: expect.any(String),
        data: { assetId: activeLibAsset.id },
        type: SyncEntityType.AssetDeleteV1,
      },
      {
        ack: expect.any(String),
        data: { assetId: softDeletedLibAsset.id },
        type: SyncEntityType.AssetDeleteV1,
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });
});
