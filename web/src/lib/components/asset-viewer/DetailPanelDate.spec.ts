import { factory } from '#test/unit/factories.ts';
import { expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DetailPanelDate from './DetailPanelDate.svelte';

describe('DetailPanelDate', () => {
  it('displays the user-friendly timezone name when present', async () => {
    const asset = factory.asset({
      localDateTime: '2023-11-20T01:11:00.000Z',
      exifInfo: {
        dateTimeOriginal: '2023-11-19T18:11:00.000Z',
        timeZone: 'America/Los_Angeles',
      },
    });

    const screen = await render(DetailPanelDate, {
      asset,
    });

    await expect.element(screen.getByText(/America\/Los_Angeles/)).toBeInTheDocument();
  });

  it('does not display a timezone offset or name when timeZone is not present', async () => {
    const asset = factory.asset({
      localDateTime: '2023-11-20T01:11:00.000Z',
      exifInfo: undefined,
    });

    const screen = await render(DetailPanelDate, {
      asset,
    });

    await expect.element(screen.getByText(/UTC/)).not.toBeInTheDocument();
    await expect.element(screen.getByText(/GMT/)).not.toBeInTheDocument();
  });

  it('displays the uploader name beneath the upload date when present', async () => {
    const asset = factory.asset({
      createdAt: '2023-11-20T01:11:00.000Z',
      owner: factory.user({ name: 'Jane Doe' }),
    });

    const screen = await render(DetailPanelDate, {
      asset,
    });

    await expect.element(screen.getByText('Uploaded by Jane Doe')).toBeInTheDocument();
  });

  it('does not display uploader text when owner is missing', async () => {
    const asset = factory.asset({
      createdAt: '2023-11-20T01:11:00.000Z',
      owner: undefined,
    });

    const screen = await render(DetailPanelDate, {
      asset,
    });

    await expect.element(screen.getByText(/Uploaded by/)).not.toBeInTheDocument();
  });

  it('does not display uploader text when owner name is blank', async () => {
    const asset = factory.asset({
      createdAt: '2023-11-20T01:11:00.000Z',
      owner: factory.user({ name: '   ' }),
    });

    const screen = await render(DetailPanelDate, {
      asset,
    });

    await expect.element(screen.getByText(/Uploaded by/)).not.toBeInTheDocument();
  });
});
