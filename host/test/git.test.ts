import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { HostError, runGit } from '../src/git';
import { makeRepo, type TestRepo } from './fixture';

let repo: TestRepo;
beforeAll(async () => {
  repo = await makeRepo();
  repo.write('a.txt', 'hi\n');
  repo.commit('init');
});
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

describe('runGit', () => {
  it('returns stdout as a Buffer', async () => {
    const { stdout } = await runGit({ gitPath: 'git', cwd: repo.dir, args: ['rev-parse', 'HEAD'] });
    expect(Buffer.isBuffer(stdout)).toBe(true);
    expect(stdout.toString('utf8').trim()).toMatch(/^[0-9a-f]{40}$/);
  });

  it('rejects with GIT_FAILED and includes stderr on non-zero exit', async () => {
    const err = await runGit({ gitPath: 'git', cwd: repo.dir, args: ['no-such-cmd'] }).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('GIT_FAILED');
    expect(err.message).toContain('no-such-cmd');
    expect(err.message).toContain('is not a git command');
  });

  it('resolves on exit codes listed in okExitCodes, and still rejects on others', async () => {
    const args = ['config', '--get', 'no.such.key'];
    const { stdout } = await runGit({ gitPath: 'git', cwd: repo.dir, args, okExitCodes: [1] });
    expect(stdout.length).toBe(0);
    const err = await runGit({ gitPath: 'git', cwd: repo.dir, args: ['config', '--get', 'no.such.key'] }).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    const err2 = await runGit({
      gitPath: 'git', cwd: repo.dir, args: ['rev-parse', '--verify', '-q', 'no-such-ref'], okExitCodes: [2],
    }).catch((e) => e);
    expect(err2).toBeInstanceOf(HostError);
    expect(err2.code).toBe('GIT_FAILED');
  });

  it('rejects with GIT_FAILED when the executable does not exist', async () => {
    const err = await runGit({ gitPath: '/nonexistent/git', cwd: repo.dir, args: [] }).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('GIT_FAILED');
  });

  it('rejects with TIMEOUT when the process outlives timeoutMs', async () => {
    const err = await runGit({ gitPath: '/bin/sleep', cwd: repo.dir, args: ['5'], timeoutMs: 100 }).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('TIMEOUT');
  });

  it('rejects with GIT_FAILED (not TIMEOUT) when output exceeds maxBuffer', async () => {
    const err = await runGit({
      gitPath: 'git',
      cwd: repo.dir,
      args: ['cat-file', '-p', 'HEAD'],
      maxBuffer: 10,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('GIT_FAILED');
  });

  it('runs with the hardened environment', async () => {
    const { stdout } = await runGit({ gitPath: '/usr/bin/env', cwd: repo.dir, args: [] });
    const env = stdout.toString('utf8').split('\n');
    expect(env).toContain('GIT_TERMINAL_PROMPT=0');
    expect(env).toContain('GIT_OPTIONAL_LOCKS=0');
    expect(env).toContain('LC_ALL=C');
  });
});
