import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ThrottledClient } from '../src/shopify/client.ts';
import { GraphQLRequestError } from '../src/shopify/types.ts';
import type { GraphQLResponse, ShopifyAdmin } from '../src/shopify/types.ts';
import { MockShopifyAdmin } from '../src/shopify/mock.ts';
import { PRODUCT_UPDATE } from '../src/shopify/queries.ts';
import { seedState } from './helpers.ts';

const throttled = (requested = 10, available = 0): GraphQLResponse => ({
  errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
  extensions: { cost: { requestedQueryCost: requested, actualQueryCost: null, throttleStatus: { maximumAvailable: 100, currentlyAvailable: available, restoreRate: 50 } } },
});
const ok = (available = 100): GraphQLResponse => ({
  data: { x: 1 }, extensions: { cost: { requestedQueryCost: 10, actualQueryCost: 10, throttleStatus: { maximumAvailable: 100, currentlyAvailable: available, restoreRate: 50 } } },
});
const scripted = (responses: GraphQLResponse[]): ShopifyAdmin => ({
  graphql: async () => responses.shift()!, uploadStaged: async () => {}, downloadResult: async () => '',
});

test('retries THROTTLED with exponential backoff and then succeeds', async () => {
  const waits: number[] = [];
  const c = new ThrottledClient(scripted([throttled(10, 10), throttled(10, 10), ok()]), { baseBackoffMs: 100, sleep: async (ms) => { waits.push(ms); } });
  const data = await c.request('query Q { x }');
  assert.deepEqual(data, { x: 1 });
  assert.deepEqual(waits, [100, 200]);
  assert.equal(c.stats.throttled, 2);
});

test('waits at least until the bucket has refilled for the request', async () => {
  const waits: number[] = [];
  // needs 10 points, has 0, refills 50/s -> 200 ms, more than the 50 ms base backoff
  const c = new ThrottledClient(scripted([throttled(10, 0), ok()]), { baseBackoffMs: 50, sleep: async (ms) => { waits.push(ms); } });
  await c.request('query Q { x }');
  assert.deepEqual(waits, [200]);
});

test('backoff is capped and gives up after maxRetries', async () => {
  const waits: number[] = [];
  const c = new ThrottledClient(scripted(Array.from({ length: 10 }, () => throttled(10, 10))), { maxRetries: 4, baseBackoffMs: 1000, maxBackoffMs: 3000, sleep: async (ms) => { waits.push(ms); } });
  await assert.rejects(c.request('query Q { x }'), (e: unknown) => e instanceof GraphQLRequestError && e.code === 'THROTTLED');
  assert.deepEqual(waits, [1000, 2000, 3000, 3000]);
});

test('other GraphQL errors are not retried', async () => {
  const c = new ThrottledClient(scripted([{ errors: [{ message: 'Field does not exist' }] }]), { sleep: async () => { throw new Error('should not sleep'); } });
  await assert.rejects(c.request('query Q { x }'), /Field does not exist/);
});

test('paces itself when the cost extension says the bucket is nearly empty', async () => {
  const waits: number[] = [];
  const c = new ThrottledClient(scripted([ok(5)]), { lowWater: 30, sleep: async (ms) => { waits.push(ms); } });
  await c.request('query Q { x }');
  assert.deepEqual(waits, [500]); // (30 - 5) / 50 per second
});

test('mock server throttles when the bucket is empty and refills over time', async () => {
  let clock = 0;
  const mock = new MockShopifyAdmin(seedState(), { bucketSize: 20, restoreRate: 10, now: () => clock });
  const vars = { product: { id: 'x', title: 't' } };
  assert.equal((await mock.graphql(PRODUCT_UPDATE, vars)).errors, undefined);
  assert.equal((await mock.graphql(PRODUCT_UPDATE, vars)).errors, undefined);
  const res = await mock.graphql(PRODUCT_UPDATE, vars);
  assert.equal(res.errors?.[0]?.extensions?.code, 'THROTTLED');
  assert.equal(res.extensions?.cost?.throttleStatus.currentlyAvailable, 0);
  clock += 1000; // +10 points
  assert.equal((await mock.graphql(PRODUCT_UPDATE, vars)).errors, undefined);
});
