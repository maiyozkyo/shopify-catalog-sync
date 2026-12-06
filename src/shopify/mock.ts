import { slug } from '../feed.ts';
import type { GraphQLResponse, ShopifyAdmin, StagedTarget } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface MockVariant {
  id: string; sku: string; price: string; options: Record<string, string>;
  inventoryItemId: string; stock: Record<string, number>; imageUrl?: string;
}
export interface MockProduct {
  id: string; handle: string; title: string; vendor: string; productType: string; tags: string[];
  descriptionHtml: string; status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'; variants: MockVariant[];
}
export interface MockFault { op: string; match: string; message: string; remaining: number }
export interface MockState {
  products: MockProduct[];
  locations: { id: string; name: string }[];
  nextId: number;
  faults: MockFault[];
  idempotency: Record<string, any>;
  writes: number;
}

export interface MockOptions {
  bucketSize?: number;
  restoreRate?: number;
  now?: () => number;
  /** called after every state change, used to persist the store */
  onChange?: (s: MockState) => void;
}

const REQUESTED_COST: Record<string, number> = {
  Locations: 2, Products: 100, ProductSet: 10, ProductUpdate: 10, VariantsBulkUpdate: 10,
  VariantsBulkCreate: 10, InventorySet: 10, StagedUploads: 10, BulkRun: 10, BulkStatus: 1,
};

type UserError = { field: string[] | null; message: string; code?: string };
const gid = (type: string, n: number) => `gid://shopify/${type}/${n}`;

/**
 * In-memory stand-in for the parts of the Shopify Admin GraphQL API this project uses. It mimics:
 * the leaky-bucket cost model (extensions.cost, THROTTLED errors), userErrors, inventory compare-and-set
 * with idempotency keys and bulk operations with staged JSONL uploads. It does not parse GraphQL: it
 * dispatches on the operation name and returns the same response shapes.
 */
export class MockShopifyAdmin implements ShopifyAdmin {
  state: MockState;
  private bucketSize: number;
  private restoreRate: number;
  private now: () => number;
  private available: number;
  private lastRefill: number;
  private staged = new Map<string, string>();
  private bulk = new Map<string, { status: string; polls: number; results: string; lines: number; mutation: string }>();
  throttleCount = 0;

  private opts: MockOptions;
  constructor(state?: MockState, opts: MockOptions = {}) {
    this.opts = opts;
    this.state = state ?? {
      products: [],
      locations: [{ id: gid('Location', 1), name: 'Main Warehouse' }, { id: gid('Location', 2), name: 'Retail Store' }],
      nextId: 1000, faults: [], idempotency: {}, writes: 0,
    };
    this.bucketSize = opts.bucketSize ?? 100;
    this.restoreRate = opts.restoreRate ?? 50;
    this.now = opts.now ?? Date.now;
    this.available = this.bucketSize;
    this.lastRefill = this.now();
  }

  private id(type: string) { return gid(type, this.state.nextId++); }
  private changed() { this.opts.onChange?.(this.state); }

  private refill() {
    const t = this.now();
    this.available = Math.min(this.bucketSize, this.available + ((t - this.lastRefill) / 1000) * this.restoreRate);
    this.lastRefill = t;
  }

  private status(): { maximumAvailable: number; currentlyAvailable: number; restoreRate: number } {
    return { maximumAvailable: this.bucketSize, currentlyAvailable: Math.floor(this.available), restoreRate: this.restoreRate };
  }

