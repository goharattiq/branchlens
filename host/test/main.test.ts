import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { saveConfig } from '../src/config';
import { encodeMessage, MessageReader } from '../src/framing';
import { makeRepo } from './fixture';
import type { RpcResponse } from '../../shared/types';

const repoRoot = resolve(__dirname, '..', '..');
const mainJs = join(repoRoot, 'host', 'dist', 'host', 'src', 'main.js');
let tmp: string;

beforeAll(() => {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'host'], { cwd: repoRoot, stdio: 'pipe' });
  tmp = mkdtempSync(join(tmpdir(), 'lbr-main-'));
}, 120_000);

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function run(input: Buffer, wantResponses: number): Promise<{ responses: RpcResponse[]; stderr: string; code: number | null }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [mainJs], {
      env: { ...process.env, BRANCHLENS_CONFIG: join(tmp, 'config.json') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const reader = new MessageReader();
    const responses: RpcResponse[] = [];
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.stdout.on('data', (d: Buffer) => {
      responses.push(...(reader.push(d) as RpcResponse[]));
      if (responses.length >= wantResponses) child.stdin.end();
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ responses, stderr, code }));
    child.stdin.write(input);
  });
}

describe('main (stdio entry point)', () => {
  it('answers framed requests by id and reports unknown methods', async () => {
    const input = Buffer.concat([
      encodeMessage({ id: 1, method: 'hostInfo', params: {} }),
      encodeMessage({ id: 2, method: 'nope', params: {} }),
      encodeMessage({ id: 3, method: 'getRoots', params: {} }),
      encodeMessage({ id: 4, method: 'toString', params: {} }),
    ]);
    const { responses, code } = await run(input, 4);
    expect(code).toBe(0);
    const byId = new Map(responses.map((r) => [r.id, r]));
    const first = byId.get(1) as { result: { version: string } };
    expect(first.result.version).toBe('0.1.0');
    expect(byId.get(2)).toEqual({ id: 2, error: { code: 'UNKNOWN_METHOD', message: expect.any(String) } });
    expect(byId.get(3)).toEqual({ id: 3, result: [] });
    expect(byId.get(4)).toEqual({ id: 4, error: { code: 'UNKNOWN_METHOD', message: expect.any(String) } });
  });

  it('maps handler failures to error responses', async () => {
    const { responses } = await run(encodeMessage({ id: 9, method: 'listBranches', params: {} }), 1);
    expect(responses).toEqual([{ id: 9, error: { code: 'BAD_PARAMS', message: expect.any(String) } }]);
  });

  it('sends heavily escaped diff chunks as successful, in-limit frames', async () => {
    const repo = await makeRepo();
    try {
      repo.write('ctrl.txt', '"\t"\x01\n'.repeat(250_000));
      const sha = repo.commit('ctrl');
      const dir = realpathSync(repo.dir);
      saveConfig(join(tmp, 'config.json'), { roots: [dir], gitPath: 'git' });
      const params = { repo: join(dir, '.git'), from: '4b825dc642cb6eb9a060e54bf8d69288fbee4904', to: sha, path: 'ctrl.txt', allowLarge: true };
      const input = Buffer.concat([0, 1, 2].map((chunk) => encodeMessage({ id: chunk + 1, method: 'fileDiff', params: { ...params, chunk } })));
      const { responses, code } = await run(input, 3);
      expect(code).toBe(0);
      for (const r of responses) {
        expect('result' in r, JSON.stringify(r).slice(0, 200)).toBe(true);
        expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(1_000_000);
      }
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
      saveConfig(join(tmp, 'config.json'), { roots: [], gitPath: 'git' });
    }
  });

  it('exits non-zero on an undecodable frame, logging to stderr only', async () => {
    const garbage = Buffer.alloc(4 + 3);
    garbage.writeUInt32LE(3, 0);
    garbage.write('{{{', 4);
    const { responses, stderr, code } = await run(garbage, 1);
    expect(responses).toEqual([]);
    expect(stderr.length).toBeGreaterThan(0);
    expect(code).toBe(1);
  });
});
