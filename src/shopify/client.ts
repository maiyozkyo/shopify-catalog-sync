import { GraphQLRequestError } from './types.ts';
import type { GraphQLResponse, ShopifyAdmin } from './types.ts';

export interface ClientOptions {
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** wait proactively when the bucket drops under this many points */
  lowWater?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ClientStats { requests: number; throttled: number; waitedMs: number }

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wraps an Admin client: retries THROTTLED responses with backoff and paces itself from the cost extension. */
export class ThrottledClient {
  stats: ClientStats = { requests: 0, throttled: 0, waitedMs: 0 };
  private o: Required<ClientOptions>;
  admin: ShopifyAdmin;
  constructor(admin: ShopifyAdmin, opts: ClientOptions = {}) {
    this.admin = admin;
    this.o = {
      maxRetries: opts.maxRetries ?? 6, baseBackoffMs: opts.baseBackoffMs ?? 250,
      maxBackoffMs: opts.maxBackoffMs ?? 10_000, lowWater: opts.lowWater ?? 0, sleep: opts.sleep ?? realSleep,
    };
  }

  private async wait(ms: number) {
    this.stats.waitedMs += ms;
    await this.o.sleep(ms);
  }

  /** Returns `data`; throws GraphQLRequestError on non-throttle errors or when retries run out. */
  async request<T = any>(query: string, variables?: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      this.stats.requests++;
      const res: GraphQLResponse = await this.admin.graphql(query, variables);
      const throttled = res.errors?.some((e) => e.extensions?.code === 'THROTTLED');
      if (throttled) {
        this.stats.throttled++;
        if (attempt >= this.o.maxRetries) throw new GraphQLRequestError('Still throttled after retries', 'THROTTLED');
        const cost = res.extensions?.cost;
        const backoff = Math.min(this.o.maxBackoffMs, this.o.baseBackoffMs * 2 ** attempt);
        // Wait at least until the bucket has refilled enough for this request.
        const refill = cost
          ? Math.ceil(((cost.requestedQueryCost - cost.throttleStatus.currentlyAvailable) / cost.throttleStatus.restoreRate) * 1000)
          : 0;
        await this.wait(Math.max(refill, backoff));
        continue;
      }
      if (res.errors?.length) throw new GraphQLRequestError(res.errors.map((e) => e.message).join('; '), res.errors[0]?.extensions?.code);
      const ts = res.extensions?.cost?.throttleStatus;
      if (ts && this.o.lowWater && ts.currentlyAvailable < this.o.lowWater) {
        await this.wait(Math.ceil(((this.o.lowWater - ts.currentlyAvailable) / ts.restoreRate) * 1000));
      }
      return res.data as T;
    }
  }
}
