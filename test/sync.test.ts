import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HistoryStore } from '../src/history.ts';
import { retryRun } from '../src/app.ts';
import { runSync } from '../src/sync.ts';
import { diffCatalog } from '../src/diff.ts';
import { fetchStore } from '../src/snapshot.ts';
import { slug } from '../src/feed.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, fp, fv, loadFixtureFeed, seedState, setup } from './helpers.ts';
import type { MockState } from '../src/shopify/mock.ts';

const noFaults = (s: MockState) => { s.faults = []; return s; };
const base = (t: ReturnType<typeof setup>, feed = loadFixtureFeed()) => ({ client: t.client, feed, feedName: 'supplier-feed.csv', config, sleep: t.sleep });

test('dry run makes no write calls and does not change the store', async () => {
  const t = setup();
  const before = JSON.stringify(t.mock.state.products);
  const run = await runSync({ ...base(t), dryRun: true });
  assert.equal(t.spy.mutations.length, 0);
  assert.equal(t.mock.state.writes, 0);
  assert.equal(JSON.stringify(t.mock.state.products), before);
  assert.equal(run.status, 'planned');
  assert.equal(run.operations.length, 0);
  assert.equal(run.plan.summary.create, 7);
  assert.equal(run.plan.summary.archive, 5);
});

test('apply brings the store in line with the feed; a second run changes nothing', async () => {
  const t = setup(noFaults(seedState()));
  const first = await runSync({ ...base(t), dryRun: false, bulk: false });
  assert.equal(first.status, 'success');
  assert.ok(first.operations.length > 20);
  const writesAfterFirst = t.mock.state.writes;
  t.spy.calls.length = 0;
  const second = await runSync({ ...base(t), dryRun: false, bulk: false });
  assert.equal(second.status, 'nothing-to-do');
  assert.equal(second.operations.length, 0);
  assert.equal(t.spy.mutations.length, 0);
  assert.equal(t.mock.state.writes, writesAfterFirst);
  assert.equal(second.plan.summary.unchanged, 38);  // 40 feed products - 2 discontinued, all in sync
});

test('after apply the diff against the store is empty (prices, stock per location, variants)', async () => {
  const t = setup(noFaults(seedState()));
  await runSync({ ...base(t), dryRun: false, bulk: false });
  const { locations, products } = await fetchStore(t.client);
  const plan = diffCatalog(loadFixtureFeed(), products, locations, config);
  assert.deepEqual(plan.items.filter((i) => i.kind !== 'unchanged'), []);
  const hoodie = products.find((p) => p.handle === 'sable-pullover-hoodie');
  assert.ok(hoodie, 'new product exists');
});

test('inventory is written per location with the previous quantity as compare value', async () => {
  const t = setup(noFaults(seedState()));
  const store = t.mock.state.products.find((p) => p.handle === 'linden-pullover-hoodie')!;
  const v = store.variants[0]!;
  v.stock = { main_warehouse: 1, retail_store: 2 };
  const feed = [fp('linden-pullover-hoodie', store.variants.map((x) => fv(x.sku, { wholesale: 10, stock: { main_warehouse: x.sku === v.sku ? 40 : x.stock.main_warehouse!, retail_store: x.stock.retail_store! } })))];
  const calls: any[] = [];
  const orig = t.mock.graphql.bind(t.mock);
  t.mock.graphql = async (q, vars) => { if (q.includes('inventorySetQuantities')) calls.push(vars); return orig(q, vars); };
  const run = await runSync({ ...base(t, feed), config: { ...config, archiveMissing: false }, dryRun: false, bulk: false });
  const inv = calls[0].input.quantities;
  assert.equal(inv.length, 1);
  assert.deepEqual([inv[0].quantity, inv[0].changeFromQuantity, inv[0].locationId], [40, 1, 'gid://shopify/Location/1']);
  assert.equal(calls[0].input.name, 'available');
  assert.ok(calls[0].idempotencyKey.startsWith(run.id));
  assert.equal(store.variants[0]!.stock[slug('Main Warehouse')], 40);
  assert.equal(store.variants[0]!.stock[slug('Retail Store')], 2);
});

