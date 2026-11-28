import { Icon } from '../ui/Icon';
import type { ExpandDir } from './diffItems';

export interface ExpandControlProps {
  hidden: number | null;
  dirs: ExpandDir[];
  onExpand(dir: ExpandDir): void;
}

const LABEL: Record<Exclude<ExpandDir, 'all'>, string> = { up: 'Expand up', down: 'Expand down' };
const ICON = { up: 'arrowUp', down: 'arrowDown', all: 'unfold' } as const;

export function ExpandControl({ hidden, dirs, onExpand }: ExpandControlProps) {
  return (
    <span className="diff-expand-controls">
      {dirs.map((d) => (
        <button key={d} type="button" className="diff-expand-button" onClick={() => onExpand(d)}>
          <Icon name={ICON[d]} size={12} />
          {d === 'all' ? `Expand ${hidden} hidden ${hidden === 1 ? 'line' : 'lines'}` : LABEL[d]}
        </button>
      ))}
    </span>
  );
}
