import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import CameraFilterMenu from './CameraFilterMenu.svelte';

describe('CameraFilterMenu', () => {
  const onSelect = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders filter button with all_cameras label by default', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: ['iPhone 15 Pro', 'ILCE-7M4'],
      hasUnknown: true,
      selected: undefined,
      onSelect,
    });

    const button = screen.getByRole('button', { name: 'filter_by_camera' });
    await expect.element(button).toBeInTheDocument();
    await expect.element(button).toHaveTextContent('all_cameras');
    await expect.element(button).not.toBeDisabled();
  });

  it('is disabled when there are no cameras and no unknown assets', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: [],
      hasUnknown: false,
      selected: undefined,
      onSelect,
    });

    const button = screen.getByRole('button', { name: 'filter_by_camera' });
    await expect.element(button).toBeDisabled();
  });

  it('lists all_cameras, camera options, and unknown when hasUnknown is true', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: ['iPhone 15 Pro', 'ILCE-7M4'],
      hasUnknown: true,
      selected: undefined,
      onSelect,
    });

    await userEvent.click(screen.getByRole('button', { name: 'filter_by_camera' }));

    await expect.element(screen.getByRole('menuitemradio', { name: 'all_cameras' })).toBeInTheDocument();
    await expect.element(screen.getByRole('menuitemradio', { name: 'iPhone 15 Pro' })).toBeInTheDocument();
    await expect.element(screen.getByRole('menuitemradio', { name: 'ILCE-7M4' })).toBeInTheDocument();
    await expect.element(screen.getByRole('menuitemradio', { name: 'unknown' })).toBeInTheDocument();
  });

  it('omits unknown option when hasUnknown is false', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: ['ILCE-7M4'],
      hasUnknown: false,
      selected: undefined,
      onSelect,
    });

    await userEvent.click(screen.getByRole('button', { name: 'filter_by_camera' }));

    await expect.element(screen.getByRole('menuitemradio', { name: 'ILCE-7M4' })).toBeInTheDocument();
    await expect.element(screen.getByRole('menuitemradio', { name: 'unknown' })).not.toBeInTheDocument();
  });

  it('shows selected camera or unknown label on trigger button', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: ['ILCE-7M4'],
      hasUnknown: true,
      selected: { type: 'camera', name: 'ILCE-7M4' },
      onSelect,
    });

    await expect.element(screen.getByRole('button', { name: 'filter_by_camera' })).toHaveTextContent('ILCE-7M4');

    await screen.rerender({
      cameras: ['ILCE-7M4'],
      hasUnknown: true,
      selected: { type: 'unknown' },
      onSelect,
    });

    await expect.element(screen.getByRole('button', { name: 'filter_by_camera' })).toHaveTextContent('unknown');
  });

  it('calls onSelect and closes menu when an option is clicked', async () => {
    const screen = await render(CameraFilterMenu, {
      cameras: ['ILCE-7M4'],
      hasUnknown: true,
      selected: undefined,
      onSelect,
    });

    const button = screen.getByRole('button', { name: 'filter_by_camera' });
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'ILCE-7M4' }));

    expect(onSelect).toHaveBeenCalledWith({ type: 'camera', name: 'ILCE-7M4' });
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();

    await userEvent.click(button);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'unknown' }));
    expect(onSelect).toHaveBeenCalledWith({ type: 'unknown' });

    await userEvent.click(button);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'all_cameras' }));
    expect(onSelect).toHaveBeenCalledWith(undefined);
  });
});