test('stale compare quantity is rejected and nothing is overwritten', async () => {
  const t = setup(noFaults(seedState()));
  const p = t.mock.state.products[0]!;
  const v = p.variants[0]!;
  const res = await t.mock.graphql(
    'mutation InventorySet($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) { inventorySetQuantities }',
    { idempotencyKey: 'k1', input: { name: 'available', quantities: [{ inventoryItemId: v.inventoryItemId, locationId: 'gid://shopify/Location/1', quantity: 99, changeFromQuantity: 12345 }] } },
  );
  assert.equal(res.data.inventorySetQuantities.userErrors[0].code, 'CHANGE_FROM_QUANTITY_STALE');
  assert.notEqual(v.stock.main_warehouse, 99);
});

test('price updates only touch changed variants, and archive sets ARCHIVED', async () => {
  const t = setup(noFaults(seedState()));
  await runSync({ ...base(t), dryRun: false, bulk: false });
  const scarf = t.mock.state.products.find((p) => p.handle === 'heritage-wool-scarf')!;
  assert.equal(scarf.status, 'ARCHIVED');
  const jeans = t.mock.state.products.find((p) => p.handle === 'harbor-denim-jeans')!;
  assert.equal(jeans.variants[0]!.price, '68.99');
});

test('a userError on one product is recorded and the rest of the run continues', async () => {
  const t = setup(); // seed has one product that fails once
  const run = await runSync({ ...base(t), dryRun: false, bulk: false });
  assert.equal(run.status, 'partial');
  const bad = run.operations.filter((o) => o.status === 'error');
  assert.equal(bad.length, 1);
  assert.equal(bad[0]!.handle, 'sable-pullover-hoodie');
  assert.match(bad[0]!.errors[0]!, /404/);
  assert.ok(run.operations.filter((o) => o.status === 'ok').length > 20);
});

test('retry re-applies only the failed product and succeeds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sync-'));
  const t = setup();
  const history = new HistoryStore(join(dir, 'runs.json'));
  const first = await runSync({ ...base(t), dryRun: false, bulk: false, history });
  assert.equal(first.status, 'partial');
  const rt = { dir, history, admin: t.spy, mock: t.mock, client: t.client };
  // retryRun loads the feed by name from data/
  const second = await retryRun(rt, first.id);
  assert.equal(second.retryOf, first.id);
  assert.equal(second.status, 'success');
  assert.deepEqual(second.operations.map((o) => o.handle), ['sable-pullover-hoodie']);
  assert.equal(history.list().length, 2);
});

test('bulk mode: JSONL upload, bulk mutation, polling and per-line results', async () => {
  const t = setup(seedState('store-empty.json'));
  const run = await runSync({ ...base(t), dryRun: false, bulk: true });
  assert.equal(run.bulk, true);
  assert.ok(t.spy.calls.includes('upload'));
  assert.ok(t.spy.calls.includes('mutation BulkRun'));
  assert.ok(t.spy.calls.filter((c) => c === 'query BulkStatus').length >= 2, 'polled until completed');
  assert.ok(!t.spy.calls.includes('mutation ProductSet'), 'no direct ProductSet calls');
  assert.equal(run.operations.filter((o) => o.via === 'bulk').length, 38);   // 40 feed products minus 2 discontinued ones that are not in the store
  assert.equal(run.status, 'partial');
  assert.equal(run.operations.filter((o) => o.status === 'error').length, 1);
  assert.equal(t.mock.state.products.length, 37);
});

test('bulk mode is chosen automatically above the threshold', async () => {
  const t = setup(noFaults(seedState('store-empty.json')));
  const run = await runSync({ ...base(t), dryRun: false, bulk: 'auto' });
  assert.equal(run.bulk, true);
  const t2 = setup(noFaults(seedState()));
  const run2 = await runSync({ ...base(t2), dryRun: false, bulk: 'auto' });
  assert.equal(run2.bulk, false);
});

test('bulk mutation with a missing upload returns NO_SUCH_FILE', async () => {
  const t = setup();
  const res = await t.mock.graphql('mutation BulkRun($mutation: String!, $stagedUploadPath: String!) { x }', { mutation: 'mutation ProductSet { x }', stagedUploadPath: 'tmp/nope' });
  assert.equal(res.data.bulkOperationRunMutation.userErrors[0].code, 'NO_SUCH_FILE');
});

test('throttled responses during a run are retried and counted', async () => {
  const t = setup(noFaults(seedState()));
  const run = await runSync({ ...base(t), dryRun: false, bulk: false });
  assert.equal(run.status, 'success');
  assert.ok(run.stats.throttled > 0, 'the small mock bucket throttles a 27 write run');
  assert.ok(run.stats.waitedMs > 0);
});
