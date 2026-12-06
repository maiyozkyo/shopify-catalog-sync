import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { join } from 'node:path';
import { openRuntime, resetStore, retryRun, runFeed, ROOT } from '../app.ts';
import type { Runtime } from '../app.ts';
import { dashboard, runPage } from './views.ts';

const FEEDS = ['supplier-feed.csv', 'supplier-feed.json'];

async function body(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export function makeServer(rt: Runtime): Server {
  return createServer(async (req, res) => {
    const send = (code: number, html: string) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); };
    const redirect = (to: string) => { res.writeHead(303, { location: to }); res.end(); };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      if (req.method === 'GET' && path === '/') return send(200, dashboard(rt.history.list(), FEEDS, url.searchParams.get('msg') ?? undefined));
      const m = /^\/runs\/(run-\d+)$/.exec(path);
      if (req.method === 'GET' && m) {
        const r = rt.history.get(m[1]!);
        return r ? send(200, runPage(r)) : send(404, '<h1>Run not found</h1>');
      }
      if (req.method === 'POST' && path === '/runs') {
        const f = await body(req);
        const feed = FEEDS.includes(f.get('feed') ?? '') ? f.get('feed')! : FEEDS[0]!;
        const r = await runFeed(rt, { feed, dryRun: f.get('mode') !== 'apply', bulk: f.get('bulk') ? true : 'auto' });
        return redirect(`/runs/${r.id}`);
      }
      const rm = /^\/runs\/(run-\d+)\/retry$/.exec(path);
      if (req.method === 'POST' && rm) {
        const r = await retryRun(rt, rm[1]!);
        return redirect(`/runs/${r.id}`);
      }
      if (req.method === 'POST' && path === '/reset') {
        const f = await body(req);
        resetStore(rt.dir, f.get('store') === 'empty' ? 'empty' : 'seed');
        rt.mock!.state = JSON.parse(readFileSync(join(rt.dir, 'mock-store.json'), 'utf8'));
        return redirect('/?msg=' + encodeURIComponent('Mock store reset. Run history is kept.'));
      }
      send(404, '<h1>Not found</h1>');
    } catch (e) {
      send(500, `<pre>${String((e as Error).message).replace(/</g, '&lt;')}</pre>`);
    }
  });
}

if (process.argv[1]?.endsWith('server.ts')) {
  const dir = process.env.DATA_DIR ?? join(ROOT, '.data');
  const port = Number(process.env.PORT ?? 3000);
  const rt = openRuntime(dir);
  makeServer(rt).listen(port, '127.0.0.1', () => console.log(`Catalog Sync demo on http://127.0.0.1:${port} (data: ${dir})`));
}
