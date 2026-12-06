import { join } from 'node:path';
import { openRuntime, resetStore, retryRun, runFeed, ROOT } from './app.ts';
import { RealShopifyAdmin } from './shopify/real.ts';
import type { RunRecord } from './history.ts';
import type { Plan } from './types.ts';

export function formatPlan(plan: Plan): string {
  const s = plan.summary;
  const out = [
    `Change plan: ${s.create} new, ${s.update} changed, ${s.archive} to archive, ${s.unchanged} unchanged`,
    `  ${s.priceChanges} price change(s), ${s.stockChanges} stock line(s), ${s.newVariants} new variant(s) on existing products, ${s.fieldChanges} field change(s)`,
    '',
  ];
  for (const i of plan.items) {
    if (i.kind === 'unchanged') continue;
    out.push(`${i.kind.toUpperCase().padEnd(8)} ${i.handle}${i.reason ? ` (${i.reason})` : ''}`);
    for (const f of i.fields) out.push(`           ${f.field}: "${f.from}" -> "${f.to}"`);
    for (const v of i.variantChanges) {
      if (v.price) out.push(`           ${v.sku} price ${v.price.from} -> ${v.price.to}`);
      for (const st of v.stock) out.push(`           ${v.sku} stock @ ${st.location} ${st.from} -> ${st.to}`);
    }
    if (i.kind === 'update' && i.newVariants.length) out.push(`           + ${i.newVariants.length} new variant(s): ${i.newVariants.map((v) => v.sku).join(', ')}`);
    if (i.kind === 'create') out.push(`           ${i.newVariants.length} variants`);
  }
  for (const w of plan.warnings) out.push(`warning: ${w}`);
  return out.join('\n');
}

function report(r: RunRecord) {
  console.log(`${r.id} [${r.mode}${r.bulk ? ', bulk' : ''}] status: ${r.status}`);
  console.log(formatPlan(r.plan));
  if (r.mode === 'apply') {
    const ok = r.operations.filter((o) => o.status === 'ok').length;
    console.log(`\nOperations: ${ok} ok, ${r.operations.length - ok} failed. Requests ${r.stats.requests}, throttled ${r.stats.throttled}, waited ${r.stats.waitedMs} ms`);
    for (const o of r.operations.filter((x) => x.status === 'error')) console.log(`  ERROR ${o.handle} ${o.label}: ${o.errors.join('; ')}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? 'help';
  const flag = (n: string) => args.includes(n);
  const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const dir = val('--data') ?? join(ROOT, '.data');
  const admin = flag('--real') ? new RealShopifyAdmin() : undefined;
  if (cmd === 'reset') { resetStore(dir, flag('--empty') ? 'empty' : 'seed'); console.log('Mock store reset.'); return; }
  const rt = openRuntime(dir, { admin });
  if (cmd === 'sync') {
    const r = await runFeed(rt, { feed: val('--feed') ?? 'supplier-feed.csv', dryRun: !flag('--apply'), bulk: flag('--bulk') ? true : 'auto' });
    report(r);
  } else if (cmd === 'retry') {
    report(await retryRun(rt, args[1] ?? ''));
  } else if (cmd === 'history') {
    for (const r of rt.history.list()) console.log(`${r.id}  ${r.startedAt}  ${r.mode.padEnd(7)} ${r.status.padEnd(13)} ops ${r.operations.length}`);
  } else {
    console.log('Usage: node src/cli.ts <sync [--apply] [--bulk] [--feed file] | retry <run> | history | reset [--empty]> [--data dir] [--real]');
  }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