  async graphql(query: string, variables: Record<string, any> = {}): Promise<GraphQLResponse> {
    const op = /^\s*(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? '';
    if (!(op in REQUESTED_COST)) return { errors: [{ message: `Mock: unsupported operation "${op}"` }] };
    const requested = REQUESTED_COST[op]!;
    this.refill();
    if (this.available < requested) {
      this.throttleCount++;
      return {
        errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED', documentation: 'https://shopify.dev/api/usage/rate-limits' } }],
        extensions: { cost: { requestedQueryCost: requested, actualQueryCost: null, throttleStatus: this.status() } },
      };
    }
    const actual = op === 'Products' ? 52 : requested;
    this.available -= actual;
    const data = this.execute(op, variables, false);
    return { data, extensions: { cost: { requestedQueryCost: requested, actualQueryCost: actual, throttleStatus: this.status() } } };
  }

  async uploadStaged(target: StagedTarget, jsonl: string): Promise<void> {
    const key = target.parameters.find((p) => p.name === 'key')?.value;
    if (!key) throw new Error('Mock: staged target without key');
    this.staged.set(key, jsonl);
  }

  async downloadResult(url: string): Promise<string> {
    const num = url.split('/').pop()!.replace('.jsonl', '');
    const key = [...this.bulk.keys()].find((k) => k.endsWith('/' + num));
    return (key && this.bulk.get(key)?.results) || '';
  }

  /* ---------------- operations ---------------- */

  private fault(op: string, vars: unknown): string | undefined {
    const text = JSON.stringify(vars);
    const f = this.state.faults.find((x) => x.op === op && x.remaining > 0 && text.includes(x.match));
    if (!f) return undefined;
    f.remaining--;
    return f.message;
  }

  /** Runs one operation; `inBulk` skips nothing but is kept for clarity of the call sites. */
  execute(op: string, v: Record<string, any>, _inBulk: boolean): any {
    switch (op) {
      case 'Locations': return { locations: { nodes: this.state.locations } };
      case 'Products': return this.products(v);
      case 'ProductSet': return { productSet: this.productSet(v) };
      case 'ProductUpdate': return { productUpdate: this.productUpdate(v) };
      case 'VariantsBulkUpdate': return { productVariantsBulkUpdate: this.variantsBulkUpdate(v) };
      case 'VariantsBulkCreate': return { productVariantsBulkCreate: this.variantsBulkCreate(v) };
      case 'InventorySet': return { inventorySetQuantities: this.inventorySet(v) };
      case 'StagedUploads': return this.stagedUploads(v);
      case 'BulkRun': return this.bulkRun(v);
      case 'BulkStatus': return this.bulkStatus(v);
    }
  }

  private products(v: Record<string, any>) {
    const all = this.state.products;
    const start = v.after ? Number(v.after) : 0;
    const page = all.slice(start, start + 50);
    const end = start + page.length;
    return {
      products: {
        nodes: page.map((p) => ({
          id: p.id, handle: p.handle, title: p.title, vendor: p.vendor, productType: p.productType, tags: p.tags, status: p.status,
          variants: {
            nodes: p.variants.map((x) => ({
              id: x.id, sku: x.sku, price: x.price,
              selectedOptions: Object.entries(x.options).map(([name, value]) => ({ name, value })),
              inventoryItem: {
                id: x.inventoryItemId,
                inventoryLevels: {
                  nodes: this.state.locations
                    .filter((l) => slug(l.name) in x.stock)
                    .map((l) => ({ location: { id: l.id }, quantities: [{ name: 'available', quantity: x.stock[slug(l.name)] }] })),
                },
              },
            })),
          },
        })),
        pageInfo: { hasNextPage: end < all.length, endCursor: String(end) },
      },
    };
  }

  private validPrice(p: unknown) { return typeof p === 'string' && /^\d+(\.\d{1,2})?$/.test(p); }

  private productSet(v: Record<string, any>) {
    const input = v.input ?? {};
    const errors: UserError[] = [];
    if (!input.title) errors.push({ field: ['input', 'title'], message: "Title can't be blank", code: 'INVALID_PRODUCT' });
    if (!input.handle) errors.push({ field: ['input', 'handle'], message: "Handle can't be blank", code: 'INVALID_PRODUCT' });
    if (this.state.products.some((p) => p.handle === input.handle)) {
      errors.push({ field: ['input', 'handle'], message: `Handle '${input.handle}' has already been taken`, code: 'INVALID_PRODUCT' });
    }
    const skus = new Set<string>();
    (input.variants ?? []).forEach((x: any, i: number) => {
      if (!this.validPrice(x.price)) errors.push({ field: ['input', 'variants', String(i), 'price'], message: 'Price must be a number of at least 0', code: 'INVALID_VARIANT' });
      if (!x.sku) errors.push({ field: ['input', 'variants', String(i), 'sku'], message: 'SKU is required for sync', code: 'INVALID_VARIANT' });
      const dup = this.state.products.some((p) => p.variants.some((pv) => pv.sku === x.sku)) || skus.has(x.sku);
      if (dup) errors.push({ field: ['input', 'variants', String(i), 'sku'], message: `SKU '${x.sku}' already exists`, code: 'INVALID_VARIANT' });
      skus.add(x.sku);
      const src = x.file?.originalSource;
      if (src && !/^https?:\/\//.test(src)) errors.push({ field: ['input', 'variants', String(i), 'file', 'originalSource'], message: 'Image URL is invalid', code: 'INVALID_MEDIA' });
    });
    const f = this.fault('productSet', v);
    if (f) errors.push({ field: ['input'], message: f, code: 'INVALID_PRODUCT' });
    if (errors.length) return { product: null, userErrors: errors };

    const product: MockProduct = {
      id: this.id('Product'), handle: input.handle, title: input.title, vendor: input.vendor ?? '',
      productType: input.productType ?? '', tags: input.tags ?? [], descriptionHtml: input.descriptionHtml ?? '',
      status: input.status ?? 'ACTIVE', variants: [],
    };
    for (const x of input.variants ?? []) {
      const options: Record<string, string> = {};
      for (const ov of x.optionValues ?? []) options[ov.optionName] = ov.name;
      const stock: Record<string, number> = {};
      for (const q of x.inventoryQuantities ?? []) {
        const loc = this.state.locations.find((l) => l.id === q.locationId);
        if (loc) stock[slug(loc.name)] = q.quantity;
      }
      product.variants.push({
        id: this.id('ProductVariant'), sku: x.sku, price: x.price, options, inventoryItemId: this.id('InventoryItem'),
        stock, imageUrl: x.file?.originalSource,
      });
    }
    this.state.products.push(product);
    this.state.writes++;
    this.changed();
    return { product: { id: product.id, handle: product.handle }, userErrors: [] };
  }

  private productUpdate(v: Record<string, any>) {
    const input = v.product ?? {};
    const p = this.state.products.find((x) => x.id === input.id);
    if (!p) return { product: null, userErrors: [{ field: ['product', 'id'], message: 'Product does not exist' }] };
    const f = this.fault('productUpdate', v);
    if (f) return { product: null, userErrors: [{ field: ['product'], message: f }] };
    for (const k of ['title', 'vendor', 'productType', 'tags', 'status'] as const) if (input[k] !== undefined) (p as any)[k] = input[k];
    this.state.writes++;
    this.changed();
    return { product: { id: p.id, status: p.status }, userErrors: [] };
  }

  private variantsBulkUpdate(v: Record<string, any>) {
    const p = this.state.products.find((x) => x.id === v.productId);
    if (!p) return { productVariants: null, userErrors: [{ field: ['productId'], message: 'Product does not exist', code: 'PRODUCT_DOES_NOT_EXIST' }] };
    const errors: UserError[] = [];
    (v.variants ?? []).forEach((x: any, i: number) => {
      if (!p.variants.some((pv) => pv.id === x.id)) errors.push({ field: ['variants', String(i), 'id'], message: 'Variant does not exist', code: 'PRODUCT_VARIANT_DOES_NOT_EXIST' });
      if (x.price !== undefined && !this.validPrice(x.price)) errors.push({ field: ['variants', String(i), 'price'], message: 'Price must be a number of at least 0', code: 'INVALID' });
    });
    const f = this.fault('productVariantsBulkUpdate', v);
    if (f) errors.push({ field: ['variants'], message: f, code: 'INVALID' });
    if (errors.length) return { productVariants: null, userErrors: errors };
    for (const x of v.variants) {
      const pv = p.variants.find((y) => y.id === x.id)!;
      if (x.price !== undefined) pv.price = x.price;
    }
    this.state.writes++;
    this.changed();
    return { productVariants: v.variants.map((x: any) => ({ id: x.id, price: x.price })), userErrors: [] };
  }

  private variantsBulkCreate(v: Record<string, any>) {
    const p = this.state.products.find((x) => x.id === v.productId);
    if (!p) return { productVariants: null, userErrors: [{ field: ['productId'], message: 'Product does not exist', code: 'PRODUCT_DOES_NOT_EXIST' }] };
    const errors: UserError[] = [];
    (v.variants ?? []).forEach((x: any, i: number) => {
      const sku = x.inventoryItem?.sku;
      if (this.state.products.some((pp) => pp.variants.some((pv) => pv.sku === sku))) errors.push({ field: ['variants', String(i), 'inventoryItem', 'sku'], message: `SKU '${sku}' already exists`, code: 'INVALID' });
      if (!this.validPrice(x.price)) errors.push({ field: ['variants', String(i), 'price'], message: 'Price must be a number of at least 0', code: 'INVALID' });
    });
    const f = this.fault('productVariantsBulkCreate', v);
    if (f) errors.push({ field: ['variants'], message: f, code: 'INVALID' });
    if (errors.length) return { productVariants: null, userErrors: errors };
    const created = v.variants.map((x: any) => {
      const options: Record<string, string> = {};
      for (const ov of x.optionValues ?? []) options[ov.optionName] = ov.name;
      const stock: Record<string, number> = {};
      for (const q of x.inventoryQuantities ?? []) {
        const loc = this.state.locations.find((l) => l.id === q.locationId);
        if (loc) stock[slug(loc.name)] = q.availableQuantity;
      }
      const nv: MockVariant = { id: this.id('ProductVariant'), sku: x.inventoryItem.sku, price: x.price, options, inventoryItemId: this.id('InventoryItem'), stock };
      p.variants.push(nv);
      return { id: nv.id, sku: nv.sku };
    });
    this.state.writes++;
    this.changed();
    return { productVariants: created, userErrors: [] };
  }

  private inventorySet(v: Record<string, any>) {
    const key: string | undefined = v.idempotencyKey;
    if (!key) return { inventoryAdjustmentGroup: null, userErrors: [{ field: null, message: '@idempotent(key:) is required', code: 'IDEMPOTENCY_KEY_REQUIRED' }] };
    if (this.state.idempotency[key]) return this.state.idempotency[key];
    const errors: UserError[] = [];
    const quantities: any[] = v.input?.quantities ?? [];
    if (v.input?.name !== 'available') errors.push({ field: ['input', 'name'], message: 'Only "available" is modeled', code: 'INVALID_NAME' });
    const targets = quantities.map((q, i) => {
      const loc = this.state.locations.find((l) => l.id === q.locationId);
      let variant: MockVariant | undefined;
      for (const p of this.state.products) variant ??= p.variants.find((x) => x.inventoryItemId === q.inventoryItemId);
      if (!loc) errors.push({ field: ['input', 'quantities', String(i), 'locationId'], message: 'The specified location could not be found.', code: 'INVALID_LOCATION' });
      if (!variant) errors.push({ field: ['input', 'quantities', String(i), 'inventoryItemId'], message: 'The specified inventory item could not be found.', code: 'INVALID_INVENTORY_ITEM' });
      if (!Number.isInteger(q.quantity) || q.quantity < 0) errors.push({ field: ['input', 'quantities', String(i), 'quantity'], message: 'Quantity must be 0 or more', code: 'INVALID_QUANTITY_NEGATIVE' });
      if (loc && variant && q.changeFromQuantity !== null && q.changeFromQuantity !== undefined) {
        const cur = variant.stock[slug(loc.name)] ?? 0;
        if (cur !== q.changeFromQuantity) errors.push({ field: ['input', 'quantities', String(i)], message: `The quantity changed since it was read (now ${cur}).`, code: 'CHANGE_FROM_QUANTITY_STALE' });
      }
      return { loc, variant, q };
    });
    const f = this.fault('inventorySetQuantities', v);
    if (f) errors.push({ field: ['input'], message: f, code: 'INVALID' });
    if (errors.length) return { inventoryAdjustmentGroup: null, userErrors: errors };
    for (const t of targets) t.variant!.stock[slug(t.loc!.name)] = t.q.quantity;
    this.state.writes++;
    const res = { inventoryAdjustmentGroup: { id: this.id('InventoryAdjustmentGroup') }, userErrors: [] };
    this.state.idempotency[key] = res;
    this.changed();
    return res;
  }

  /* ---------------- bulk operations ---------------- */

  private stagedUploads(v: Record<string, any>) {
    const targets = (v.input ?? []).map((i: any) => {
      const key = `tmp/mock/bulk/${this.id('Upload')}/${i.filename}`;
      return { url: 'https://mock-uploads.local/staged', resourceUrl: null, parameters: [{ name: 'key', value: key }] };
    });
    return { stagedUploadsCreate: { stagedTargets: targets, userErrors: [] } };
  }

  private bulkRun(v: Record<string, any>) {
    const path: string = v.stagedUploadPath;
    const file = this.staged.get(path);
    if (file === undefined) return { bulkOperationRunMutation: { bulkOperation: null, userErrors: [{ field: ['stagedUploadPath'], message: 'The JSONL file could not be found. Try uploading the file again, and check that you\'ve entered the URL correctly for the stagedUploadPath mutation argument.', code: 'NO_SUCH_FILE' }] } };
    const opName = /^\s*mutation\s+(\w+)/.exec(v.mutation)?.[1] ?? '';
    if (!(opName in REQUESTED_COST)) return { bulkOperationRunMutation: { bulkOperation: null, userErrors: [{ field: ['mutation'], message: 'Unsupported mutation in mock', code: 'INVALID_MUTATION' }] } };
    const lines = file.split('\n').filter(Boolean);
    const out = lines.map((line, i) => JSON.stringify({ data: this.execute(opName, JSON.parse(line), true), __lineNumber: i }));
    const id = this.id('BulkOperation');
    this.bulk.set(id, { status: 'CREATED', polls: 0, results: out.join('\n'), lines: lines.length, mutation: opName });
    return { bulkOperationRunMutation: { bulkOperation: { id, status: 'CREATED' }, userErrors: [] } };
  }

  /** Each poll advances CREATED, RUNNING, COMPLETED like a real operation running in the background. */
  private bulkStatus(v: Record<string, any>) {
    const b = this.bulk.get(v.id);
    if (!b) return { node: null };
    b.polls++;
    b.status = b.polls === 1 ? 'RUNNING' : 'COMPLETED';
    return { node: { id: v.id, status: b.status, errorCode: null, objectCount: String(b.lines), url: b.status === 'COMPLETED' ? `https://mock-results.local/${String(v.id).split('/').pop()}.jsonl` : null } };
  }
}
