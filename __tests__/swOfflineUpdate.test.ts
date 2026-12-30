// @vitest-environment node
/**
 * Regression: MediWard opened as a blank white page when an app update was
 * waiting and the server could not be reached.
 *
 * Runs the real sw.ts and the real Workbox in a small stand-in for the
 * browser's worker environment. Version A is in charge, version B is waiting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://ward.test';

type Version = 'A' | 'B';
type Handler = (event: unknown) => void;
type Worker = Record<string, Handler[]>;

const html = (v: Version) => `<script src="/assets/app-${v}.js"></script>`;

const BaseRequest = globalThis.Request;
/** Browsers resolve "/index.html" against the worker's address; Node does not. */
class WorkerRequest extends BaseRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, ORIGIN) : input, init);
  }
}

class FakeCache {
  entries = new Map<string, Response>();
  private key = (r: RequestInfo | URL) => new WorkerRequest(r).url;
  async match(r: RequestInfo | URL) { return this.entries.get(this.key(r))?.clone(); }
  async put(r: RequestInfo | URL, res: Response) { this.entries.set(this.key(r), res); }
  async delete(r: RequestInfo | URL) { return this.entries.delete(this.key(r)); }
  async keys() { return [...this.entries.keys()].map(u => new WorkerRequest(u)); }
}

class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async match(r: RequestInfo | URL, o?: { cacheName?: string }) {
    for (const [name, cache] of this.stores) {
      if (o?.cacheName && o.cacheName !== name) continue;
      const hit = await cache.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
  async has(name: string) { return this.stores.has(name); }
  async keys() { return [...this.stores.keys()]; }
  async delete(name: string) { return this.stores.delete(name); }
}

class ExtendableEvent {
  pending: Promise<unknown>[] = [];
  constructor(public type: string) {}
  waitUntil(p: Promise<unknown>) { this.pending.push(p); }
}

class FetchEvent extends ExtendableEvent {
  response?: Promise<Response>;
  constructor(public request: Request) { super('fetch'); }
  respondWith(p: Promise<Response>) { this.response = Promise.resolve(p); }
}

let caches: FakeCaches;
let server: Version | null; // the version the server publishes; null = unreachable
let listeners: Worker;

/** Loads sw.ts as the browser would for one published version, and installs it. */
async function install(v: Version): Promise<Worker> {
  listeners = {};
  vi.stubGlobal('__WB_MANIFEST', [
    { url: 'index.html', revision: v },
    { url: `assets/app-${v}.js`, revision: null },
  ]);
  vi.resetModules();
  await import('../sw');
  const worker = listeners;
  await dispatch(worker, 'install');
  return worker;
}

async function dispatch(worker: Worker, type: string) {
  const event = new ExtendableEvent(type);
  worker[type]?.forEach(h => h(event));
  await Promise.all(event.pending);
}

async function load(worker: Worker, path: string, mode?: 'navigate'): Promise<string> {
  const request = new WorkerRequest(path);
  if (mode) Object.defineProperty(request, 'mode', { value: mode });
  const event = new FetchEvent(request);
  worker.fetch.forEach(h => { if (!event.response) h(event); });
  const response = await (event.response ?? fetch(request));
  const body = await response.text();
  await Promise.all(event.pending);
  return body;
}

/** Opens a page and the script it names, exactly what must work to avoid a blank screen. */
async function openApp(worker: Worker, path: string) {
  const page = await load(worker, path, 'navigate');
  const script = /src="([^"]+)"/.exec(page)![1];
  return { page, script: await load(worker, script) };
}

beforeEach(() => {
  caches = new FakeCaches();
  server = 'A';
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('location', new URL(`${ORIGIN}/sw.js`));
  vi.stubGlobal('registration', { scope: `${ORIGIN}/` });
  vi.stubGlobal('clients', { claim: async () => undefined });
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('navigator', { userAgent: 'test' }); // Node 20 (used in CI) has none
  vi.stubGlobal('Request', WorkerRequest);
  vi.stubGlobal('ExtendableEvent', ExtendableEvent);
  vi.stubGlobal('FetchEvent', FetchEvent);
  vi.stubGlobal('addEventListener', (type: string, h: Handler) => { (listeners[type] ??= []).push(h); });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if (!server) throw new TypeError('Failed to fetch');
    const { pathname } = new URL(new WorkerRequest(input).url);
    if (!pathname.startsWith('/assets/')) return new Response(html(server));
    return pathname === `/assets/app-${server}.js`
      ? new Response(`code ${server}`)
      : new Response('missing', { status: 404 });
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

// "/" is what the home-screen icon opens; the others have something after it.
describe.each(['/', '/?v=71', '/rounds'])('opening %s with an update waiting', path => {
  it('opens offline with the version in charge, not a blank page', async () => {
    const a = await install('A');
    await dispatch(a, 'activate');

    server = 'B';
    await install('B'); // waiting: the user has not tapped "Update now"
    await openApp(a, path);

    server = null;
    expect(await openApp(a, path)).toEqual({ page: html('A'), script: 'code A' });
  });

  it('opens offline with the new version once the update is accepted', async () => {
    const a = await install('A');
    await dispatch(a, 'activate');
    await openApp(a, path);

    server = 'B';
    const b = await install('B');
    await dispatch(b, 'activate');

    server = null;
    expect(await openApp(b, path)).toEqual({ page: html('B'), script: 'code B' });
  });
});

it('removes the start pages that earlier versions kept in shell-cache', async () => {
  await (await caches.open('shell-cache')).put(`${ORIGIN}/?v=71`, new Response(html('A')));
  server = 'B';
  const b = await install('B');
  await dispatch(b, 'activate');
  expect(await caches.has('shell-cache')).toBe(false);
});
