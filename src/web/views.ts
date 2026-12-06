import type { RunRecord } from '../history.ts';
import type { ProductChange } from '../types.ts';

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const css = `
:root{--ink:#1c2430;--mute:#667085;--line:#e4e7ec;--bg:#f6f7f9;--card:#fff;--brand:#0b5fff;--ok:#067647;--okbg:#e6f6ee;--err:#b42318;--errbg:#fdecea;--warn:#93370d;--warnbg:#fef0e0;--info:#175cd3;--infobg:#e8f0ff}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
header{background:#101828;color:#fff;padding:14px 32px;display:flex;align-items:center;gap:16px}
header a{color:#fff;text-decoration:none;font-weight:650;font-size:16px}
.demo{background:#f79009;color:#101828;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:3px 8px;border-radius:4px}
header .sub{color:#98a2b3;margin-left:auto;font-size:12px}
main{max-width:1240px;margin:24px auto;padding:0 32px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 10px}
.lead{color:var(--mute);margin:0 0 18px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin-bottom:16px}
.controls{display:flex;gap:14px;align-items:end;flex-wrap:wrap}
label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--mute)}
select{padding:7px 9px;border:1px solid var(--line);border-radius:6px;font:inherit;background:#fff}
.check{flex-direction:row;align-items:center;gap:6px;color:var(--ink);font-size:14px;padding-bottom:7px}
button{font:inherit;font-weight:600;padding:8px 14px;border-radius:6px;border:1px solid var(--line);background:#fff;cursor:pointer}
button.primary{background:var(--brand);border-color:var(--brand);color:#fff}
button.danger{color:var(--err)}
.spacer{flex:1}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;color:var(--mute);font-weight:600;background:#fafbfc}tr:last-child td{border-bottom:0}
td.num{text-align:right;font-variant-numeric:tabular-nums}
a{color:var(--brand)}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
.b-success{background:var(--okbg);color:var(--ok)}.b-ok{background:var(--okbg);color:var(--ok)}
.b-partial,.b-failed,.b-error{background:var(--errbg);color:var(--err)}
.b-planned,.b-info{background:var(--infobg);color:var(--info)}.b-nothing-to-do,.b-unchanged{background:#f2f4f7;color:var(--mute)}
.b-create{background:var(--okbg);color:var(--ok)}.b-update{background:var(--infobg);color:var(--info)}.b-archive{background:var(--warnbg);color:var(--warn)}
.stats{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin:14px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.stat b{display:block;font-size:24px;font-variant-numeric:tabular-nums}.stat span{color:var(--mute);font-size:12px}
.chg{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;color:#344054}
.chg div{margin:1px 0}.from{color:var(--err);text-decoration:line-through}.to{color:var(--ok)}
.err{color:var(--err);font-size:13px}.muted{color:var(--mute)}
.note{background:var(--warnbg);border:1px solid #f9dbaf;color:var(--warn);padding:10px 14px;border-radius:8px;margin-bottom:14px}
.errbox{background:var(--errbg);border:1px solid #f4b8b2;border-radius:8px;padding:10px 14px;margin-bottom:14px}
details summary{cursor:pointer;color:var(--mute)}
code{background:#f2f4f7;padding:1px 5px;border-radius:4px;font-size:12.5px}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${css}</style></head><body>
<header><a href="/">Catalog Sync</a><span class="demo">Demo project</span><span class="sub">Alder &amp; Finch (fictional supplier) &rarr; mock Shopify store</span></header>
<main>${body}</main></body></html>`;
}

const badge = (s: string) => `<span class="badge b-${esc(s)}">${esc(s)}</span>`;
const when = (iso: string) => iso.replace('T', ' ').slice(0, 19) + ' UTC';

