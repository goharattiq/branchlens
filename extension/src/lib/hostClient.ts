import type { ErrorCode, MethodName, RpcRequest, RpcResponse } from '../../../shared/types';

export const HOST_NAME = 'com.localbranchreview.host';

export type HostStatus = 'connected' | 'notInstalled' | 'disconnected';

export class RpcError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
    this.name = 'RpcError';
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: RpcError) => void;
}

export class HostClient {
  private port: chrome.runtime.Port | null = null;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(s: HostStatus) => void>();
  private nextId = 1;
  private status: HostStatus | null = null;

  constructor(
    private connect: () => chrome.runtime.Port = () => chrome.runtime.connectNative(HOST_NAME),
  ) {}

  call<T>(method: MethodName, params: object = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let port: chrome.runtime.Port;
      try {
        port = this.ensurePort();
      } catch (e) {
        reject(new RpcError('GIT_FAILED', `Native host unavailable: ${(e as Error).message}`));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      const req: RpcRequest = { id, method, params };
      try {
        port.postMessage(req);
      } catch (e) {
        this.pending.delete(id);
        reject(new RpcError('GIT_FAILED', `Native host unavailable: ${(e as Error).message}`));
      }
    });
  }

  getStatus(): HostStatus | null {
    return this.status;
  }

  /** Subscribes to status changes; a known current status is replayed to the new subscriber at once. */
  onStatus(cb: (s: HostStatus) => void): () => void {
    this.listeners.add(cb);
    if (this.status !== null) cb(this.status);
    return () => { this.listeners.delete(cb); };
  }

  private emit(s: HostStatus) {
    if (s === this.status) return;
    this.status = s;
    this.listeners.forEach((cb) => cb(s));
  }

  private ensurePort(): chrome.runtime.Port {
    if (this.port) return this.port;
    const port = this.connect();
    port.onMessage.addListener((msg: RpcResponse) => this.handleMessage(msg));
    port.onDisconnect.addListener(() => this.handleDisconnect(port));
    this.port = port;
    return port;
  }

  private handleMessage(msg: RpcResponse) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    // Any response (even an error one) proves the host process is alive.
    this.emit('connected');
    if ('error' in msg) {
      p.reject(new RpcError(msg.error.code, msg.error.message));
    } else {
      p.resolve(msg.result);
    }
  }

  private handleDisconnect(port: chrome.runtime.Port) {
    // Read lastError synchronously: it is only valid inside the disconnect callback.
    const reason = chrome.runtime.lastError?.message ?? 'disconnected';
    if (this.port === port) this.port = null;
    const err = () => new RpcError('GIT_FAILED', `Native host unavailable: ${reason}`);
    const pending = [...this.pending.values()];
    this.pending.clear();
    pending.forEach((p) => p.reject(err()));
    this.emit(reason.includes('not found') ? 'notInstalled' : 'disconnected');
  }
}

export const hostClient = new HostClient();
