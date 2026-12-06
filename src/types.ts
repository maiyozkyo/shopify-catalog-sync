export interface FeedVariant {
  sku: string;
  color: string;
  size: string;
  wholesale: number;
  /** stock per location key (slug of the location name) */
  stock: Record<string, number>;
  imageUrl: string;
}

export interface FeedProduct {
  handle: string;
  title: string;
  vendor: string;
  productType: string;
  tags: string[];
  description: string;
  discontinued: boolean;
  variants: FeedVariant[];
}

export interface StoreVariant {
  id: string;
  sku: string;
  price: string;
  color: string;
  size: string;
  inventoryItemId: string;
  stock: Record<string, number>;
}

export interface StoreProduct {
  id: string;
  handle: string;
  title: string;
  vendor: string;
  productType: string;
  tags: string[];
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  variants: StoreVariant[];
}

export interface StoreLocation {
  id: string;
  name: string;
  key: string;
}

export interface PriceRules {
  markup: number;
  rounding: 'ending-99' | 'ending-95' | 'nearest-half' | 'none';
  minPriceCents: number;
}

export interface SyncConfig {
  pricing: PriceRules;
  /** archive store products that are no longer in the feed */
  archiveMissing: boolean;
  /** use bulk mode when more than this many write operations are planned */
  bulkThreshold: number;
}

export type ChangeKind = 'create' | 'update' | 'unchanged' | 'archive';

export interface FieldChange { field: string; from: string; to: string }
export interface StockChange { location: string; locationKey: string; from: number; to: number }
export interface VariantChange {
  sku: string;
  label: string;
  variantId: string;
  inventoryItemId: string;
  price?: { from: string; to: string };
  stock: StockChange[];
}

export interface ProductChange {
  kind: ChangeKind;
  handle: string;
  title: string;
  storeId?: string;
  reason?: string;
  fields: FieldChange[];
  variantChanges: VariantChange[];
  newVariants: FeedVariant[];
  /** full feed product, set for create and for products with new variants */
  feed?: FeedProduct;
}

export interface Plan {
  items: ProductChange[];
  warnings: string[];
  summary: {
    create: number; update: number; unchanged: number; archive: number;
    priceChanges: number; stockChanges: number; newVariants: number; fieldChanges: number;
  };
}
