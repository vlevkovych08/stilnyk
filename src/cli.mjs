import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Store } from './store.mjs';

export const HELP = `stilnyk: shared notes for a team of AI agents

  stilnyk brief [topic]                 short digest to read before starting
  stilnyk find <words>                  search the cards
  stilnyk check <file>                  has someone already studied this file?
  stilnyk add <text> --topic <topic>    save one finding
      --by <name> --file <path> --url <link> --tags a,b
  stilnyk claim <task> --by <name>      take a task so nobody repeats it
  stilnyk release <task> --by <name>    give it back when finished
  stilnyk status <worker> <idle|work|wait|done> [task] --name <name> --room <room>
      --steps "[x] done; [>] now; [ ] next"     progress shown in the office
  stilnyk list | get <id> | remove <id>
  stilnyk export [file] | import <file>
  stilnyk models                        which AI models are connected
  stilnyk models add <service>          add a key (typed in hidden, kept in your home folder)
      --model <id>                      choose another model
  stilnyk models remove <service>
  stilnyk ask <question> [--with <service>]     one model answers
  stilnyk team <task> [--width 1-3]     a lead, two dispatchers and several models
      --paid                            also use services that cost money
      --fresh                           do not use saved answers
  stilnyk office [--port 4747]          open the 3D office in a browser
  stilnyk mcp                           run as an MCP server

Options: --json for machine output, --root <folder> to choose the project.`;

/** Read a key without showing it on the screen or leaving it in the shell history. */
function secret(question) {
  return new Promise((ok, no) => {
    const i = process.stdin;
    process.stderr.write(question);
    let v = '';
    const end = (fn, x) => { i.removeListener('data', on); i.removeListener('end', fin); if (i.isTTY) i.setRawMode(false); i.pause(); process.stderr.write('\n'); fn(x); };
    const fin = () => (v.trim() ? end(ok, v.trim()) : end(no, new Error('No key was given.')));
    const on = (d) => { for (const c of d) { if (c === '\u0003') return end(no, new Error('Cancelled.')); if (c === '\r' || c === '\n') return fin(); if (c === '\u007f' || c === '\b') v = v.slice(0, -1); else if (c >= ' ') v += c; } };
    i.setEncoding('utf8');
    if (i.isTTY) i.setRawMode(true);
    i.on('data', on); i.on('end', fin); i.resume();
  });
}

const show = (c) => `[${c.id}] ${c.topic}: ${c.text}${c.source ? `\n    ${c.source.path}` : ''}${c.url ? `\n    ${c.url}` : ''}${c.stale ? '\n    OUTDATED: the file has changed, check it again' : ''}`;

