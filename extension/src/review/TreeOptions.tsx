import { useRef, useState } from 'react';
import { TREE_GROUPS, TREE_SORTS, type TreeGroup, type TreeOption, type TreeSort } from '../lib/treeView';
import { Icon } from '../ui/Icon';
import { onMenuKeyDown, Popover, useFocusFirstItem } from '../ui/Popover';
import { tip } from '../ui/Tooltip';

export interface TreeOptionsProps {
  group: TreeGroup;
  sort: TreeSort;
  onGroup(g: TreeGroup): void;
  onSort(s: TreeSort): void;
}

/** One `Group by` / `Sort by` section: a radio group of options with the current one ticked. */
function Section<T extends string>({ label, options, value, onPick }: {
  label: string;
  options: ReadonlyArray<TreeOption<T>>;
  value: T;
  onPick(id: T): void;
}) {
  return (
    <div role="group" aria-label={label}>
      <p className="menu-label" aria-hidden="true">{label}</p>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id} type="button" role="menuitemradio" aria-checked={on}
            className={`menu-item${on ? ' is-checked' : ''}`} onClick={() => onPick(o.id)}
          >
            <Icon name={o.icon} />
            <span className="menu-item-text">{o.label}<span className="menu-item-hint">{o.hint}</span></span>
            {on && <Icon name="check" className="menu-item-check" />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The sidebar's view menu: how the changed files are grouped, and in what order. Both are
 * preferences, so a choice survives a reload and applies to every comparison.
 */
export function TreeOptions({ group, sort, onGroup, onSort }: TreeOptionsProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useFocusFirstItem(open);
  const close = () => setOpen(false);
  const groupLabel = TREE_GROUPS.find((g) => g.id === group)?.label ?? '';

  return (
    <>
      <button
        ref={button} type="button" aria-label="Group and sort files"
        aria-haspopup="menu" aria-expanded={open}
        {...tip(`Grouped by ${groupLabel.toLowerCase()}`, { dir: 'sw', className: `toolbar-icon${open ? ' is-active' : ''}` })}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="sliders" />
      </button>
      {open && (
        <Popover
          anchor={button} onClose={close} role="menu" label="Group and sort files"
          className="menu" onKeyDown={onMenuKeyDown}
        >
          <Section
            label="Group by" options={TREE_GROUPS} value={group}
            onPick={(g) => { onGroup(g); close(); }}
          />
          <div className="menu-divider" role="separator" />
          <Section
            label="Sort by" options={TREE_SORTS} value={sort}
            onPick={(s) => { onSort(s); close(); }}
          />
        </Popover>
      )}
    </>
  );
}
