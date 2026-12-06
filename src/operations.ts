import { retailPrice } from './pricing.ts';
import * as Q from './shopify/queries.ts';
import type { FeedProduct, FeedVariant, Plan, ProductChange, StoreLocation, SyncConfig } from './types.ts';

export type OpKind = 'create-product' | 'update-product' | 'set-price' | 'set-stock' | 'add-variants' | 'archive-product';
export type OpName = 'ProductSet' | 'ProductUpdate' | 'VariantsBulkUpdate' | 'VariantsBulkCreate' | 'InventorySet';

export interface Operation {
  id: string;
  kind: OpKind;
  handle: string;
  label: string;
  name: OpName;
  query: string;
  variables: Record<string, any>;
  status: 'pending' | 'ok' | 'error';
  errors: string[];
  attempts: number;
  via: 'direct' | 'bulk';
}

const OP_QUERY: Record<OpName, string> = {
  ProductSet: Q.PRODUCT_SET, ProductUpdate: Q.PRODUCT_UPDATE, VariantsBulkUpdate: Q.VARIANTS_BULK_UPDATE,
  VariantsBulkCreate: Q.VARIANTS_BULK_CREATE, InventorySet: Q.INVENTORY_SET,
};

/** Operations that can run as a bulk operation (one mutation, one variables line each). */
export const BULK_ELIGIBLE: OpName[] = ['ProductSet', 'ProductUpdate'];

const unique = <T>(a: T[]) => [...new Set(a)];

function productSetInput(fp: FeedProduct, locations: StoreLocation[], config: SyncConfig) {
  const locId = new Map(locations.map((l) => [l.key, l.id]));
  const colors = unique(fp.variants.map((v) => v.color));
  const sizes = unique(fp.variants.map((v) => v.size));
  const images = unique(fp.variants.map((v) => v.imageUrl).filter(Boolean));
  const file = (url: string) => ({ originalSource: url, contentType: 'IMAGE', alt: fp.title });
  return {
    title: fp.title, handle: fp.handle, vendor: fp.vendor, productType: fp.productType, tags: fp.tags,
    descriptionHtml: `<p>${fp.description}</p>`, status: 'ACTIVE',
    productOptions: [
      { name: 'Color', position: 1, values: colors.map((name) => ({ name })) },
      { name: 'Size', position: 2, values: sizes.map((name) => ({ name })) },
    ],
    files: images.map(file),
    variants: fp.variants.map((v) => ({
      optionValues: [{ optionName: 'Color', name: v.color }, { optionName: 'Size', name: v.size }],
      sku: v.sku, price: retailPrice(v.wholesale, config.pricing),
      inventoryQuantities: Object.entries(v.stock).filter(([k]) => locId.has(k))
        .map(([k, quantity]) => ({ locationId: locId.get(k)!, name: 'available', quantity })),
      ...(v.imageUrl ? { file: file(v.imageUrl) } : {}),
    })),
  };
}

function bulkCreateVariant(v: FeedVariant, locations: StoreLocation[], config: SyncConfig) {
  const locId = new Map(locations.map((l) => [l.key, l.id]));
  return {
    optionValues: [{ optionName: 'Color', name: v.color }, { optionName: 'Size', name: v.size }],
    price: retailPrice(v.wholesale, config.pricing), inventoryItem: { sku: v.sku },
    inventoryQuantities: Object.entries(v.stock).filter(([k]) => locId.has(k))
      .map(([k, availableQuantity]) => ({ locationId: locId.get(k)!, availableQuantity })),
  };
}

export function buildOperations(plan: Plan, locations: StoreLocation[], runId: string, config: SyncConfig, only?: Set<string>): Operation[] {
  const ops: Operation[] = [];
  let n = 0;
  const add = (c: ProductChange, kind: OpKind, name: OpName, label: string, variables: Record<string, any>) => {
    ops.push({ id: `${runId}-op${++n}`, kind, handle: c.handle, label, name, query: OP_QUERY[name], variables, status: 'pending', errors: [], attempts: 0, via: 'direct' });
  };
  const locId = new Map(locations.map((l) => [l.key, l.id]));
  for (const c of plan.items) {
    if (only && !only.has(c.handle)) continue;
    if (c.kind === 'create' && c.feed) {
      add(c, 'create-product', 'ProductSet', `Create product with ${c.feed.variants.length} variants`, { input: productSetInput(c.feed, locations, config) });
    } else if (c.kind === 'archive') {
      add(c, 'archive-product', 'ProductUpdate', 'Archive product', { product: { id: c.storeId, status: 'ARCHIVED' } });
    } else if (c.kind === 'update') {
      if (c.fields.length) {
        const product: Record<string, unknown> = { id: c.storeId };
        for (const f of c.fields) {
          if (f.field === 'tags') product.tags = c.feed?.tags ?? f.to.split(', ').filter(Boolean);
          else product[f.field] = f.to;
        }
        add(c, 'update-product', 'ProductUpdate', `Update ${c.fields.map((f) => f.field).join(', ')}`, { product });
      }
      const priced = c.variantChanges.filter((v) => v.price);
      if (priced.length) {
        add(c, 'set-price', 'VariantsBulkUpdate', `Set price on ${priced.length} variant(s)`, {
          productId: c.storeId, variants: priced.map((v) => ({ id: v.variantId, price: v.price!.to })),
        });
      }
      const stock = c.variantChanges.flatMap((v) => v.stock.map((s) => ({ v, s })));
      if (stock.length) {
        add(c, 'set-stock', 'InventorySet', `Set stock on ${stock.length} location line(s)`, {
          idempotencyKey: `${runId}:${c.handle}:stock`,
          input: {
            name: 'available', reason: 'correction', referenceDocumentUri: `logistics://supplier-feed/${runId}`,
            quantities: stock.map(({ v, s }) => ({
              inventoryItemId: v.inventoryItemId, locationId: locId.get(s.locationKey), quantity: s.to, changeFromQuantity: s.from,
            })),
          },
        });
      }
      if (c.newVariants.length) {
        add(c, 'add-variants', 'VariantsBulkCreate', `Add ${c.newVariants.length} new variant(s)`, {
          productId: c.storeId, variants: c.newVariants.map((v) => bulkCreateVariant(v, locations, config)),
        });
      }
    }
  }
  return ops;
}
