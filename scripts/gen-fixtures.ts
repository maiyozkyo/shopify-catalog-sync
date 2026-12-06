// Generates the fictional "Alder & Finch" supplier feed (CSV + JSON) and the starting store snapshot.
// Deterministic: running it twice produces identical files.
import { mkdirSync, writeFileSync } from 'node:fs';
import { defaultConfig } from '../src/config.ts';
import { toCsv } from '../src/csv.ts';
import { retailPrice } from '../src/pricing.ts';
import type { MockState, MockProduct } from '../src/shopify/mock.ts';

let seed = 20261206;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;

const VENDOR = 'Alder & Finch';
const types: [string, string, string, number[]][] = [
  ['T-Shirt', 'TEE', 'Crew', [8, 14]], ['Hoodie', 'HDY', 'Pullover', [24, 36]], ['Jeans', 'JNS', 'Denim', [22, 34]],
  ['Jacket', 'JKT', 'Field', [38, 58]], ['Dress', 'DRS', 'Summer', [20, 32]], ['Shorts', 'SHT', 'Chino', [14, 22]],
  ['Cap', 'CAP', 'Twill', [6, 10]], ['Knit', 'KNT', 'Merino', [26, 40]],
];
const adjectives = ['Classic', 'Harbor', 'Cedar', 'Willow', 'Birch', 'Marlow', 'Linden', 'Aspen', 'Juniper', 'Elm', 'Sable', 'Ridge'];
const colors = ['Black', 'White', 'Navy', 'Olive', 'Sand', 'Rust', 'Slate', 'Forest'];
const sizeSets = [['S', 'M', 'L', 'XL'], ['S', 'M', 'L'], ['XS', 'S', 'M', 'L', 'XL']];

interface Row { handle: string; title: string; vendor: string; product_type: string; tags: string; description: string; discontinued: string; option1_color: string; option2_size: string; sku: string; wholesale_price: string; stock_main_warehouse: number; stock_retail_store: number; image_url: string }
const products: { handle: string; title: string; type: string; tags: string[]; description: string; discontinued: boolean; variants: { sku: string; color: string; size: string; wholesale: number; main: number; retail: number; image: string }[] }[] = [];

const used = new Set<string>();
for (let i = 1; products.length < 40; i++) {
  const [typeName, code, style, [lo, hi]] = types[(i - 1) % types.length]!;
  const adj = pick(adjectives);
  const title = `${adj} ${style} ${typeName}`;
  const handle = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (used.has(handle)) continue;
  used.add(handle);
  const n = String(products.length + 1).padStart(2, '0');
  const cols = [...colors].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 2));
  const sizes = typeName === 'Cap' ? ['One Size'] : pick(sizeSets);
  const base = Math.round((lo! + rnd() * (hi! - lo!)) * 4) / 4;
  products.push({
    handle, title, type: typeName, tags: [typeName.toLowerCase(), 'apparel', i % 2 ? 'new-season' : 'core'],
    description: `${title} from the ${VENDOR} range. Medium weight, relaxed fit.`, discontinued: false,
    variants: cols.flatMap((c) => sizes.map((s) => ({
      sku: `AF-${code}-${n}-${c.slice(0, 3).toUpperCase()}-${s.replace(' ', '').toUpperCase()}`, color: c, size: s, wholesale: base,
      main: Math.floor(rnd() * 60), retail: Math.floor(rnd() * 12),
      image: `https://images.example.com/alder-finch/${handle}-${c.toLowerCase()}.jpg`,
    }))),
  });
}
// Two products flagged as discontinued in the feed.
products[5]!.discontinued = true;
products[11]!.discontinued = true;

const rows: Row[] = products.flatMap((p) => p.variants.map((v) => ({
  handle: p.handle, title: p.title, vendor: VENDOR, product_type: p.type, tags: p.tags.join('|'), description: p.description,
  discontinued: p.discontinued ? 'true' : 'false', option1_color: v.color, option2_size: v.size, sku: v.sku,
  wholesale_price: v.wholesale.toFixed(2), stock_main_warehouse: v.main, stock_retail_store: v.retail, image_url: v.image,
})));
const columns = ['handle', 'title', 'vendor', 'product_type', 'tags', 'description', 'discontinued', 'option1_color', 'option2_size', 'sku', 'wholesale_price', 'stock_main_warehouse', 'stock_retail_store', 'image_url'];

