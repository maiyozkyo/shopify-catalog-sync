export interface ThrottleStatus { maximumAvailable: number; currentlyAvailable: number; restoreRate: number }
export interface QueryCost { requestedQueryCost: number; actualQueryCost: number | null; throttleStatus: ThrottleStatus }
export interface GraphQLResponse {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
  errors?: { message: string; extensions?: { code?: string; [k: string]: unknown } }[];
  extensions?: { cost?: QueryCost };
}
export interface StagedTarget { url: string; resourceUrl: string | null; parameters: { name: string; value: string }[] }

/** Everything the sync needs from Shopify. Implemented by the mock server and by the real adapter. */
export interface ShopifyAdmin {
  graphql(query: string, variables?: Record<string, unknown>): Promise<GraphQLResponse>;
  /** Upload a JSONL file to a staged upload target (bulk mutations). */
  uploadStaged(target: StagedTarget, jsonl: string): Promise<void>;
  /** Download a finished bulk operation result file. */
  downloadResult(url: string): Promise<string>;
}

export class GraphQLRequestError extends Error {
  code?: string;
  constructor(message: string, code?: string) { super(message); this.code = code; }
}
