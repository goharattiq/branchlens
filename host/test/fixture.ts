import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Upper bound for one fixture git call, so a hung git fails its test instead of blocking vitest. */
export const GIT_TIMEOUT_MS = 30_000;

/** Env for fixture git calls: ignores the user's global/system config and any inherited repo-pointing vars. */
export function fixtureEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  return env;
}

export interface TestRepo {
  dir: string;
  git: (...args: string[]) => string;
  write: (path: string, text: string | Buffer) => void;
  commit: (msg: string) => string;
}

/** Creates a throwaway git repo (branch `develop`) in a fresh temp dir. Callers remove `dir` when done. */
export async function makeRepo(): Promise<TestRepo> {
  const dir = mkdtempSync(join(tmpdir(), 'lbr-repo-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: fixtureEnv() });

  git('init', '-q', '-b', 'develop');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');

  const write = (path: string, text: string | Buffer): void => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };

  const commit = (msg: string): string => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', msg);
    return git('rev-parse', 'HEAD').trim();
  };

  return { dir, git, write, commit };
}
