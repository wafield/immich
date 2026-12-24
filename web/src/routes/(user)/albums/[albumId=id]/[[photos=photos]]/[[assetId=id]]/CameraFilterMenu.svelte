<script lang="ts">
  import { clickOutside } from '#lib/actions/click-outside.ts';
  import type { CameraFilter } from '#lib/utils/camera-utils.ts';
  import { Button, Icon } from '@immich/ui';
  import { mdiCamera, mdiCheck, mdiChevronDown } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { fly } from 'svelte/transition';

  interface Props {
    cameras: string[];
    hasUnknown: boolean;
    selected: CameraFilter | undefined;
    onSelect: (filter: CameraFilter | undefined) => void;
    disabled?: boolean;
  }

  let { cameras, hasUnknown, selected, onSelect, disabled = false }: Props = $props();

  let isOpen = $state(false);
  let buttonContainer: HTMLDivElement | undefined = $state();
  let menuPosition = $state({ top: 0, left: 0 });

  const hasOptions = $derived(hasUnknown || cameras.length > 0);

  const buttonLabel = $derived.by(() => {
    if (!selected) {
      return $t('all_cameras');
    }
    return selected.type === 'unknown' ? $t('unknown') : selected.name;
  });

  const isSelected = (filter: CameraFilter | undefined): boolean => {
    if (!filter) {
      return selected === undefined;
    }
    if (!selected || selected.type !== filter.type) {
      return false;
    }
    return filter.type === 'unknown' || (selected.type === 'camera' && selected.name === filter.name);
  };

  const updatePosition = () => {
    if (!buttonContainer) {
      return;
    }
    const rect = buttonContainer.getBoundingClientRect();
    menuPosition = {
      top: rect.bottom + 4,
      left: Math.max(8, Math.min(window.innerWidth - 280, rect.left)),
    };
  };

  const toggleOpen = () => {
    if (isOpen) {
      isOpen = false;
    } else {
      updatePosition();
      isOpen = true;
    }
  };

  const handleSelect = (filter: CameraFilter | undefined) => {
    isOpen = false;
    onSelect(filter);
  };
</script>

<svelte:window onresize={() => isOpen && updatePosition()} />

<div
  bind:this={buttonContainer}
  class="relative inline-block"
  {@attach clickOutside({ onOutclick: () => (isOpen = false), onEscape: () => (isOpen = false) })}
>
  <Button
    variant="ghost"
    color={selected ? 'primary' : 'secondary'}
    size="small"
    shape="round"
    leadingIcon={mdiCamera}
    trailingIcon={mdiChevronDown}
    disabled={disabled || !hasOptions}
    onclick={toggleOpen}
    aria-expanded={isOpen}
    aria-haspopup="menu"
    aria-label={$t('filter_by_camera')}
  >
    <span class="max-w-44 truncate" title={buttonLabel}>{buttonLabel}</span>
  </Button>

  {#if isOpen && hasOptions}
    <div
      in:fly={{ y: -10, duration: 150 }}
      class="fixed z-70 max-h-60 w-max max-w-sm min-w-56 immich-scrollbar overflow-y-auto rounded-xl border border-gray-200 bg-white py-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-800"
      style:top="{menuPosition.top}px"
      style:left="{menuPosition.left}px"
      role="menu"
    >
      <button
        type="button"
        role="menuitemradio"
        aria-checked={isSelected(undefined)}
        class={[
          'flex w-full items-center gap-2 px-3 py-2 text-start text-xs font-medium transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700/80 dark:hover:text-primary-300',
          isSelected(undefined)
            ? 'bg-gray-100 text-primary dark:bg-gray-700/80 dark:text-primary-300'
            : 'text-gray-700 dark:text-gray-200',
        ]}
        onclick={() => handleSelect(undefined)}
      >
        <Icon icon={mdiCamera} size="16" class="shrink-0 text-gray-400 dark:text-gray-500" />
        <span class="flex-1 truncate">{$t('all_cameras')}</span>
        {#if isSelected(undefined)}
          <Icon icon={mdiCheck} size="16" class="shrink-0 text-primary dark:text-primary-300" />
        {/if}
      </button>

      {#each cameras as camera (camera)}
        {const filter: CameraFilter = { type: 'camera', name: camera }}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isSelected(filter)}
          class={[
            'flex w-full items-center gap-2 px-3 py-2 text-start text-xs font-medium transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700/80 dark:hover:text-primary-300',
            isSelected(filter)
              ? 'bg-gray-100 text-primary dark:bg-gray-700/80 dark:text-primary-300'
              : 'text-gray-700 dark:text-gray-200',
          ]}
          onclick={() => handleSelect(filter)}
        >
          <Icon icon={mdiCamera} size="16" class="shrink-0 text-gray-400 dark:text-gray-500" />
          <span class="flex-1 truncate" title={camera}>{camera}</span>
          {#if isSelected(filter)}
            <Icon icon={mdiCheck} size="16" class="shrink-0 text-primary dark:text-primary-300" />
          {/if}
        </button>
      {/each}

      {#if hasUnknown}
        {const unknownFilter: CameraFilter = { type: 'unknown' }}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isSelected(unknownFilter)}
          class={[
            'flex w-full items-center gap-2 px-3 py-2 text-start text-xs font-medium transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700/80 dark:hover:text-primary-300',
            isSelected(unknownFilter)
              ? 'bg-gray-100 text-primary dark:bg-gray-700/80 dark:text-primary-300'
              : 'text-gray-700 dark:text-gray-200',
          ]}
          onclick={() => handleSelect(unknownFilter)}
        >
          <Icon icon={mdiCamera} size="16" class="shrink-0 text-gray-400 dark:text-gray-500" />
          <span class="flex-1 truncate">{$t('unknown')}</span>
          {#if isSelected(unknownFilter)}
            <Icon icon={mdiCheck} size="16" class="shrink-0 text-primary dark:text-primary-300" />
          {/if}
        </button>
      {/if}
    </div>
  {/if}
</div>
