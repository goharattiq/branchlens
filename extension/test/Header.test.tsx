import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Header } from '../src/review/Header';

afterEach(cleanup);

describe('Header settings button', () => {
  it('opens the options page', async () => {
    const openOptionsPage = vi.fn();
    (globalThis as any).chrome = { runtime: { openOptionsPage } };
    render(
      <Header
        repos={[]} branches={null} currentRepo={null} recent={[]} summary={null} tab="files" progress={null}
        fetching={false} refreshing={false} fetchError={null} onRepo={() => {}} onBase={() => {}} onCompare={() => {}}
        onTab={() => {}} onFetch={() => {}} onRefresh={() => {}}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Settings' }));
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
  });
});
