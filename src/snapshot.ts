import { slug } from './feed.ts';
import { LOCATIONS, PRODUCTS } from './shopify/queries.ts';
import type { ThrottledClient } from './shopify/client.ts';
import type { StoreLocation, StoreProduct } from './types.ts';

/** Reads every location and product (paginated) from the store. */
export async function fetchStore(client: ThrottledClient): Promise<{ locations: StoreLocation[]; products: StoreProduct[] }> {
  const loc = await client.request(LOCATIONS);
  const locations: StoreLocation[] = loc.locations.nodes.map((l: any) => ({ id: l.id, name: l.name, key: slug(l.name) }));
  const keyById = new Map(locations.map((l) => [l.id, l.key]));
  const products: StoreProduct[] = [];
  let after: string | null = null;
  for (;;) {
    const data: any = await client.request(PRODUCTS, { after });
    for (const p of data.products.nodes) {
      products.push({
        id: p.id, handle: p.handle, title: p.title, vendor: p.vendor, productType: p.productType, tags: p.tags, status: p.status,
        variants: p.variants.nodes.map((v: any) => {
          const opt = (n: string) => v.selectedOptions.find((o: any) => o.name === n)?.value ?? '';
          const stock: Record<string, number> = {};
          for (const lv of v.inventoryItem.inventoryLevels.nodes) {
            const key = keyById.get(lv.location.id);
            if (key) stock[key] = lv.quantities.find((q: any) => q.name === 'available')?.quantity ?? 0;
          }
          return { id: v.id, sku: v.sku, price: v.price, color: opt('Color'), size: opt('Size'), inventoryItemId: v.inventoryItem.id, stock };
        }),
      });
    }
    if (!data.products.pageInfo.hasNextPage) break;
    after = data.products.pageInfo.endCursor;
  }
  return { locations, products };
}