export async function run(argv, out = console.log) {
  const { values: o, positionals: [cmd, ...rest] } = parseArgs({
    args: argv, allowPositionals: true,
    options: { topic: { type: 'string' }, by: { type: 'string' }, file: { type: 'string' }, url: { type: 'string' }, tags: { type: 'string' }, name: { type: 'string' }, room: { type: 'string' }, steps: { type: 'string' }, root: { type: 'string' }, port: { type: 'string' }, max: { type: 'string' }, model: { type: 'string' }, with: { type: 'string' }, width: { type: 'string' }, paid: { type: 'boolean' }, fresh: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (o.help || !cmd || cmd === 'help') { out(HELP); return 0; }
  if (o.root && !fs.existsSync(o.root)) throw new Error(`No such folder: ${o.root}`);
  const st = new Store(o.root), text = rest.join(' ');
  // Paths are typed relative to the current folder, unless it is outside the project.
  const at = (p) => { if (!p) return p; const here = path.resolve(p), r = path.relative(st.root, here); return fs.existsSync(here) && r.split(path.sep)[0] !== '..' && !path.isAbsolute(r) ? here : p; };
  const say = (data, plain) => out(o.json ? JSON.stringify(data, null, 2) : plain);
  const need = (v, what) => { if (!v) throw new Error(`Missing ${what}. See: stilnyk help`); return v; };
  switch (cmd) {
    case 'brief': { const b = st.brief({ topic: text || undefined, max: o.max ? Number(o.max) || undefined : undefined }); say({ brief: b }, b); return 0; }
    case 'find': { const r = st.find(need(text, 'words to look for')); say(r, r.map(show).join('\n') || 'Nothing found.'); return 0; }
    case 'check': { const r = st.check(at(need(text, 'a file'))); say(r, { new: 'NEW: nobody has studied this file yet.', known: 'KNOWN: read these cards instead of the file.', changed: 'CHANGED: the file is different now, read it again.', missing: 'MISSING: no such file.' }[r.status] + (r.cards.length ? '\n' + r.cards.map(show).join('\n') : '')); return 0; }
    case 'add': { const c = st.add({ topic: o.topic, text: need(text, 'text'), by: o.by, file: at(o.file), url: o.url, tags: o.tags ? o.tags.split(',') : [] }); say(c, `${c.existed ? 'Already known' : 'Saved'}: [${c.id}] ${c.topic}`); return 0; }
    case 'claim': { const c = st.claim(need(text, 'a task'), need(o.by, '--by')); say(c, c.ok ? `Yours: ${c.task}` : `Taken by ${c.by}: ${c.task}`); return c.ok ? 0 : 3; }
    case 'release': { const r = st.release(need(text, 'a task'), need(o.by, '--by')); say({ ok: r }, r ? 'Released.' : 'No such claim, or it belongs to someone else.'); return r ? 0 : 3; }
    case 'status': { const [id, s, ...t] = rest; const a = st.status(need(id, 'a worker'), need(s, 'a status'), t.join(' '), { name: o.name, room: o.room, steps: o.steps?.split(';') }); say(a, `${a.name}: ${a.status}${a.task ? ', ' + a.task : ''}`); return 0; }
    case 'list': { const r = st.cards(); say(r, r.map(show).join('\n') || 'The knowledge base is empty.'); return 0; }
    case 'get': { const c = st.get(need(text, 'an id')); say(c, c ? show(c) : 'No such card.'); return c ? 0 : 3; }
    case 'remove': { const r = st.remove(need(text, 'an id')); say({ ok: r }, r ? 'Removed.' : 'No such card.'); return r ? 0 : 3; }
    case 'export': { const d = JSON.stringify(st.export(), null, 2); if (text) { fs.writeFileSync(path.resolve(text), d + '\n'); out(`Exported to ${text}`); } else out(d); return 0; }
    case 'import': { const r = st.import(JSON.parse(fs.readFileSync(path.resolve(need(text, 'a file')), 'utf8'))); say(r, `Added ${r.added}, skipped ${r.skipped}.`); return 0; }
    case 'models': {
      const { Models, Keys, SERVICES } = await import('./models.mjs'), keys = new Keys(), [sub, id] = rest;
      if (sub === 'add') {
        const s = SERVICES[need(id, 'a service')];
        if (!s) throw new Error(`Unknown service: ${id}. Known: ${Object.keys(SERVICES).join(', ')}`);
        const patch = o.model ? { model: o.model } : {};
        if (s.app) patch.on = true;
        if (s.env && !(o.model && keys.all()[id]?.key)) patch.key = await secret(`Get a key at ${s.keys}\n${s.free ? '' : 'This service costs money.\n'}Paste the ${s.name} key (it stays hidden): `);
        keys.set(id, patch);
        out(`${s.name} saved.${s.app ? ` It uses the login of the ${s.app} app and counts toward that plan.` : ''}${!s.model && !o.model && s.env ? ' Now choose a model: --model <id>' : ''}`);
        return 0;
      }
      if (sub === 'remove') { keys.remove(need(id, 'a service')); out('Removed.'); return 0; }
      const r = await new Models({ store: st, keys }).status();
      say(r, r.map((m) => `${m.ready ? '●' : '○'} ${m.name.padEnd(11)}${(m.plan ? 'plan' : m.free ? 'free' : 'paid').padEnd(6)}${m.ready ? `${m.model}, today: ${m.used}${m.perDay ? ` of about ${m.perDay}` : ''}` : `${m.needs}: ${m.keys}`}`).join('\n') + '\n\nFree services may keep or learn from what you send. Do not send private data.');
      return 0;
    }
    case 'ask': {
      const { Models } = await import('./models.mjs');
      const r = await new Models({ store: st }).ask(need(text, 'a question'), { only: o.with, paid: o.paid, cache: !o.fresh, label: text });
      say(r, `${r.text}\n\n(${r.name}, ${r.model}${r.cached ? ', saved answer' : ''}${r.cut ? ', the answer was cut short' : ''})`);
      return 0;
    }
    case 'team': {
      const [{ Models }, { team }] = await Promise.all([import('./models.mjs'), import('./team.mjs')]);
      const r = await team(new Models({ store: st }), need(text, 'a task'), { width: o.width, paid: o.paid, cache: !o.fresh, onStep: (m) => console.error('· ' + m.slice(0, 140)) });
      say(r, `${r.text}\n\n(${Object.entries(r.used).map(([k, v]) => `${k}: ${v}`).join(', ')}; new requests: ${r.calls})${r.partial ? `\nNot everything finished: ${r.failed.join('; ')}` : ''}`);
      return 0;
    }
    case 'office': { const { serve } = await import('./office.mjs'); const p = o.port === undefined ? 4747 : Number(o.port); const s = await serve(st, p); out(`Office: http://127.0.0.1:${s.address().port}  (Ctrl+C to close)`); return null; }
    case 'mcp': { const { serve } = await import('./mcp.mjs'); serve(st); return null; }
    default: throw new Error(`Unknown command: ${cmd}. See: stilnyk help`);
  }
}