export function dashboard(runs: RunRecord[], feeds: string[], flash?: string): string {
  const rows = [...runs].reverse().map((r) => {
    const s = r.plan.summary;
    const errs = r.operations.filter((o) => o.status === 'error').length;
    return `<tr data-testid="run-row" data-run="${esc(r.id)}">
      <td><a href="/runs/${esc(r.id)}">${esc(r.id)}</a></td><td>${when(r.startedAt)}</td>
      <td>${r.mode === 'dry-run' ? 'Dry run' : 'Apply'}${r.bulk ? ' <span class="muted">(bulk)</span>' : ''}${r.retryOf ? ` <span class="muted">retry of ${esc(r.retryOf)}</span>` : ''}</td>
      <td>${badge(r.status)}</td>
      <td class="num">${s.create}</td><td class="num">${s.update}</td><td class="num">${s.archive}</td>
      <td class="num">${s.priceChanges}</td><td class="num">${s.stockChanges}</td>
      <td class="num">${errs ? `<span class="err">${errs}</span>` : '0'}</td></tr>`;
  }).join('');
  return page('Run history', `
<h1>Run history</h1><p class="lead">Every dry run and apply is recorded: what changed, what failed, and a one-click retry for failures.</p>
${flash ? `<div class="note" data-testid="flash">${esc(flash)}</div>` : ''}
<form class="card controls" method="post" action="/runs">
  <label>Supplier feed<select name="feed">${feeds.map((f) => `<option>${esc(f)}</option>`).join('')}</select></label>
  <label class="check"><input type="checkbox" name="bulk" value="1"> Bulk mode</label>
  <button class="primary" name="mode" value="dry-run" data-testid="dry-run">Dry run</button>
  <button name="mode" value="apply" data-testid="apply">Apply changes</button>
  <span class="spacer"></span>
  <button class="danger" formaction="/reset" name="store" value="seed" data-testid="reset-seed">Reset store (36 products)</button>
  <button class="danger" formaction="/reset" name="store" value="empty" data-testid="reset-empty">Reset store (empty)</button>
</form>
<table data-testid="runs"><thead><tr><th>Run</th><th>Started</th><th>Type</th><th>Status</th><th class="num">New</th><th class="num">Changed</th><th class="num">Archived</th><th class="num">Prices</th><th class="num">Stock lines</th><th class="num">Errors</th></tr></thead>
<tbody>${rows || '<tr><td colspan="10" class="muted">No runs yet. Start with a dry run.</td></tr>'}</tbody></table>`);
}

function changeCell(c: ProductChange): string {
  const lines: string[] = [];
  for (const f of c.fields) lines.push(`${esc(f.field)}: <span class="from">${esc(f.from)}</span> &rarr; <span class="to">${esc(f.to)}</span>`);
  const priced = c.variantChanges.filter((v) => v.price);
  if (priced.length) {
    const uniq = new Set(priced.map((v) => `${v.price!.from}>${v.price!.to}`));
    lines.push(uniq.size === 1
      ? `price (${priced.length} variants): <span class="from">${esc(priced[0]!.price!.from)}</span> &rarr; <span class="to">${esc(priced[0]!.price!.to)}</span>`
      : `price: ${priced.length} variants repriced`);
  }
  const stockLines = c.variantChanges.flatMap((v) => v.stock.map((s) => ({ v, s })));
  if (stockLines.length) {
    const byLoc = new Map<string, number>();
    stockLines.forEach(({ s }) => byLoc.set(s.location, (byLoc.get(s.location) ?? 0) + 1));
    lines.push(`stock: ${[...byLoc].map(([l, n]) => `${n} @ ${esc(l)}`).join(', ')}`);
    const first = stockLines[0]!;
    lines.push(`<span class="muted">e.g. ${esc(first.v.sku)} @ ${esc(first.s.location)} ${first.s.from} &rarr; ${first.s.to}</span>`);
  }
  if (c.kind === 'update' && c.newVariants.length) lines.push(`+ ${c.newVariants.length} new variant: ${esc(c.newVariants.map((v) => v.sku).join(', '))}`);
  if (c.kind === 'create') lines.push(`new product, ${c.newVariants.length} variants, ${new Set(c.newVariants.map((v) => v.color)).size} colors`);
  if (c.reason) lines.push(esc(c.reason));
  return `<div class="chg">${lines.map((l) => `<div>${l}</div>`).join('')}</div>`;
}

