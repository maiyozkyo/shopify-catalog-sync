import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { defaultConfig } from './config.ts';
import { loadFeed } from './feed.ts';
import { HistoryStore } from './history.ts';
import type { RunRecord } from './history.ts';
import { ThrottledClient } from './shopify/client.ts';
import { MockShopifyAdmin } from './shopify/mock.ts';
import type { MockState } from './shopify/mock.ts';
import type { ShopifyAdmin } from './shopify/types.ts';
import { failedHandles, runSync } from './sync.ts';

export const ROOT = resolve(import.meta.dirname, '..');

export interface Runtime {
  dir: string;
  history: HistoryStore;
  admin: ShopifyAdmin;
  mock?: MockShopifyAdmin;
  client: ThrottledClient;
}

export function resetStore(dir: string, which: 'seed' | 'empty' = 'seed') {
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(ROOT, 'data', which === 'empty' ? 'store-empty.json' : 'store-seed.json'), join(dir, 'mock-store.json'));
}

export function openRuntime(dir: string, opts: { admin?: ShopifyAdmin } = {}): Runtime {
  mkdirSync(dir, { recursive: true });
  const history = new HistoryStore(join(dir, 'runs.json'));
  if (opts.admin) return { dir, history, admin: opts.admin, client: new ThrottledClient(opts.admin, {}) };
  const file = join(dir, 'mock-store.json');
  if (!existsSync(file)) resetStore(dir, 'seed');
  const state = JSON.parse(readFileSync(file, 'utf8')) as MockState;
  const mock = new MockShopifyAdmin(state, { onChange: (s) => writeFileSync(file, JSON.stringify(s)) });
  return { dir, history, admin: mock, mock, client: new ThrottledClient(mock, {}) };
}

export const feedPath = (name: string) => (isAbsolute(name) ? name : join(ROOT, 'data', name));

export async function runFeed(rt: Runtime, o: { feed: string; dryRun: boolean; bulk?: boolean | 'auto' }): Promise<RunRecord> {
  rt.client.stats = { requests: 0, throttled: 0, waitedMs: 0 };
  return runSync({
    client: rt.client, feed: loadFeed(feedPath(o.feed)), feedName: o.feed, config: defaultConfig,
    dryRun: o.dryRun, bulk: o.bulk ?? 'auto', history: rt.history,
  });
}

/** Retry = a fresh run limited to the products that failed. It re-reads the store, so what already worked is not repeated. */
export async function retryRun(rt: Runtime, id: string): Promise<RunRecord> {
  const run = rt.history.get(id);
  if (!run) throw new Error(`Unknown run ${id}`);
  const only = failedHandles(run);
  if (!only.size) throw new Error(`Run ${id} has no failed operations`);
  rt.client.stats = { requests: 0, throttled: 0, waitedMs: 0 };
  return runSync({
    client: rt.client, feed: loadFeed(feedPath(run.feedName)), feedName: run.feedName, config: defaultConfig,
    dryRun: false, bulk: false, history: rt.history, retryOf: id, only,
  });
}
