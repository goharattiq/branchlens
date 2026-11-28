import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ErrorCode, RpcResponse } from '../../shared/types';
import { encodeMessage, MessageReader } from './framing';
import { HostError } from './git';
import { createHandlers } from './methods';

/** Chrome drops the connection when a host message exceeds 1 MB. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

const configFile = process.env.LBR_CONFIG || join(homedir(), '.local-branch-review', 'config.json');
const handlers = createHandlers({ configFile });
const reader = new MessageReader();
const inFlight = new Set<Promise<void>>();

function log(msg: string): void {
  process.stderr.write(`[local-branch-review] ${msg}\n`);
}

function send(res: RpcResponse): void {
  let frame = encodeMessage(res);
  if (frame.length - 4 > MAX_MESSAGE_BYTES) {
    frame = encodeMessage({
      id: res.id,
      error: { code: 'GIT_FAILED', message: `Response of ${frame.length - 4} bytes exceeds the 1 MB native messaging limit` },
    } satisfies RpcResponse);
  }
  process.stdout.write(frame);
}

function errorResponse(id: number, code: ErrorCode, message: string): RpcResponse {
  return { id, error: { code, message } };
}

async function dispatch(msg: unknown): Promise<void> {
  const req = msg as { id?: unknown; method?: unknown; params?: unknown } | null;
  if (typeof req !== 'object' || req === null || typeof req.id !== 'number') {
    log('ignoring request without a numeric id');
    return;
  }
  const { id, method, params } = req;
  if (typeof method !== 'string' || !Object.hasOwn(handlers, method)) {
    send(errorResponse(id, 'UNKNOWN_METHOD', `Unknown method: ${String(method)}`));
    return;
  }
  try {
    const result = await handlers[method as keyof typeof handlers](params);
    send({ id, result });
  } catch (e) {
    if (e instanceof HostError) send(errorResponse(id, e.code, e.message));
    else send(errorResponse(id, 'GIT_FAILED', e instanceof Error ? e.message : String(e)));
  }
}

process.stdin.on('data', (chunk: Buffer) => {
  let messages: unknown[];
  try {
    messages = reader.push(chunk);
  } catch (e) {
    log(`undecodable message, exiting: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  for (const msg of messages) {
    const p: Promise<void> = dispatch(msg)
      .catch((e) => log(`dispatch failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => inFlight.delete(p));
    inFlight.add(p);
  }
});

process.stdin.on('end', () => {
  void Promise.allSettled([...inFlight]).then(() => process.exit(0));
});

process.stdout.on('error', () => process.exit(0)); // the extension went away
