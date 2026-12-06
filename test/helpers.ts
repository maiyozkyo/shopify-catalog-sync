import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultConfig } from '../src/config.ts';
import { loadFeed } from '../src/feed.ts';
import { ThrottledClient } from '../src/shopify/client.ts';
import { MockShopifyAdmin } from '../src/shopify/mock.ts';
import type { MockState } from '../src/shopify/mock.ts';
import type { GraphQLResponse, ShopifyAdmin, StagedTarget } from '../src/shopify/types.ts';
import type { FeedProduct, FeedVariant, StoreLocation, StoreProduct, StoreVariant } from '../src/types.ts';

const root = join(import.meta.dirname, '..');
export const config = defaultConfig;
export const feedFile = (n = 'supplier-feed.csv') => join(root, 'data', n);
export const loadFixtureFeed = (n?: string) => loadFeed(feedFile(n));
export const seedState = (which = 'store-seed.json'): MockState => JSON.parse(readFileSync(join(root, 'data', which), 'utf8'));

export const locations: StoreLocation[] = [
  { id: 'L1', name: 'Main Warehouse', key: 'main_warehouse' },
  { id: 'L2', name: 'Retail Store', key: 'retail_store' },
];

export const fv = (sku: string, o: Partial<FeedVariant> = {}): FeedVariant => ({
  sku, color: 'Black', size: 'M', wholesale: 10, stock: { main_warehouse: 5, retail_store: 2 }, imageUrl: 'https://images.example.com/x.jpg', ...o,
});
export const fp = (handle: string, variants: FeedVariant[], o: Partial<FeedProduct> = {}): FeedProduct => ({
  handle, title: handle.toUpperCase(), vendor: 'V', productType: 'T', tags: ['a'], description: 'd', discontinued: false, variants, ...o,
});
export const sv = (sku: string, o: Partial<StoreVariant> = {}): StoreVariant => ({
  id: `V-${sku}`, sku, price: '21.99', color: 'Black', size: 'M', inventoryItemId: `I-${sku}`, stock: { main_warehouse: 5, retail_store: 2 }, ...o,
});
export const sp = (handle: string, variants: StoreVariant[], o: Partial<StoreProduct> = {}): StoreProduct => ({
  id: `P-${handle}`, handle, title: handle.toUpperCase(), vendor: 'V', productType: 'T', tags: ['a'], status: 'ACTIVE', variants, ...o,
});

/** Counts GraphQL calls and mutations that reach the admin client. */
export class SpyAdmin implements ShopifyAdmin {
  calls: string[] = [];
  inner: ShopifyAdmin;
  constructor(inner: ShopifyAdmin) { this.inner = inner; }
  graphql(q: string, v?: Record<string, unknown>): Promise<GraphQLResponse> {
    this.calls.push(/^\s*(\w+)\s+(\w+)/.exec(q)?.slice(1, 3).join(' ') ?? '?');
    return this.inner.graphql(q, v);
  }
  uploadStaged(t: StagedTarget, j: string) { this.calls.push('upload'); return this.inner.uploadStaged(t, j); }
  downloadResult(u: string) { return this.inner.downloadResult(u); }
  get mutations() { return this.calls.filter((c) => c.startsWith('mutation')); }
}

export function setup(state: MockState = seedState()) {
  let clock = 1_000_000;
  const sleep = async (ms: number) => { clock += ms; };
  const mock = new MockShopifyAdmin(state, { now: () => clock });
  const spy = new SpyAdmin(mock);
  const client = new ThrottledClient(spy, { sleep });
  return { mock, spy, client, sleep, advance: (ms: number) => { clock += ms; } };
}
