import { retailCents, formatCents, parseMoneyToCents } from './pricing.ts';
import type {
  FeedProduct, FieldChange, Plan, ProductChange, StoreLocation, StoreProduct, SyncConfig, VariantChange,
} from './types.ts';

const norm = (s: string) => s.trim().toLowerCase();
const sameTags = (a: string[], b: string[]) =>
  [...a].map(norm).sort().join('|') === [...b].map(norm).sort().join('|');

export function diffCatalog(
  feed: FeedProduct[], store: StoreProduct[], locations: StoreLocation[], config: SyncConfig,
): Plan {
  const warnings: string[] = [];
  const items: ProductChange[] = [];
  const storeByHandle = new Map(store.map((p) => [p.handle, p]));
  const feedHandles = new Set(feed.map((p) => p.handle));
  const locByKey = new Map(locations.map((l) => [l.key, l]));

  for (const fp of feed) {
    const sp = storeByHandle.get(fp.handle);

    if (fp.discontinued) {
      if (sp && sp.status !== 'ARCHIVED') {
        items.push(base('archive', fp.handle, sp.title, sp.id, 'marked discontinued in feed'));
      } else if (!sp) {
        warnings.push(`${fp.handle}: discontinued in feed and not in store, skipped`);
      }
      continue;
    }

    if (!sp) {
      items.push({ ...base('create', fp.handle, fp.title), feed: fp, newVariants: fp.variants });
      continue;
    }

    // Variants are matched by SKU, never by position or option text.
    const storeBySku = new Map(sp.variants.map((v) => [norm(v.sku), v]));
    const fields: FieldChange[] = [];
    if (sp.title !== fp.title) fields.push({ field: 'title', from: sp.title, to: fp.title });
    if (sp.vendor !== fp.vendor) fields.push({ field: 'vendor', from: sp.vendor, to: fp.vendor });
    if (sp.productType !== fp.productType) fields.push({ field: 'productType', from: sp.productType, to: fp.productType });
    if (!sameTags(sp.tags, fp.tags)) fields.push({ field: 'tags', from: sp.tags.join(', '), to: fp.tags.join(', ') });
    if (sp.status === 'ARCHIVED') fields.push({ field: 'status', from: 'ARCHIVED', to: 'ACTIVE' });

    const variantChanges: VariantChange[] = [];
    const newVariants = [];
    for (const fv of fp.variants) {
      const sv = storeBySku.get(norm(fv.sku));
      if (!sv) { newVariants.push(fv); continue; }
      const vc: VariantChange = {
        sku: sv.sku, label: `${fv.color} / ${fv.size}`, variantId: sv.id,
        inventoryItemId: sv.inventoryItemId, stock: [],
      };
      const want = retailCents(fv.wholesale, config.pricing);
      if (want !== parseMoneyToCents(sv.price)) vc.price = { from: formatCents(parseMoneyToCents(sv.price)), to: formatCents(want) };
      for (const [key, qty] of Object.entries(fv.stock)) {
        const loc = locByKey.get(key);
        if (!loc) { warnings.push(`${fv.sku}: feed has stock for unknown location "${key}", ignored`); continue; }
        const have = sv.stock[key] ?? 0;
        if (have !== qty) vc.stock.push({ location: loc.name, locationKey: key, from: have, to: qty });
      }
      if (vc.price || vc.stock.length) variantChanges.push(vc);
    }
    const feedSkus = new Set(fp.variants.map((v) => norm(v.sku)));
    const orphan = sp.variants.filter((v) => !feedSkus.has(norm(v.sku)));
    if (orphan.length) warnings.push(`${fp.handle}: ${orphan.length} store variant(s) not in feed left untouched (${orphan.map((v) => v.sku).join(', ')})`);

    const changed = fields.length || variantChanges.length || newVariants.length;
    items.push({
      ...base(changed ? 'update' : 'unchanged', fp.handle, fp.title, sp.id),
      fields, variantChanges, newVariants, feed: newVariants.length ? fp : undefined,
    });
  }

  if (config.archiveMissing) {
    for (const sp of store) {
      if (!feedHandles.has(sp.handle) && sp.status !== 'ARCHIVED') {
        items.push(base('archive', sp.handle, sp.title, sp.id, 'no longer in supplier feed'));
      }
    }
  }

  const count = (k: string) => items.filter((i) => i.kind === k).length;
  const sum = (f: (i: ProductChange) => number) => items.reduce((n, i) => n + f(i), 0);
  return {
    items, warnings,
    summary: {
      create: count('create'), update: count('update'), unchanged: count('unchanged'), archive: count('archive'),
      priceChanges: sum((i) => i.variantChanges.filter((v) => v.price).length),
      stockChanges: sum((i) => i.variantChanges.reduce((n, v) => n + v.stock.length, 0)),
      newVariants: sum((i) => (i.kind === 'update' ? i.newVariants.length : 0)),
      fieldChanges: sum((i) => i.fields.length),
    },
  };
}

function base(kind: ProductChange['kind'], handle: string, title: string, storeId?: string, reason?: string): ProductChange {
  return { kind, handle, title, storeId, reason, fields: [], variantChanges: [], newVariants: [] };
}
