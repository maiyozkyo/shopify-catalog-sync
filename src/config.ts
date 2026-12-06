import type { SyncConfig } from './types.ts';

export const API_VERSION = '2026-10';

export const defaultConfig: SyncConfig = {
  pricing: { markup: 2.2, rounding: 'ending-99', minPriceCents: 499 },
  archiveMissing: true,
  bulkThreshold: 30,
};
