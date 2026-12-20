<script lang="ts">
  import AssetSelectionChangeDateModal from '#lib/modals/AssetSelectionChangeDateModal.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { isAssetOwner } from '#lib/utils/asset-utils.ts';
  import { fromISODateTime, fromISODateTimeUTC, toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { type AssetResponseDto } from '@immich/sdk';
  import { Icon, modalManager } from '@immich/ui';
  import { mdiCalendar, mdiCloudUploadOutline, mdiPencil } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  type Props = {
    asset: AssetResponseDto;
  };

  const { asset }: Props = $props();

  const timeZone = $derived(asset.exifInfo?.timeZone ?? undefined);
  const dateTime = $derived(
    timeZone && asset.exifInfo?.dateTimeOriginal
      ? fromISODateTime(asset.exifInfo.dateTimeOriginal, timeZone)
      : fromISODateTimeUTC(asset.localDateTime),
  );
  const isOwner = $derived(isAssetOwner(asset));
  const uploadedDate = $derived(asset.createdAt ? DateTime.fromISO(asset.createdAt) : undefined);
  const uploaderName = $derived(asset.owner?.name?.trim() || undefined);

  const handleChangeDate = async () => {
    if (!isOwner) {
      return;
    }

    await modalManager.show(AssetSelectionChangeDateModal, {
      assets: [toTimelineAsset(asset)],
      initialDate: dateTime,
      initialTimeZone: timeZone,
      originalAssets: [asset],
    });
  };
</script>

{#if dateTime}
  <button
    type="button"
    class="flex w-full place-items-start justify-between gap-4 py-4 text-start"
    onclick={handleChangeDate}
    title={isOwner ? $t('edit_date') : ''}
    class:hover:text-primary={isOwner}
    data-testid="detail-panel-edit-date-button"
  >
    <div class="flex gap-4">
      <Icon icon={mdiCalendar} size="24" />

      <div>
        <p>
          {dateTime.toLocaleString({ month: 'short', day: 'numeric', year: 'numeric' }, { locale: $locale })}
        </p>
        <div class="flex gap-2 text-sm">
          <p>
            {dateTime.toLocaleString(
              {
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit',
                second: '2-digit',
              },
              { locale: $locale },
            )}{#if timeZone}&nbsp;{timeZone}{/if}
          </p>
        </div>
      </div>
    </div>

    {#if isOwner}
      <div class="p-1">
        <Icon icon={mdiPencil} size="20" />
      </div>
    {/if}
  </button>
{:else if !dateTime && isOwner}
  <div class="flex place-items-start justify-between gap-4 py-4">
    <div class="flex gap-4">
      <Icon icon={mdiCalendar} size="24" />
    </div>
    <div class="p-1">
      <Icon icon={mdiPencil} size="20" />
    </div>
  </div>
{/if}

{#if uploadedDate}
  <div class="flex w-full place-items-start justify-between gap-4 py-4 text-start" title={$t('upload_status_uploaded')}>
    <div class="flex gap-4">
      <Icon icon={mdiCloudUploadOutline} size="24" />

      <div>
        <p>
          {uploadedDate.toLocaleString({ month: 'short', day: 'numeric', year: 'numeric' }, { locale: $locale })}
        </p>
        <div class="flex gap-2 text-sm">
          <p>
            {uploadedDate.toLocaleString(
              {
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit',
                second: '2-digit',
              },
              { locale: $locale },
            )}
          </p>
        </div>
        {#if uploaderName}
          <p class="text-xs opacity-50">Uploaded by {uploaderName}</p>
        {/if}
      </div>
    </div>
  </div>
{/if}
