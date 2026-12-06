import { diffCatalog } from './diff.ts';
import { BULK_ELIGIBLE, buildOperations } from './operations.ts';
import type { Operation } from './operations.ts';
import { fetchStore } from './snapshot.ts';
import * as Q from './shopify/queries.ts';
import type { ThrottledClient } from './shopify/client.ts';
import type { HistoryStore, RunRecord } from './history.ts';
import type { FeedProduct, Plan, SyncConfig } from './types.ts';

export interface RunOptions {
  client: ThrottledClient;
  feed: FeedProduct[];
  feedName: string;
  config: SyncConfig;
  dryRun: boolean;
  /** true / false, or 'auto' to switch on above config.bulkThreshold write operations */
  bulk?: boolean | 'auto';
  history?: HistoryStore;
  retryOf?: string;
  /** only handles in this set are applied (used by retry) */
  only?: Set<string>;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  runId?: string;
}

const rootPayload = (data: any) => data?.[Object.keys(data ?? {})[0]!];
const errorText = (e: { field?: string[] | null; message: string; code?: string }) =>
  `${e.code ? e.code + ': ' : ''}${e.message}${e.field?.length ? ` (${e.field.join('.')})` : ''}`;

export async function runSync(o: RunOptions): Promise<RunRecord> {
  const startedAt = new Date().toISOString();
  const runId = o.runId ?? o.history?.nextId() ?? 'run-000';
  const { locations, products } = await fetchStore(o.client);
  const plan = diffCatalog(o.feed, products, locations, o.config);
  const ops = o.dryRun ? [] : buildOperations(plan, locations, runId, o.config, o.only);
  const useBulk = o.bulk === 'auto' || o.bulk === undefined ? ops.length > o.config.bulkThreshold : o.bulk;

  if (!o.dryRun) await execute(o, ops, useBulk);

  const failed = ops.filter((x) => x.status === 'error').length;
  const record: RunRecord = {
    id: runId, startedAt, finishedAt: new Date().toISOString(), mode: o.dryRun ? 'dry-run' : 'apply', bulk: !o.dryRun && useBulk,
    feedName: o.feedName, retryOf: o.retryOf,
    status: o.dryRun ? 'planned' : !ops.length ? 'nothing-to-do' : failed === 0 ? 'success' : failed === ops.length ? 'failed' : 'partial',
    plan, operations: ops.map(({ query: _q, variables: _v, ...rest }) => rest), stats: { ...o.client.stats },
  };
  o.history?.add(record);
  return record;
}

async function execute(o: RunOptions, ops: Operation[], useBulk: boolean) {
  const bulkOps = useBulk ? ops.filter((x) => BULK_ELIGIBLE.includes(x.name)) : [];
  const direct = ops.filter((x) => !bulkOps.includes(x));
  for (const op of direct) {
    op.attempts++;
    try {
      const data = await o.client.request(op.query, op.variables);
      const payload = rootPayload(data);
      if (payload?.userErrors?.length) { op.status = 'error'; op.errors = payload.userErrors.map(errorText); } else op.status = 'ok';
    } catch (e) {
      op.status = 'error'; op.errors = [(e as Error).message];
    }
  }
  for (const name of BULK_ELIGIBLE) {
    const group = bulkOps.filter((x) => x.name === name);
    if (group.length) await runBulkGroup(o, name, group);
  }
}

/** Upload one JSONL line per operation, start the bulk mutation, poll until finished, map results back. */
async function runBulkGroup(o: RunOptions, name: string, group: Operation[]) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fail = (msg: string) => group.forEach((g) => { g.status = 'error'; g.errors = [msg]; g.attempts++; });
  group.forEach((g) => { g.via = 'bulk'; });
  try {
    const jsonl = group.map((g) => JSON.stringify(g.variables)).join('\n');
    const st = await o.client.request(Q.STAGED_UPLOADS, {
      input: [{ resource: 'BULK_MUTATION_VARIABLES', filename: `${name}.jsonl`, mimeType: 'text/jsonl', httpMethod: 'POST' }],
    });
    const target = st.stagedUploadsCreate.stagedTargets[0];
    await o.client.admin.uploadStaged(target, jsonl);
    const path = target.parameters.find((p: any) => p.name === 'key').value;
    const mutation = group[0]!.query;
    const run = await o.client.request(Q.BULK_RUN, { mutation, stagedUploadPath: path });
    const res = run.bulkOperationRunMutation;
    if (res.userErrors.length) return fail(res.userErrors.map(errorText).join('; '));
    const id = res.bulkOperation.id;
    let url: string | null = null;
    for (let i = 0; i < 60; i++) {
      const s = (await o.client.request(Q.BULK_STATUS, { id })).node;
      if (s.status === 'COMPLETED') { url = s.url; break; }
      if (['FAILED', 'CANCELED', 'EXPIRED'].includes(s.status)) return fail(`Bulk operation ${s.status}${s.errorCode ? ' ' + s.errorCode : ''}`);
      await sleep(o.pollMs ?? 200);
    }
    if (!url) return fail('Bulk operation did not finish in time');
    const lines = (await o.client.admin.downloadResult(url)).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    group.forEach((g, i) => {
      g.attempts++;
      const errs = rootPayload(lines[i]?.data)?.userErrors ?? [];
      if (!lines[i]) { g.status = 'error'; g.errors = ['No result line returned']; }
      else if (errs.length) { g.status = 'error'; g.errors = errs.map(errorText); } else g.status = 'ok';
    });
  } catch (e) {
    fail((e as Error).message);
  }
}

export function failedHandles(run: RunRecord): Set<string> {
  return new Set(run.operations.filter((x) => x.status === 'error').map((x) => x.handle));
}

export type { Plan };
