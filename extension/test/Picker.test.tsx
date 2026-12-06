import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Picker } from '../src/review/Picker';

afterEach(cleanup);

interface Item { key: string; label: string; hint?: string }
const items: Item[] = [
  { key: 'a', label: 'alpha', hint: '1h ago' },
  { key: 'b', label: 'beta' },
  { key: 'c', label: 'gamma' },
  { key: 'd', label: 'Alphabet' },
];

function setup(props: Partial<Parameters<typeof Picker<Item>>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <Picker<Item>
      label="Thing" placeholder="Pick one" items={items} value={null}
      getKey={(i) => i.key} getLabel={(i) => i.label} getHint={(i) => i.hint ?? ''}
      onChange={onChange} {...props}
    />,
  );
  return { onChange, user: userEvent.setup() };
}

const optionLabels = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('Picker', () => {
  it('shows the placeholder when nothing is selected', () => {
    setup();
    expect(screen.getByRole('button', { name: /Thing/ }).textContent).toContain('Pick one');
  });

  it('shows the selected item label on the button', () => {
    setup({ value: 'b' });
    expect(screen.getByRole('button', { name: /Thing/ }).textContent).toContain('beta');
  });

  it('shows the title as the tooltip while the label fits', () => {
    setup({ value: 'b', title: 'Choose a thing' });
    expect(screen.getByRole('button', { name: /Thing/ }).getAttribute('data-tooltip')).toBe('Choose a thing');
  });

  it('shows the whole label as the tooltip when the button cuts it short', () => {
    // jsdom has no layout: report the value span as wider than the room it has.
    const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400);
    const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    try {
      setup({ value: 'b', title: 'Choose a thing' });
      expect(screen.getByRole('button', { name: /Thing/ }).getAttribute('data-tooltip')).toBe('beta');
    } finally {
      sw.mockRestore();
      cw.mockRestore();
    }
  });

  it('lists items with hints and picks one on click', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /Thing/ }));
    expect(optionLabels()).toEqual(['alpha1h ago', 'beta', 'gamma', 'Alphabet']);
    await user.click(screen.getByRole('option', { name: /gamma/ }));
    expect(onChange).toHaveBeenCalledWith('c');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('filters case-insensitively', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Thing/ }));
    await user.keyboard('ALPH');
    expect(optionLabels()).toEqual(['alpha1h ago', 'Alphabet']);
    await user.keyboard('zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No matches')).toBeTruthy();
  });

  it('navigates with arrow keys and selects with Enter', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /Thing/ }));
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('closes on Escape without selecting', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /Thing/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('puts recent items first, in recency order', async () => {
    const { user } = setup({ recentKeys: ['c', 'zz', 'b'] });
    await user.click(screen.getByRole('button', { name: /Thing/ }));
    expect(optionLabels()).toEqual(['gamma', 'beta', 'alpha1h ago', 'Alphabet']);
  });

  it('scrolls the newly active option into view on ArrowDown', async () => {
    const scroll = vi.fn();
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, ...a: unknown[]) {
      scroll(this.textContent, ...a);
    } as typeof orig;
    try {
      const { user } = setup();
      await user.click(screen.getByRole('button', { name: /Thing/ }));
      scroll.mockClear();
      await user.keyboard('{ArrowDown}');
      expect(scroll).toHaveBeenCalledWith('beta', { block: 'nearest' });
      scroll.mockClear();
      await user.keyboard('{ArrowDown}');
      expect(scroll).toHaveBeenCalledWith('gamma', { block: 'nearest' });
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });
});

describe('Picker: full name on hover', () => {
  /** jsdom has no layout, so stand in for a label whose text overflows its box (or not). */
  function fakeWidths(overflowing: boolean) {
    const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(overflowing ? 300 : 100);
    const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    return () => { sw.mockRestore(); cw.mockRestore(); };
  }

  it('gives a truncated option its full name as a tooltip', async () => {
    const restore = fakeWidths(true);
    try {
      const { user } = setup();
      await user.click(screen.getByRole('button'));
      const label = screen.getAllByRole('option')[0].querySelector('.picker-option-label')!;
      await user.hover(label);
      expect(label.getAttribute('data-tooltip')).toBe('alpha');
      expect(label.className).toMatch(/tooltipped/);
    } finally { restore(); }
  });

  it('adds no tooltip when the name fits', async () => {
    const restore = fakeWidths(false);
    try {
      const { user } = setup();
      await user.click(screen.getByRole('button'));
      const label = screen.getAllByRole('option')[0].querySelector('.picker-option-label')!;
      await user.hover(label);
      expect(label.hasAttribute('data-tooltip')).toBe(false);
    } finally { restore(); }
  });
});
