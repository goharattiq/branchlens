import { useMemo, useState } from 'react';
import type { Repo } from '../../../shared/types';
import { setRepoRules } from '../lib/ruleStore';
import { countMatches, DEFAULT_GLOBAL_RULES } from '../lib/rules';
import { storage } from '../lib/storage';
import { Icon } from '../ui/Icon';
import { onTabListKeyDown } from '../ui/tabs';
import { errorMessage } from './errorMessage';
import { RuleList } from './RuleList';
import { useCurrentFiles } from './useCurrentFiles';
import { useStored } from './useStored';

const GLOBAL = 'global';

export function RulesSection({ repos }: { repos: Repo[] }) {
  const global = useStored('rulesGlobal');
  const perRepo = useStored('rulesRepo');
  const current = useCurrentFiles();
  const [scope, setScope] = useState<string>(GLOBAL);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // A repo that vanished from the scan must not leave the editor pointing at nothing.
  const repoId = repos.some((r) => r.id === scope) ? scope : null;
  const loaded = global.value !== undefined && perRepo.value !== undefined;
  const rules = repoId === null ? (global.value ?? DEFAULT_GLOBAL_RULES) : (perRepo.value?.[repoId] ?? []);

  const counted = repoId === null ? current?.files : current?.repoId === repoId ? current.files : undefined;
  const countFor = useMemo(
    () => (counted ? (pattern: string) => countMatches(pattern, counted) : null),
    [counted],
  );

  const save = async (next: string[]) => {
    if (repoId === null) {
      await storage.set('rulesGlobal', next);
      global.setValue(next);
    } else {
      await setRepoRules(repoId, next);
      const { [repoId]: _old, ...rest } = perRepo.value ?? {};
      perRepo.setValue(next.length > 0 ? { ...rest, [repoId]: next } : rest);
    }
  };

  const restore = async () => {
    setRestoreError(null);
    try {
      await storage.set('rulesGlobal', null);
      global.setValue(null);
    } catch (e) {
      setRestoreError(`Couldn't restore defaults: ${errorMessage(e)}`);
    }
  };

  return (
    <section className="options-section">
      <div className="options-section-header">
        <h2><Icon name="skip" />Skip rules</h2>
        <p className="muted">
          Files matching a rule are collapsed and left out of Viewed progress. Patterns work like .gitignore
          lines, e.g. <code>dist/</code>, <code>**/*.min.js</code> or <code>migrations/**</code>.
          Global rules apply to every repo.
        </p>
      </div>
      <div className="options-section-body">
      <div className="options-tabs" role="tablist" aria-label="Rule scope" onKeyDown={onTabListKeyDown}>
        <button
          type="button" role="tab" className="options-tab" aria-selected={repoId === null}
          tabIndex={repoId === null ? 0 : -1} onClick={() => setScope(GLOBAL)}
        >Global</button>
        {repos.map((repo) => (
          <button
            key={repo.id} type="button" role="tab" className="options-tab" title={repo.path}
            aria-selected={repoId === repo.id} tabIndex={repoId === repo.id ? 0 : -1}
            onClick={() => setScope(repo.id)}
          >{repo.displayName}</button>
        ))}
      </div>
      {loaded ? (
        <RuleList
          key={repoId ?? GLOBAL}
          rules={rules} countFor={countFor} onChange={save}
          emptyText={repoId === null ? 'No global rules.' : 'No rules for this repo yet.'}
        />
      ) : (
        <p className="muted">{global.error ?? perRepo.error ?? 'Loading…'}</p>
      )}
      {countFor && <p className="muted">Counts are for the comparison open in the review tab.</p>}
      {repoId === null && loaded && (
        <p>
          <button type="button" className="button" onClick={() => void restore()}>Restore defaults</button>
        </p>
      )}
      {restoreError && <p role="alert" className="notice notice-error">{restoreError}</p>}
      </div>
    </section>
  );
}
