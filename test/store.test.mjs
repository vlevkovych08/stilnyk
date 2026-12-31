import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store, looksSecret } from '../src/store.mjs';
import { handle, TOOLS } from '../src/mcp.mjs';
import { serve } from '../src/office.mjs';

const BIN = fileURLToPath(new URL('../bin/stilnyk.mjs', import.meta.url)), HOOK = fileURLToPath(new URL('../src/hook.mjs', import.meta.url));
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stilnyk-')); fs.writeFileSync(path.join(d, 'a.md'), 'one'); return new Store(d); };

test('saves a card once and finds other word forms', () => {
  const s = fresh();
  const c = s.add({ topic: 'Форми', text: 'Помилка з’являється біля поля', by: 'scout' });
  assert.equal(s.add({ topic: 'форми', text: 'помилка з’являється біля поля' }).existed, true);
  s.add({ topic: 'Colours', text: 'The accent is lime' });
  assert.equal(s.cards().length, 2);
  assert.equal(s.find('форма')[0].id, c.id);
  assert.equal(s.find('помилки поле')[0].id, c.id);
  assert.deepEqual(s.find('ракета'), []);
});

test('marks a card outdated when its file changes, and refreshes it', () => {
  const s = fresh();
  assert.equal(s.check('a.md').status, 'new');
  s.add({ topic: 't', text: 'says one', file: 'a.md' });
  assert.equal(s.check('a.md').status, 'known');
  fs.writeFileSync(path.join(s.root, 'a.md'), 'two');
  assert.equal(s.check('a.md').status, 'changed');
  assert.match(s.brief(), /OUTDATED/);
  s.add({ topic: 't', text: 'says one', file: 'a.md' });
  assert.equal(s.check('a.md').status, 'known');
  fs.unlinkSync(path.join(s.root, 'a.md'));
  assert.equal(s.cards()[0].stale, true);
  assert.equal(s.check('a.md').status, 'missing');
});

test('refuses secrets, long cards and files outside the project', () => {
  const s = fresh();
  for (const t of ['password: hunter2hunter2', 'ghp_' + 'a'.repeat(36), 'AKIA' + 'A'.repeat(16)]) assert.ok(looksSecret(t));
  assert.equal(looksSecret('The password field needs a label'), false);
  assert.throws(() => s.add({ topic: 't', text: 'api_key=abcdefgh1234' }), /secrets/);
  assert.throws(() => s.add({ topic: 't', text: 'x'.repeat(601) }), /600/);
  assert.throws(() => s.add({ topic: 't', text: 'x', file: '../../etc/passwd' }), /outside/);
  assert.throws(() => s.status('../x', 'work'), /id/);
});

test('the digest stays inside its budget and shows every topic', () => {
  const s = fresh();
  for (let i = 0; i < 60; i++) s.add({ topic: 'big', text: `finding number ${i} ` + 'x'.repeat(60) });
  s.add({ topic: 'small', text: 'do not lose me' });
  const b = s.brief({ max: 1000 });
  assert.ok(b.length < 1100, String(b.length));
  assert.match(b, /do not lose me/);
  assert.match(b, /more cards/);
});

test('a task belongs to one agent at a time', () => {
  const s = fresh();
  assert.equal(s.claim('Header', 'a').ok, true);
  assert.equal(s.claim('header', 'b').by, 'a');
  assert.equal(s.release('Header', 'b'), false);
  assert.equal(s.release('Header', 'a'), true);
  assert.equal(s.claim('Header', 'b', -1).ok, true);
  assert.equal(s.claim('Header', 'a').ok, true, 'an expired claim is free');
});

test('many processes write and claim at the same time without losing anything', async () => {
  const s = fresh();
  const run = (...a) => new Promise((ok) => spawn(process.execPath, [BIN, ...a, '--root', s.root]).on('close', ok));
  await Promise.all(Array.from({ length: 16 }, (_, i) => run('add', `finding ${i}`, '--topic', 'race')));
  assert.equal(s.cards().length, 16);
  const codes = await Promise.all(Array.from({ length: 8 }, (_, i) => run('claim', 'one task', '--by', 'w' + i)));
  assert.equal(codes.filter((c) => c === 0).length, 1);
});

test('export and import keep the cards', () => {
  const a = fresh(), b = fresh();
  a.add({ topic: 't', text: 'hello', tags: ['x'], file: 'a.md' });
  assert.deepEqual(b.import(a.export()), { added: 1, skipped: 0 });
  assert.deepEqual(b.import(a.export()), { added: 0, skipped: 1 });
  assert.equal(b.cards()[0].stale, false);
  assert.deepEqual(b.import({ cards: [{ topic: 't', text: 'token=abcdefghijk' }, { topic: 't', text: 'x', source: { path: '../../x' } }] }), { added: 0, skipped: 2 });
});

