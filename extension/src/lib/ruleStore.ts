import { storage } from './storage';

/** Shown wherever a pattern is rejected, so the rule is the same in every editor. */
export const INVALID_PATTERN_MESSAGE = "Patterns can't be empty, start with ! or start with #";

/** Replaces one repo's rules. Read-modify-write, so other repos' rules and other tabs' writes survive. */
export async function setRepoRules(repoId: string, rules: string[]): Promise<void> {
  const all = await storage.get('rulesRepo');
  const { [repoId]: _old, ...rest } = all;
  await storage.set('rulesRepo', rules.length > 0 ? { ...rest, [repoId]: rules } : rest);
}

/** Appends a (trimmed) pattern to a repo's rules unless it is already there. */
export async function addRepoRule(repoId: string, pattern: string): Promise<void> {
  const trimmed = pattern.trim();
  const current = (await storage.get('rulesRepo'))[repoId] ?? [];
  if (current.some((p) => p.trim() === trimmed)) return;
  await setRepoRules(repoId, [...current, trimmed]);
}
