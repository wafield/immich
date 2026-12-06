import { Injectable } from '@nestjs/common';
import { sql, type Insertable, type Kysely, type Updateable } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import { LibraryStatsResponseDto } from 'src/dtos/library.dto.js';
import { AssetType, AssetVisibility } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import { LibraryTable } from 'src/schema/tables/library.table.js';

export enum AssetSyncResult {
  DO_NOTHING,
  UPDATE,
  OFFLINE,
  CHECK_OFFLINE,
  DELETE,
}

@Injectable()
export class LibraryRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  @GenerateSql({ params: [DummyValue.UUID] })
  get(id: string, withDeleted = false) {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .where('library.id', '=', id)
      .$if(!withDeleted, (qb) => qb.where('library.deletedAt', 'is', null))
      .executeTakeFirst();
  }

  @GenerateSql({ params: [DummyValue.BOOLEAN, DummyValue.UUID] })
  getAll(withDeleted = false, ownerId?: string) {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .orderBy('createdAt', 'asc')
      .$if(!withDeleted, (qb) => qb.where('library.deletedAt', 'is', null))
      .$if(!!ownerId, (qb) =>
        qb.where((eb) => eb.or([eb('library.ownerId', '=', ownerId!), eb('library.shared', '=', true)])),
      )
      .execute();
  }

  @GenerateSql()
  getAllDeleted() {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .where('library.deletedAt', 'is not', null)
      .orderBy('createdAt', 'asc')
      .execute();
  }

  create(library: Insertable<LibraryTable>) {
    return this.db.insertInto('library').values(library).returningAll().executeTakeFirstOrThrow();
  }

  async delete(id: string) {
    await this.db.deleteFrom('library').where('library.id', '=', id).execute();
  }

  async softDelete(id: string) {
    await this.db.updateTable('library').set({ deletedAt: new Date() }).where('library.id', '=', id).execute();
  }

  update(id: string, library: Updateable<LibraryTable>) {
    return this.db
      .updateTable('library')
      .set(library)
      .where('library.id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  async getStatistics(id: string): Promise<LibraryStatsResponseDto | undefined> {
    const stats = await this.db
      .selectFrom('library')
      .innerJoin('asset', 'asset.libraryId', 'library.id')
      .leftJoin('asset_exif', 'asset_exif.assetId', 'asset.id')
      .select((eb) =>
        eb.fn
          .countAll<number>()
          .filterWhere((eb) =>
            eb.and([eb('asset.type', '=', AssetType.Image), eb('asset.visibility', '!=', AssetVisibility.Hidden)]),
          )
          .as('photos'),
      )
      .select((eb) =>
        eb.fn
          .countAll<number>()
          .filterWhere((eb) =>
            eb.and([eb('asset.type', '=', AssetType.Video), eb('asset.visibility', '!=', AssetVisibility.Hidden)]),
          )
          .as('videos'),
      )
      .select((eb) => eb.fn.coalesce((eb) => eb.fn.sum('asset_exif.fileSizeInByte'), eb.val(0)).as('usage'))
      .where('asset.deletedAt', 'is', null)
      .groupBy('library.id')
      .where('library.id', '=', id)
      .executeTakeFirst();

    // possibly a new library with 0 assets
    if (!stats) {
      const zero = sql<number>`0::int`;
      return this.db
        .selectFrom('library')
        .select(zero.as('photos'))
        .select(zero.as('videos'))
        .select(zero.as('usage'))
        .select(zero.as('total'))
        .where('library.id', '=', id)
        .executeTakeFirst();
    }

    return {
      photos: stats.photos,
      videos: stats.videos,
      usage: stats.usage,
      total: stats.photos + stats.videos,
    };
  }

  streamAssetIds(libraryId: string) {
    return this.db.selectFrom('asset').select(['id']).where('libraryId', '=', libraryId).stream();
  }

  /**
   * Gets libraries that are enabled for automated daily moving. There should be at most one library per user.
   */
  getDailyMoveLibraries() {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .where('library.automatedDailyMove', '=', true)
      .where('library.deletedAt', 'is', null)
      .execute();
  }

  getDailyMoveLibraryForOwner(ownerId: string) {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .where('library.ownerId', '=', ownerId)
      .where('library.automatedDailyMove', '=', true)
      .where('library.deletedAt', 'is', null)
      .executeTakeFirst();
  }

  clearDailyMoveForOwner(ownerId: string, excludeLibraryId?: string) {
    return this.db
      .updateTable('library')
      .set({ automatedDailyMove: false })
      .where('library.ownerId', '=', ownerId)
      .where('library.automatedDailyMove', '=', true)
      .$if(!!excludeLibraryId, (qb) => qb.where('library.id', '!=', excludeLibraryId!))
      .execute();
  }

  getUploadDestinationLibraryForOwner(ownerId: string) {
    return this.db
      .selectFrom('library')
      .selectAll('library')
      .where('library.ownerId', '=', ownerId)
      .where('library.isUploadDestination', '=', true)
      .where('library.deletedAt', 'is', null)
      .executeTakeFirst();
  }

  clearUploadDestinationForOwner(ownerId: string, excludeLibraryId?: string) {
    return this.db
      .updateTable('library')
      .set({ isUploadDestination: false })
      .where('library.ownerId', '=', ownerId)
      .where('library.isUploadDestination', '=', true)
      .$if(!!excludeLibraryId, (qb) => qb.where('library.id', '!=', excludeLibraryId!))
      .execute();
  }
}
