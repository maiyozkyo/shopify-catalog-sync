import { readFileSync } from 'node:fs';
import { parseCsv } from './csv.ts';
import type { FeedProduct, FeedVariant } from './types.ts';

export class FeedError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`Feed has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    this.problems = problems;
  }
}

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

const truthy = (v: unknown) => ['1', 'true', 'yes', 'y'].includes(String(v).trim().toLowerCase());

export function parseCsvFeed(text: string): FeedProduct[] {
  const rows = parseCsv(text);
  const byHandle = new Map<string, FeedProduct>();
  for (const r of rows) {
    const handle = (r.handle ?? '').trim();
    if (!handle) continue;
    let p = byHandle.get(handle);
    if (!p) {
      p = {
        handle, title: r.title ?? '', vendor: r.vendor ?? '', productType: r.product_type ?? '',
        tags: (r.tags ?? '').split('|').map((t) => t.trim()).filter(Boolean),
        description: r.description ?? '', discontinued: truthy(r.discontinued), variants: [],
      };
      byHandle.set(handle, p);
    }
    const stock: Record<string, number> = {};
    for (const [k, v] of Object.entries(r)) if (k.startsWith('stock_')) stock[k.slice(6)] = Number.parseInt(v || '0', 10);
    p.variants.push({
      sku: r.sku ?? '', color: r.option1_color ?? '', size: r.option2_size ?? '',
      wholesale: Number(r.wholesale_price), stock, imageUrl: r.image_url ?? '',
    });
  }
  return [...byHandle.values()];
}

export function parseJsonFeed(text: string): FeedProduct[] {
  const raw = JSON.parse(text) as { products: Array<Partial<FeedProduct> & { variants: Partial<FeedVariant>[] }> };
  return raw.products.map((p) => ({
    handle: p.handle ?? '', title: p.title ?? '', vendor: p.vendor ?? '', productType: p.productType ?? '',
    tags: p.tags ?? [], description: p.description ?? '', discontinued: Boolean(p.discontinued),
    variants: p.variants.map((v) => ({
      sku: v.sku ?? '', color: v.color ?? '', size: v.size ?? '', wholesale: Number(v.wholesale),
      stock: v.stock ?? {}, imageUrl: v.imageUrl ?? '',
    })),
  }));
}

export function validateFeed(products: FeedProduct[]): void {
  const problems: string[] = [];
  const seenSku = new Map<string, string>();
  const seenHandle = new Set<string>();
  for (const p of products) {
    if (seenHandle.has(p.handle)) problems.push(`duplicate handle ${p.handle}`);
    seenHandle.add(p.handle);
    if (!p.title) problems.push(`${p.handle}: missing title`);
    if (!p.variants.length) problems.push(`${p.handle}: no variants`);
    for (const v of p.variants) {
      const key = v.sku.trim().toLowerCase();
      if (!key) { problems.push(`${p.handle}: variant without SKU`); continue; }
      if (seenSku.has(key)) problems.push(`duplicate SKU ${v.sku} (${seenSku.get(key)} and ${p.handle})`);
      seenSku.set(key, p.handle);
      if (!Number.isFinite(v.wholesale) || v.wholesale < 0) problems.push(`${v.sku}: invalid price`);
      for (const [loc, q] of Object.entries(v.stock)) {
        if (!Number.isInteger(q) || q < 0) problems.push(`${v.sku}: invalid stock for ${loc}`);
      }
    }
  }
  if (problems.length) throw new FeedError(problems);
}

export function loadFeed(path: string): FeedProduct[] {
  const text = readFileSync(path, 'utf8');
  const products = path.toLowerCase().endsWith('.json') ? parseJsonFeed(text) : parseCsvFeed(text);
  validateFeed(products);
  return products;
}
