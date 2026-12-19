<script lang="ts">
  import Portal from '#lib/elements/Portal.svelte';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import ShortcutsModal from '#lib/modals/ShortcutsModal.svelte';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { handlePromiseError } from '#lib/utils.ts';
  import { getNextAsset, getPreviousAsset } from '#lib/utils/asset-utils.ts';
  import {
    computeDifferingMetadataFields,
    countDifferingMetadataItems,
    type DifferingMetadataFields,
  } from '#lib/utils/duplicate-utils.ts';
  import { navigate } from '#lib/utils/navigation.ts';
  import { getAssetInfo, type AssetResponseDto } from '@immich/sdk';
  import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { Button, HStack, Icon, IconButton, modalManager, shortcuts } from '@immich/ui';
  import {
    mdiCheck,
    mdiChevronDown,
    mdiChevronUp,
    mdiImageMultipleOutline,
    mdiKeyboard,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { onDestroy, onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import { SvelteSet } from 'svelte/reactivity';
  import DuplicateAsset from './DuplicateAsset.svelte';

  interface Props {
    assets: AssetResponseDto[];
    suggestedKeepAssetIds: string[];
    showMore: boolean;
    onResolve: (duplicateAssetIds: string[], trashIds: string[]) => void;
    onStack: (assets: AssetResponseDto[]) => void;
  }

  interface Shortcuts {
    general: ExplainedShortcut[];
    actions: ExplainedShortcut[];
  }
  interface ExplainedShortcut {
    key: string[];
    action: string;
    info?: string;
  }

  const duplicateShortcuts: Shortcuts = {
    general: [],
    actions: [
      { key: ['a'], action: $t('select_all_duplicates') },
      { key: ['s'], action: $t('view') },
      { key: ['d'], action: $t('unselect_all_duplicates') },
      { key: ['⇧', 'c'], action: $t('resolve_duplicates') },
      { key: ['⇧', 's'], action: $t('stack_duplicates') },
    ],
  };

  let { assets, suggestedKeepAssetIds, onResolve, onStack, showMore = $bindable() }: Props = $props();
  // eslint-disable-next-line svelte/no-unnecessary-state-wrap
  let selectedAssetIds = $state(new SvelteSet<string>());
  let trashCount = $derived(assets.length - selectedAssetIds.size);

  const InitialVisibleCount = 5;

  const differingMetadataFields: DifferingMetadataFields = $derived(computeDifferingMetadataFields(assets));
  const differingCount = $derived(countDifferingMetadataItems(differingMetadataFields));
  const hasMore = $derived(differingCount > InitialVisibleCount);

  let usingMobileDevice = $derived(mediaQueryManager.pointerCoarse);
  let imageSize = $state<'S' | 'M' | 'L' | 'Full'>('M');

  onMount(() => {
    if (suggestedKeepAssetIds.length > 0) {
      for (const id of suggestedKeepAssetIds) {
        selectedAssetIds.add(id);
      }
      return;
    }

    if (assets.length > 0) {
      selectedAssetIds.add(assets[0].id);
    }
  });

  onDestroy(() => {
    assetViewerManager.showAssetViewer(false);
  });

  const onRandom = async () => {
    if (assets.length === 0) {
      return;
    }
    const index = Math.floor(Math.random() * assets.length);
    const asset = assets[index];
    await onViewAsset(asset);
    return { id: asset.id };
  };

  const onSelectAsset = (asset: AssetResponseDto) => {
    if (selectedAssetIds.has(asset.id)) {
      selectedAssetIds.delete(asset.id);
    } else {
      selectedAssetIds.add(asset.id);
    }
  };

  const onSelectNone = () => {
    selectedAssetIds.clear();
  };

  const onSelectAll = () => {
    selectedAssetIds = new SvelteSet(assets.map((asset) => asset.id));
  };

  const onViewAsset = async ({ id }: AssetResponseDto) => {
    const asset = await queryClient.query(getAssetInfoQuery({ ...authManager.params, id }));
    assetViewerManager.setAsset(asset);
    await navigate({ targetRoute: 'current', assetId: asset.id });
  };

  const handleResolve = () => {
    const trashIds = assets.map((asset) => asset.id).filter((id) => !selectedAssetIds.has(id));
    const duplicateAssetIds = assets.map((asset) => asset.id);
    onResolve(duplicateAssetIds, trashIds);
  };

  const handleStack = () => {
    const selectedAssets = assets.filter(({ id }) => selectedAssetIds.has(id));
    const unselectedAssets = assets.filter(({ id }) => !selectedAssetIds.has(id));
    onStack([...selectedAssets, ...unselectedAssets]);
  };

  const assetCursor = $derived({
    current: assetViewerManager.asset!,
    nextAsset: getNextAsset(assets, assetViewerManager.asset),
    previousAsset: getPreviousAsset(assets, assetViewerManager.asset),
  });
</script>

<svelte:window
  {@attach shortcuts([
    { shortcut: { key: 'a' }, onShortcut: onSelectAll },
    {
      shortcut: { key: 's' },
      onShortcut: () => onViewAsset(assets[0]),
    },
    { shortcut: { key: 'd' }, onShortcut: onSelectNone },
    { shortcut: { key: 'c', shift: true }, onShortcut: handleResolve },
    { shortcut: { key: 's', shift: true }, onShortcut: handleStack },
  ])}
/>

<div class="flex w-full flex-wrap place-content-end justify-between p-2">
  <!-- MARK ALL BUTTONS -->
  <HStack gap={0}>
    <Button
      class="rounded-s-full"
      size="small"
      color={imageSize === 'S' ? 'primary' : 'secondary'}
      onclick={() => (imageSize = 'S')}
    >
      S
    </Button>
    <Button
      class="rounded-none"
      size="small"
      color={imageSize === 'M' ? 'primary' : 'secondary'}
      onclick={() => (imageSize = 'M')}
    >
      M
    </Button>
    <Button
      class="rounded-none"
      size="small"
      color={imageSize === 'L' ? 'primary' : 'secondary'}
      onclick={() => (imageSize = 'L')}
    >
      L
    </Button>
    <Button
      class="rounded-e-full"
      size="small"
      color={imageSize === 'Full' ? 'primary' : 'secondary'}
      onclick={() => (imageSize = 'Full')}
    >
      Full
    </Button>

    {#if !usingMobileDevice}
      <IconButton
        shape="round"
        variant="ghost"
        color="secondary"
        icon={mdiKeyboard}
        title={$t('show_keyboard_shortcuts')}
        onclick={() => modalManager.show(ShortcutsModal, { shortcuts: duplicateShortcuts })}
        aria-label={$t('show_keyboard_shortcuts')}
      />
    {/if}
  </HStack>

  <!-- CONFIRM BUTTONS -->
  <div class="flex text-xs text-black">
    {#if trashCount === 0}
      <Button
        size="small"
        leadingIcon={mdiCheck}
        color="success"
        class="flex place-items-center gap-2 rounded-s-full"
        onclick={handleResolve}
      >
        {$t('keep_all')}
      </Button>
    {:else}
      <Button
        size="small"
        color="danger"
        leadingIcon={mdiTrashCanOutline}
        class="rounded-s-full"
        onclick={handleResolve}
      >
        {trashCount === assets.length ? $t('trash_all') : $t('trash_count', { values: { count: trashCount } })}
      </Button>
    {/if}
    <Button
      size="small"
      color="primary"
      leadingIcon={mdiImageMultipleOutline}
      class="rounded-e-full"
      onclick={handleStack}
      disabled={selectedAssetIds.size !== 1}
    >
      {$t('stack')}
    </Button>
  </div>
</div>

<div class="overflow-x-auto p-2">
  <div class="mx-auto flex w-fit min-w-full flex-nowrap place-items-start justify-center gap-1">
    {#each assets as asset (asset.id)}
      <DuplicateAsset
        {asset}
        {onSelectAsset}
        isSelected={selectedAssetIds.has(asset.id)}
        {onViewAsset}
        {differingMetadataFields}
        {showMore}
        initialVisibleCount={InitialVisibleCount}
        {imageSize}
      />
    {/each}
  </div>
</div>

{#if hasMore}
  <div class="flex justify-center pb-2">
    <Button size="small" variant="ghost" color="secondary" onclick={() => (showMore = !showMore)}>
      <Icon icon={showMore ? mdiChevronUp : mdiChevronDown} size="18" class="me-1" />
      {showMore ? $t('show_less') : $t('show_more_fields', { values: { count: differingCount - InitialVisibleCount } })}
    </Button>
  </div>
{/if}

{#if assetViewerManager.isViewing}
  {#await import('#lib/components/asset-viewer/AssetViewer.svelte') then { default: AssetViewer }}
    <Portal target="body">
      <AssetViewer
        cursor={assetCursor}
        showNavigation={assets.length > 1}
        {onRandom}
        onClose={() => {
          assetViewerManager.showAssetViewer(false);
          handlePromiseError(navigate({ targetRoute: 'current', assetId: null }));
        }}
      />
    </Portal>
  {/await}
{/if}
