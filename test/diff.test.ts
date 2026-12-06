import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffCatalog } from '../src/diff.ts';
import { parseCsvFeed, parseJsonFeed, validateFeed, FeedError } from '../src/feed.ts';
import { readFileSync } from 'node:fs';
import { config, feedFile, fp, fv, locations, sp, sv } from './helpers.ts';

const price = '21.99'; // wholesale 10 at markup 2.2, ending-99

test('new product in feed becomes a create', () => {
  const plan = diffCatalog([fp('new-tee', [fv('N-1')])], [], locations, config);
  assert.equal(plan.items[0]!.kind, 'create');
  assert.equal(plan.summary.create, 1);
});

test('identical product is unchanged', () => {
  const plan = diffCatalog([fp('tee', [fv('A')])], [sp('tee', [sv('A', { price: '22.99' })])], locations, config);
  assert.equal(plan.items[0]!.kind, 'unchanged');
});

test('price change is detected per SKU', () => {
  const plan = diffCatalog([fp('tee', [fv('A', { wholesale: 12 })])], [sp('tee', [sv('A', { price: '22.99' })])], locations, config);
  const vc = plan.items[0]!.variantChanges[0]!;
  assert.deepEqual(vc.price, { from: '22.99', to: '26.99' });
  assert.equal(plan.summary.priceChanges, 1);
});

test('variants are matched by SKU, not by order or option text', () => {
  const store = sp('tee', [sv('B', { price: '22.99', color: 'Red', size: 'L' }), sv('A', { price: '22.99' })]);
  const feed = fp('tee', [fv('A'), fv('B', { color: 'Crimson', size: 'Large' })]); // option text differs, order flipped
  const plan = diffCatalog([feed], [store], locations, config);
  assert.equal(plan.items[0]!.kind, 'unchanged');
});

test('SKU matching ignores case and whitespace', () => {
  const plan = diffCatalog([fp('tee', [fv(' a-1 ')])], [sp('tee', [sv('A-1', { price: '22.99' })])], locations, config);
  assert.equal(plan.items[0]!.kind, 'unchanged');
});

test('new SKU on an existing product is reported as a new variant', () => {
  const plan = diffCatalog([fp('tee', [fv('A'), fv('A2')])], [sp('tee', [sv('A', { price: '22.99' })])], locations, config);
  assert.equal(plan.items[0]!.kind, 'update');
  assert.deepEqual(plan.items[0]!.newVariants.map((v) => v.sku), ['A2']);
});

test('inventory is compared per location', () => {
  const feed = fp('tee', [fv('A', { stock: { main_warehouse: 5, retail_store: 9 } })]);
  const store = sp('tee', [sv('A', { price: '22.99' })]);
  const plan = diffCatalog([feed], [store], locations, config);
  const stock = plan.items[0]!.variantChanges[0]!.stock;
  assert.equal(stock.length, 1);
  assert.deepEqual([stock[0]!.location, stock[0]!.from, stock[0]!.to], ['Retail Store', 2, 9]);
});

test('stock for an unknown location is ignored with a warning', () => {
  const feed = fp('tee', [fv('A', { stock: { main_warehouse: 5, retail_store: 2, moon_base: 4 } })]);
  const plan = diffCatalog([feed], [sp('tee', [sv('A', { price: '22.99' })])], locations, config);
  assert.equal(plan.items[0]!.kind, 'unchanged');
  assert.match(plan.warnings.join(' '), /moon_base/);
});

test('products missing from the feed are archived', () => {
  const plan = diffCatalog([], [sp('old', [sv('O')])], locations, config);
  assert.equal(plan.items[0]!.kind, 'archive');
  assert.match(plan.items[0]!.reason!, /no longer/);
});

test('discontinued flag archives an active product; archived ones are left alone', () => {
  const feed = [fp('a', [fv('A')], { discontinued: true }), fp('b', [fv('B')], { discontinued: true })];
  const store = [sp('a', [sv('A')]), sp('b', [sv('B')], { status: 'ARCHIVED' })];
  const plan = diffCatalog(feed, store, locations, config);
  assert.deepEqual(plan.items.map((i) => `${i.handle}:${i.kind}`), ['a:archive']);
});

test('archiveMissing=false keeps products that left the feed', () => {
  const plan = diffCatalog([], [sp('old', [sv('O')])], locations, { ...config, archiveMissing: false });
  assert.equal(plan.items.length, 0);
});

test('title and tag changes become field changes', () => {
  const feed = fp('tee', [fv('A')], { title: 'New Title', tags: ['x', 'y'] });
  const plan = diffCatalog([feed], [sp('tee', [sv('A', { price: '22.99' })])], locations, config);
  assert.deepEqual(plan.items[0]!.fields.map((f) => f.field).sort(), ['tags', 'title']);
});

test('CSV and JSON fixtures describe the same feed', () => {
  const csv = parseCsvFeed(readFileSync(feedFile(), 'utf8'));
  const json = parseJsonFeed(readFileSync(feedFile('supplier-feed.json'), 'utf8'));
  assert.equal(csv.length, 40);
  assert.deepEqual(csv, json);
});

test('feed validation reports duplicate SKUs and bad values together', () => {
  const bad = [fp('a', [fv('X'), fv('X', { wholesale: -1 })])];
  assert.throws(() => validateFeed(bad), (e: unknown) => e instanceof FeedError && e.problems.length === 2);
});
void price;