mkdirSync('data', { recursive: true });
writeFileSync('data/supplier-feed.csv', toCsv(rows as unknown as Record<string, string | number>[], columns));
writeFileSync('data/supplier-feed.json', JSON.stringify({
  supplier: `${VENDOR} Wholesale (fictional)`, generated: 'fixture',
  products: products.map((p) => ({
    handle: p.handle, title: p.title, vendor: VENDOR, productType: p.type, tags: p.tags, description: p.description, discontinued: p.discontinued,
    variants: p.variants.map((v) => ({ sku: v.sku, color: v.color, size: v.size, wholesale: v.wholesale, stock: { main_warehouse: v.main, retail_store: v.retail }, imageUrl: v.image })),
  })),
}, null, 1));

// Starting store: first 33 feed products (with deliberate drift) plus 3 legacy products the feed no longer lists.
let nid = 1000;
const gid = (t: string) => `gid://shopify/${t}/${nid++}`;
const store: MockProduct[] = [];
const price = (w: number) => retailPrice(w, defaultConfig.pricing);
products.slice(0, 33).forEach((p, idx) => {
  const priceDrift = [2, 9, 14, 20, 26, 30].includes(idx);   // wholesale rose since last sync
  const stockDrift = [1, 4, 8, 17, 23].includes(idx);
  const titleDrift = idx === 3 || idx === 15;
  const dropLastVariant = idx === 6 || idx === 19;            // supplier added a variant we do not have yet
  const vs = dropLastVariant ? p.variants.slice(0, -1) : p.variants;
  store.push({
    id: gid('Product'), handle: p.handle, title: titleDrift ? p.title.replace(/ (\w+)$/, ' - $1') : p.title, vendor: VENDOR,
    productType: p.type, tags: titleDrift && idx === 15 ? ['apparel'] : p.tags, descriptionHtml: `<p>${p.description}</p>`, status: 'ACTIVE',
    variants: vs.map((v) => ({
      id: gid('ProductVariant'), sku: v.sku, price: price(priceDrift ? v.wholesale * 0.9 : v.wholesale),
      options: { Color: v.color, Size: v.size }, inventoryItemId: gid('InventoryItem'),
      stock: { main_warehouse: stockDrift ? v.main + 7 : v.main, retail_store: v.retail }, imageUrl: v.image,
    })),
  });
});
['Heritage Wool Scarf', 'Legacy Rain Poncho', 'Old Season Fleece'].forEach((title, k) => {
  const handle = title.toLowerCase().replace(/ /g, '-');
  store.push({
    id: gid('Product'), handle, title, vendor: VENDOR, productType: 'Accessory', tags: ['legacy'], descriptionHtml: '', status: 'ACTIVE',
    variants: ['M', 'L'].map((s) => ({
      id: gid('ProductVariant'), sku: `AF-LEG-0${k + 1}-${s}`, price: '29.99', options: { Color: 'Grey', Size: s },
      inventoryItemId: gid('InventoryItem'), stock: { main_warehouse: 3, retail_store: 0 },
    })),
  });
});

// One new product fails once on create (image 404), so the demo shows an error and a retry.
const failing = products[36]!;
const base = (productsList: MockProduct[]): MockState => ({
  products: productsList,
  locations: [{ id: 'gid://shopify/Location/1', name: 'Main Warehouse' }, { id: 'gid://shopify/Location/2', name: 'Retail Store' }],
  nextId: 5000, writes: 0, idempotency: {},
  faults: [{ op: 'productSet', match: failing.handle, message: `Image could not be downloaded: https://images.example.com/alder-finch/${failing.handle}-black.jpg returned 404`, remaining: 1 }],
});
writeFileSync('data/store-seed.json', JSON.stringify(base(store), null, 1));
writeFileSync('data/store-empty.json', JSON.stringify(base([]), null, 1));
console.log(`feed: ${products.length} products, ${rows.length} variant rows; store seed: ${store.length} products; failing handle ${failing.handle}`);
