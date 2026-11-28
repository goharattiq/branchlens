import { execFile } from 'node:child_process';
import type { ErrorCode } from '../../shared/types';

export class HostError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
    this.name = 'HostError';
  }
}

/** Flags every diff/show call must carry so output is stable and never runs repo-configured tools. */
export const DIFF_FLAGS: string[] = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

export interface RunGitOptions {
  gitPath: string;
  cwd: string;
  args: string[];
  timeoutMs?: number;
  maxBuffer?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

/** Runs git via execFile (never a shell). Rejects with HostError('GIT_FAILED' | 'TIMEOUT'). */
export function runGit(opts: RunGitOptions): Promise<{ stdout: Buffer; stderr: string }> {
  const { gitPath, cwd, args, timeoutMs = DEFAULT_TIMEOUT_MS, maxBuffer = DEFAULT_MAX_BUFFER } = opts;
  const cmd = `git ${args.join(' ')}`;
  return new Promise((resolve, reject) => {
    execFile(
      gitPath,
      args,
      {
        cwd,
        encoding: 'buffer',
        timeout: timeoutMs,
        maxBuffer,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        const errText = stderr.toString('utf8').trim();
        if (!error) return resolve({ stdout, stderr: errText });
        const e = error as NodeJS.ErrnoException & { killed?: boolean };
        // maxBuffer overflow also sets `killed`, so rule it out before calling this a timeout.
        if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return reject(new HostError('GIT_FAILED', `${cmd}: output exceeded ${maxBuffer} bytes`));
        }
        if (e.killed) {
          return reject(new HostError('TIMEOUT', `${cmd}: timed out after ${timeoutMs} ms`));
        }
        reject(new HostError('GIT_FAILED', `${cmd}: ${errText || e.message}`));
      },
    );
  });
}