export function runPage(r: RunRecord): string {
  const s = r.plan.summary;
  const failed = r.operations.filter((o) => o.status === 'error');
  const ok = r.operations.filter((o) => o.status === 'ok').length;
  const opByHandle = new Map<string, typeof r.operations>();
  r.operations.forEach((o) => opByHandle.set(o.handle, [...(opByHandle.get(o.handle) ?? []), o]));
  // failures first, then new products, changes, archives
  const rank = (c: ProductChange) => ((opByHandle.get(c.handle) ?? []).some((o) => o.status === 'error') ? 0 : { create: 1, update: 2, archive: 3, unchanged: 4 }[c.kind]);
  const changed = r.plan.items.filter((i) => i.kind !== 'unchanged').sort((a, b) => rank(a) - rank(b));
  const planRows = changed.map((c) => {
    const ops = opByHandle.get(c.handle) ?? [];
    const st = !ops.length ? '' : ops.some((o) => o.status === 'error') ? badge('error') : badge('ok');
    return `<tr data-testid="plan-row" data-kind="${c.kind}"><td>${badge(c.kind)}</td><td><b>${esc(c.title)}</b><br><span class="muted">${esc(c.handle)}</span></td><td>${changeCell(c)}${ops.flatMap((o) => o.errors).map((e) => `<div class="err">${esc(e)}</div>`).join('')}</td><td>${st}</td></tr>`;
  }).join('');
  const opRows = r.operations.map((o) => `<tr data-testid="op-row" data-status="${o.status}"><td>${badge(o.status)}</td><td>${esc(o.handle)}</td><td>${esc(o.label)}<br><span class="muted"><code>${esc(o.name)}</code> via ${o.via}</span></td><td class="num">${o.attempts}</td><td class="err">${o.errors.map(esc).join('<br>')}</td></tr>`).join('');
  return page(`${r.id} - Catalog Sync`, `
<p><a href="/">&larr; Run history</a></p>
<h1>${esc(r.id)} ${badge(r.status)}</h1>
<p class="lead">${r.mode === 'dry-run' ? 'Dry run: nothing was written to the store.' : `Applied${r.bulk ? ' in bulk mode' : ''}.`}
 Feed <code>${esc(r.feedName)}</code>, started ${when(r.startedAt)}.${r.retryOf ? ` Retry of <a href="/runs/${esc(r.retryOf)}">${esc(r.retryOf)}</a>.` : ''}</p>
<div class="stats">
 <div class="stat"><b data-testid="n-create">${s.create}</b><span>new products</span></div>
 <div class="stat"><b data-testid="n-update">${s.update}</b><span>changed</span></div>
 <div class="stat"><b data-testid="n-archive">${s.archive}</b><span>to archive</span></div>
 <div class="stat"><b>${s.unchanged}</b><span>unchanged</span></div>
 <div class="stat"><b>${s.priceChanges}</b><span>price changes</span></div>
 <div class="stat"><b>${s.stockChanges}</b><span>stock lines</span></div>
</div>
${r.mode === 'apply' ? `<div class="card" data-testid="result"><b>${ok}</b> of ${r.operations.length} operations succeeded${failed.length ? `, <b class="err">${failed.length} failed</b>` : ''}.
 <span class="muted">API requests ${r.stats.requests}, throttled ${r.stats.throttled} (retried with backoff, waited ${r.stats.waitedMs} ms).</span></div>` : ''}
${failed.length ? `<div class="errbox" data-testid="errors"><b>${failed.length} operation(s) failed.</b> Fix the cause, then retry only the failed products.
 <form method="post" action="/runs/${esc(r.id)}/retry" style="margin-top:8px"><button class="primary" data-testid="retry">Retry failed</button></form></div>` : ''}
${r.plan.warnings.length ? `<div class="note">${r.plan.warnings.map(esc).join('<br>')}</div>` : ''}
<h2>Change plan</h2>
<table data-testid="plan"><thead><tr><th style="width:90px">Action</th><th style="width:300px">Product</th><th>What changes</th><th style="width:80px">Result</th></tr></thead>
<tbody>${planRows || '<tr><td colspan="4" class="muted">Nothing to change. The store matches the feed.</td></tr>'}</tbody></table>
<p class="muted">${s.unchanged} product(s) already match the feed and are not listed.</p>
${r.operations.length ? `<h2>Operations</h2><table data-testid="ops"><thead><tr><th style="width:90px">Status</th><th style="width:240px">Product</th><th>Operation</th><th class="num" style="width:80px">Attempts</th><th>Errors</th></tr></thead><tbody>${opRows}</tbody></table>` : ''}`);
}
