/** A shimmering placeholder bar. */
export function Bone({ width, height = 12 }: { width: number | string; height?: number }) {
  return <span className="bone" style={{ width, height }} aria-hidden="true" />;
}

const TREE_WIDTHS = [120, 150, 96, 172, 132, 110, 160, 88];
const LINE_WIDTHS = ['62%', '48%', '71%', '36%', '55%', '44%'];

function CardSkeleton() {
  return (
    <div className="skeleton-card" aria-hidden="true">
      <div className="skeleton-card-header">
        <Bone width={16} height={16} />
        <Bone width={260} />
        <span className="header-spacer" />
        <Bone width={72} />
      </div>
      <div className="skeleton-lines">
        {LINE_WIDTHS.map((w, i) => <Bone key={i} width={w} height={10} />)}
      </div>
    </div>
  );
}

/** A line of diff placeholders for a single card body. `label` is announced to screen readers. */
export function DiffSkeleton({ label }: { label: string }) {
  return (
    <div className="diff-note diff-skeleton" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="skeleton-lines" aria-hidden="true">
        {LINE_WIDTHS.slice(0, 4).map((w, i) => <Bone key={i} width={w} height={10} />)}
      </div>
    </div>
  );
}

/** The Files tab while it loads: a tree column and two file cards. */
export function FilesSkeleton({ label }: { label?: string }) {
  return (
    <div className="files-skeleton files-loading" aria-busy="true">
      {label && <p className="sr-only">{label}</p>}
      <aside className="files-sidebar" aria-hidden="true">
        <Bone width="100%" height={28} />
        <div className="skeleton-tree">
          {TREE_WIDTHS.map((w, i) => (
            <span key={i} className="skeleton-tree-row" style={{ paddingLeft: i % 3 === 0 ? 0 : 16 }}>
              <Bone width={16} height={16} />
              <Bone width={w} />
            </span>
          ))}
        </div>
      </aside>
      <div className="files-cards">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    </div>
  );
}

/** Rows shaped like the commit list. */
export function CommitsSkeleton() {
  return (
    <div className="skeleton-commits" aria-hidden="true">
      {[280, 360, 220, 320].map((w, i) => (
        <div key={i} className="skeleton-commit-row">
          <Bone width={w} height={14} />
          <div className="skeleton-commit-meta"><Bone width={90} height={10} /><Bone width={56} height={10} /></div>
        </div>
      ))}
    </div>
  );
}