test('MCP server answers over stdio', async () => {
  const s = fresh();
  const msg = [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'add', arguments: { topic: 't', text: 'fact', by: 'me' } } }, { id: 4, method: 'tools/call', params: { name: 'find', arguments: {} } }, { id: 5, method: 'nope' }];
  const r = spawnSync(process.execPath, [BIN, 'mcp', '--root', s.root], { input: msg.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\nbroken\n', encoding: 'utf8' });
  const got = r.stdout.trim().split('\n').map(JSON.parse), a = [1, 2, 3, 4, 5, null].map((id) => got.find((x) => x.id === id));
  assert.equal(a[0].result.protocolVersion, '2025-06-18');
  assert.equal(a[1].result.tools.length, TOOLS.length);
  assert.match(a[2].result.content[0].text, /Saved/);
  assert.equal(a[3].result.isError, true);
  assert.equal(a[4].error.code, -32601);
  assert.equal(a[5].error.code, -32700);
  assert.equal((await handle(s, [])).error.code, -32600);
});

test('the hook gives the digest, and stays silent when there is nothing', () => {
  const s = fresh(), go = () => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: s.root }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: s.root } }).stdout;
  assert.equal(go(), '');
  s.add({ topic: 't', text: 'remember this' });
  const o = JSON.parse(go()).hookSpecificOutput;
  assert.equal(o.hookEventName, 'SubagentStart');
  assert.match(o.additionalContext, /remember this/);
});

test('the office is local and read-only', async () => {
  const s = fresh();
  s.add({ topic: 't', text: 'fact' });
  const srv = await serve(s, 0), u = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await (await fetch(u + '/api/state')).json()).cards.length, 1);
    assert.equal((await fetch(u + '/api/state', { method: 'POST' })).status, 405);
    assert.equal((await fetch(u + '/../package.json')).status, 404);
    const http = await import('node:http');
    const code = await new Promise((ok) => http.get({ port: srv.address().port, host: '127.0.0.1', path: '/api/state', headers: { host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }));
    assert.equal(code, 403);
  } finally { srv.close(); srv.closeAllConnections(); }
});

test('damaged files do not stop the team', () => {
  const s = fresh();
  s.add({ topic: 't', text: 'fine' });
  s.claim('x', 'a'); s.status('web', 'work');
  for (const d of ['cards', 'claims', 'agents']) for (const [i, x] of ['null', '{"id":"x"}', '{broken', '[]'].entries()) fs.writeFileSync(path.join(s.dir, d, `bad${i}.json`), x);
  assert.equal(s.cards().length, 1);
  assert.equal(s.agents().length, 1);
  assert.match(s.brief(), /fine/);
  assert.equal(s.find('fine').length, 1);
});

test('an expired claim goes to one process only', async () => {
  for (let n = 0; n < 5; n++) {
    const s = fresh();
    s.claim('job', 'old', -1);
    const codes = await Promise.all(Array.from({ length: 6 }, (_, i) => new Promise((ok) => spawn(process.execPath, [BIN, 'claim', 'job', '--by', 'w' + i, '--root', s.root]).on('close', ok))));
    assert.equal(codes.filter((c) => c === 0).length, 1);
  }
});

test('links, names and field types are checked', async () => {
  const s = fresh(), key = 'AKIA' + 'B'.repeat(16);
  for (const url of ['https://', 'javascript:alert(1)', 'example']) assert.throws(() => s.add({ topic: 't', text: 'x', url }));
  assert.throws(() => s.add({ topic: 't', text: 'x', by: key }), /secrets/);
  assert.throws(() => s.release('x'), /who/);
  assert.deepEqual(s.import({ cards: [{ topic: 't', text: 'x', tags: [key] }, { topic: 't', text: 'y', by: key }, null] }), { added: 0, skipped: 3 });
  const call = async (args) => (await handle(s, { id: 1, method: 'tools/call', params: { name: 'add', arguments: { topic: 't', text: 'x', by: 'me', ...args } } })).result.isError;
  assert.equal(await call({ tags: 'abc' }), true);
  assert.equal(await call({ file: 5 }), true);
  assert.equal(await call({ extra: 'x' }), true);
});

test('paths work from a subfolder and links out of the project are refused', { skip: process.platform === 'win32' }, () => {
  const s = fresh();
  fs.mkdirSync(path.join(s.root, 'src'));
  fs.writeFileSync(path.join(s.root, 'src', 'b.js'), '1');
  s.add({ topic: 't', text: 'about b', file: 'src/b.js' });
  const env = { ...process.env }; delete env.CLAUDE_PROJECT_DIR; delete env.STILNYK_ROOT;
  assert.match(spawnSync(process.execPath, [BIN, 'check', 'b.js'], { cwd: path.join(s.root, 'src'), encoding: 'utf8', env }).stdout, /KNOWN/);
  fs.writeFileSync(path.join(s.root, '..env'), 'x');
  assert.equal(s.check('..env').status, 'new');
  fs.symlinkSync(os.tmpdir(), path.join(s.root, 'out'));
  assert.throws(() => s.check('out'), /outside/);
});

test('many claims do not flood the digest', () => {
  const s = fresh();
  for (let i = 0; i < 60; i++) s.claim(`${i} ` + 'long '.repeat(30), 'a');
  assert.ok(s.brief().length < 900);
});
