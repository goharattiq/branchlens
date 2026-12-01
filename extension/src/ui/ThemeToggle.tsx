import type { KeyboardEvent } from 'react';
import { useTheme, type Theme } from '../lib/theme';
import { Icon, type IconName } from './Icon';
import { tip } from './Tooltip';

const OPTIONS: ReadonlyArray<{ value: Theme; label: string; icon: IconName }> = [
  { value: 'system', label: 'System', icon: 'desktop' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
];

/**
 * System / Light / Dark switch. `compact` shows icons only (the header); otherwise each option
 * shows its name too (the Options page).
 */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useTheme();
  // Radio group keys: arrows move the selection (and focus) to the neighbour, wrapping.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const at = OPTIONS.findIndex((o) => o.value === theme);
    const next = (at + step + OPTIONS.length) % OPTIONS.length;
    setTheme(OPTIONS[next].value);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div
      className={`segmented${compact ? ' segmented-compact' : ''}`} role="radiogroup" aria-label="Theme"
      onKeyDown={onKeyDown}
    >
      {OPTIONS.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={theme === o.value}
          tabIndex={theme === o.value ? 0 : -1}
          {...tip(`${o.label} theme`, { dir: 'sw', className: 'segmented-item' })}
          aria-label={compact ? `${o.label} theme` : undefined}
          onClick={() => setTheme(o.value)}
        >
          <Icon name={o.icon} />
          {!compact && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}
