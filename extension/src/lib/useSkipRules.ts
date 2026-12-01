import { useEffect, useMemo, useState } from 'react';
import { effectiveRules, type EffectiveRule } from './rules';
import { storage } from './storage';

/**
 * The skip rules in force for a repo (its own first, then the global ones), kept current as they are
 * edited in Settings or another tab. `ready` is false until storage has answered: before that the
 * global list would read as the defaults, which is wrong for anyone who has changed them.
 */
export function useSkipRules(repoId: string): { rules: EffectiveRule[]; ready: boolean } {
  const [globalRules, setGlobalRules] = useState<string[] | null>(null);
  const [repoRules, setRepoRules] = useState<Record<string, string[]>>({});
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void Promise.all([storage.get('rulesGlobal'), storage.get('rulesRepo')]).then(([g, r]) => {
      if (!alive) return;
      setGlobalRules(g);
      setRepoRules(r);
      setReady(true);
    });
    const offs = [storage.onChange('rulesGlobal', setGlobalRules), storage.onChange('rulesRepo', setRepoRules)];
    return () => { alive = false; offs.forEach((off) => off()); };
  }, []);

  const rules = useMemo(() => effectiveRules(globalRules, repoRules[repoId]), [globalRules, repoRules, repoId]);
  return { rules, ready };
}
