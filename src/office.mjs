// The office view: a local, read-only page. It listens on this computer only.
import http from 'node:http';
import fs from 'node:fs';

export function state(store) {
  const cards = store.cards().slice(0, 300), agents = store.agents();
  const log = [
    ...cards.map((c) => ({ at: c.at, from: c.by, text: `+ ${c.topic}` })),
    ...agents.filter((a) => a.status !== 'idle').map((a) => ({ at: a.at, from: a.id, text: a.task || a.status })),
  ].sort((a, b) => b.at - a.at).slice(0, 30);
  return { cards, agents, log, claims: store.claims() };
}

export function serve(store, port = 4747) {
  const page = new URL('../web/office.html', import.meta.url);
  const srv = http.createServer((q, r) => {
    const host = String(q.headers.host || '').replace(/:\d+$/, '');
    const send = (code, type, body) => { r.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); r.end(body); };
    if (!['127.0.0.1', 'localhost'].includes(host)) return send(403, 'text/plain', 'Local use only'); // stops other sites from reading it
    if (q.method !== 'GET') return send(405, 'text/plain', 'Read only');
    const p = q.url.split('?')[0];
    try {
      if (p === '/') return send(200, 'text/html; charset=utf-8', fs.readFileSync(page));
      if (p === '/api/state') return send(200, 'application/json; charset=utf-8', JSON.stringify(state(store)));
    } catch (e) { return send(500, 'text/plain', e.message); }
    send(404, 'text/plain', 'Not found');
  });
  return new Promise((ok, no) => { srv.once('error', no); srv.listen(port, '127.0.0.1', () => ok(srv)); });
}
