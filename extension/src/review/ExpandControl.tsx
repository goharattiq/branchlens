import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { EXPAND_STEP, type ExpandDir } from './diffItems';

export interface ExpandControlProps {
  hidden: number | null;
  dirs: ExpandDir[];
  onExpand(dir: ExpandDir): void;
}

const LABEL: Record<Exclude<ExpandDir, 'all'>, string> = { up: 'Expand up', down: 'Expand down' };
const ICON = { up: 'arrowUp', down: 'arrowDown', all: 'unfold' } as const;
const HINT: Record<ExpandDir, string> = {
  up: `Show ${EXPAND_STEP} more lines above the next hunk`,
  down: `Show ${EXPAND_STEP} more lines below the previous hunk`,
  all: 'Show every hidden line here',
};

export function ExpandControl({ hidden, dirs, onExpand }: ExpandControlProps) {
  const allLabel = hidden === null ? 'Expand all hidden lines' : `Expand ${hidden} hidden ${hidden === 1 ? 'line' : 'lines'}`;
  return (
    <span className="diff-expand-controls">
      {dirs.map((d) => (
        <button
          key={d} type="button" onClick={() => onExpand(d)} aria-label={d === 'all' ? allLabel : LABEL[d]}
          {...tip(d === 'all' ? allLabel : HINT[d], { dir: 'ne', className: 'diff-expand-button' })}
        >
          <Icon name={ICON[d]} size={14} />
        </button>
      ))}
      {hidden !== null && dirs[0] !== 'all' && <span className="diff-expand-count">{hidden} hidden lines</span>}
    </span>
  );
}
