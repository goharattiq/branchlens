import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HostClient, RpcError } from '../src/lib/hostClient';

class FakePort {
  posted: any[] = [];
  private msgListeners: Array<(m: any) => void> = [];
  private discListeners: Array<() => void> = [];
  onMessage = { addListener: (cb: (m: any) => void) => this.msgListeners.push(cb) };
  onDisconnect = { addListener: (cb: () => void) => this.discListeners.push(cb) };
  postMessage = (m: any) => { this.posted.push(m); };
  disconnect = vi.fn();
  emit(m: any) { this.msgListeners.forEach((cb) => cb(m)); }
  drop() { this.discListeners.forEach((cb) => cb()); }
}

function setLastError(message: string | undefined) {
  (globalThis as any).chrome = { runtime: { lastError: message === undefined ? undefined : { message } } };
}

function makeClient() {
  const ports: FakePort[] = [];
  const connect = vi.fn(() => {
    const p = new FakePort();
    ports.push(p);
    return p as unknown as chrome.runtime.Port;
  });
  return { client: new HostClient(connect), ports, connect };
}

beforeEach(() => setLastError(undefined));

describe('HostClient', () => {
  it('matches out-of-order responses to their own calls', async () => {
    const { client, ports } = makeClient();
    const a = client.call<string>('getRoots');
    const b = client.call<string>('hostInfo');
    const [reqA, reqB] = ports[0].posted;
    expect(reqA.method).toBe('getRoots');
    expect(reqB.method).toBe('hostInfo');
    expect(reqA.id).not.toBe(reqB.id);
    ports[0].emit({ id: reqB.id, result: 'B' });
    ports[0].emit({ id: reqA.id, result: 'A' });
    await expect(a).resolves.toBe('A');
    await expect(b).resolves.toBe('B');
  });

  it('sends params and defaults them to an empty object', async () => {
    const { client, ports } = makeClient();
    void client.call('addRoot', { path: '/x' });
    void client.call('getRoots');
    expect(ports[0].posted[0].params).toEqual({ path: '/x' });
    expect(ports[0].posted[1].params).toEqual({});
  });

  it('rejects with RpcError carrying the error code', async () => {
    const { client, ports } = makeClient();
    const p = client.call('listBranches', { repo: 'x' });
    ports[0].emit({ id: ports[0].posted[0].id, error: { code: 'REPO_NOT_FOUND', message: 'gone' } });
    await expect(p).rejects.toMatchObject({ name: 'RpcError', code: 'REPO_NOT_FOUND', message: 'gone' });
    await expect(p).rejects.toBeInstanceOf(RpcError);
  });

  it('reports connected after the first successful response', async () => {
    const { client, ports } = makeClient();
    const statuses: string[] = [];
    client.onStatus((s) => statuses.push(s));
    const p = client.call('hostInfo');
    expect(statuses).toEqual([]);
    ports[0].emit({ id: ports[0].posted[0].id, result: {} });
    await p;
    expect(statuses).toEqual(['connected']);
  });

  it('reports connected once, even across several responses and error responses', async () => {
    const { client, ports } = makeClient();
    const statuses: string[] = [];
    client.onStatus((s) => statuses.push(s));
    const a = client.call('hostInfo');
    const b = client.call('hostInfo');
    ports[0].emit({ id: ports[0].posted[0].id, error: { code: 'BAD_PARAMS', message: 'x' } });
    ports[0].emit({ id: ports[0].posted[1].id, result: 1 });
    await expect(a).rejects.toBeInstanceOf(RpcError);
    await b;
    expect(statuses).toEqual(['connected']);
  });

  it('reports notInstalled and rejects pending calls when the host is not found', async () => {
    const { client, ports } = makeClient();
    const statuses: string[] = [];
    client.onStatus((s) => statuses.push(s));
    const p = client.call('hostInfo');
    setLastError('Specified native messaging host not found.');
    ports[0].drop();
    await expect(p).rejects.toMatchObject({ code: 'GIT_FAILED' });
    await expect(p).rejects.toThrow('Native host unavailable: Specified native messaging host not found.');
    expect(statuses).toEqual(['notInstalled']);
  });

  it('reports disconnected for other disconnect reasons', async () => {
    const { client, ports } = makeClient();
    const statuses: string[] = [];
    client.onStatus((s) => statuses.push(s));
    const p = client.call('hostInfo');
    setLastError('Native host has exited.');
    ports[0].drop();
    await expect(p).rejects.toMatchObject({ code: 'GIT_FAILED' });
    expect(statuses).toEqual(['disconnected']);
  });

  it('handles a disconnect with no lastError', async () => {
    const { client, ports } = makeClient();
    const p = client.call('hostInfo');
    ports[0].drop();
    await expect(p).rejects.toThrow('Native host unavailable: disconnected');
  });

  it('reconnects on the next call after a disconnect', async () => {
    const { client, ports, connect } = makeClient();
    const first = client.call('hostInfo');
    setLastError('Native host has exited.');
    ports[0].drop();
    await expect(first).rejects.toBeInstanceOf(RpcError);
    expect(connect).toHaveBeenCalledTimes(1);
    const second = client.call('hostInfo');
    expect(connect).toHaveBeenCalledTimes(2);
    ports[1].emit({ id: ports[1].posted[0].id, result: 'ok' });
    await expect(second).resolves.toBe('ok');
  });

  it('rejects when connecting throws', async () => {
    const connect = vi.fn(() => { throw new Error('boom'); });
    const client = new HostClient(connect as any);
    await expect(client.call('hostInfo')).rejects.toMatchObject({ code: 'GIT_FAILED' });
  });

  it('stops notifying after unsubscribe', async () => {
    const { client, ports } = makeClient();
    const cb = vi.fn();
    const off = client.onStatus(cb);
    off();
    const p = client.call('hostInfo');
    ports[0].emit({ id: ports[0].posted[0].id, result: 1 });
    await p;
    expect(cb).not.toHaveBeenCalled();
  });
  it('exposes the current status via getStatus', async () => {
    const { client, ports } = makeClient();
    expect(client.getStatus()).toBeNull();
    const p = client.call('hostInfo');
    ports[0].emit({ id: ports[0].posted[0].id, result: 1 });
    await p;
    expect(client.getStatus()).toBe('connected');
    const q = client.call('hostInfo');
    setLastError('Specified native messaging host not found.');
    ports[0].drop();
    await expect(q).rejects.toBeInstanceOf(RpcError);
    expect(client.getStatus()).toBe('notInstalled');
  });

  it('replays the known status to a late subscriber, and nothing when none is known', async () => {
    const { client, ports } = makeClient();
    const early = vi.fn();
    client.onStatus(early);
    expect(early).not.toHaveBeenCalled();
    const p = client.call('hostInfo');
    ports[0].emit({ id: ports[0].posted[0].id, result: 1 });
    await p;
    const late = vi.fn();
    client.onStatus(late);
    expect(late).toHaveBeenCalledTimes(1);
    expect(late).toHaveBeenCalledWith('connected');
    expect(early).toHaveBeenCalledTimes(1);
  });
});
