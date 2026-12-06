import { API_VERSION } from '../config.ts';
import type { GraphQLResponse, ShopifyAdmin, StagedTarget } from './types.ts';

/**
 * Real Admin API adapter. Reads SHOP and ADMIN_TOKEN from the environment (see .env.example).
 * It is never needed to run the demo or the tests, which use the mock server.
 */
export class RealShopifyAdmin implements ShopifyAdmin {
  private endpoint: string;
  private token: string;
  constructor(env: NodeJS.ProcessEnv = process.env) {
    const shop = env.SHOP;
    const token = env.ADMIN_TOKEN;
    if (!shop || !token) throw new Error('Set SHOP and ADMIN_TOKEN (see .env.example) to use the real adapter.');
    this.endpoint = `https://${shop}/admin/api/${API_VERSION}/graphql.json`;
    this.token = token;
  }

  async graphql(query: string, variables?: Record<string, unknown>): Promise<GraphQLResponse> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': this.token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429) {
      return { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] };
    }
    if (!res.ok) throw new Error(`Shopify HTTP ${res.status}`);
    return (await res.json()) as GraphQLResponse;
  }

  async uploadStaged(target: StagedTarget, jsonl: string): Promise<void> {
    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append('file', new Blob([jsonl], { type: 'text/jsonl' }), 'bulk.jsonl');
    const res = await fetch(target.url, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`Staged upload failed: HTTP ${res.status}`);
  }

  async downloadResult(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Result download failed: HTTP ${res.status}`);
    return res.text();
  }
}
