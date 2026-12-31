// A bridge to other AI models. Every service here speaks the same "chat completions" format.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { looksSecret } from './store.mjs';

/** `free`: the service has a free allowance. Paid services are used only when asked for by name or with `paid`. */
export const SERVICES = {
  gemini: { name: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', env: 'GEMINI_API_KEY', free: true, keys: 'https://aistudio.google.com/apikey', perDay: null },
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', env: 'GROQ_API_KEY', free: true, keys: 'https://console.groq.com/keys', perDay: 100 },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'openrouter/free', env: 'OPENROUTER_API_KEY', free: true, keys: 'https://openrouter.ai/keys', perDay: 50 },
  // Subscriptions, through the official command line apps. They sign in by themselves, Stilnyk never sees the login.
  antigravity: { name: 'Gemini plan', app: 'agy', model: 'plan default', free: true, plan: true, keys: 'https://antigravity.google/docs/getting-started/', perDay: null },
  codex: { name: 'ChatGPT plan', app: 'codex', model: 'plan default', free: true, plan: true, keys: 'https://developers.openai.com/codex/cli/', perDay: null },
  ollama: { name: 'Ollama', base: 'http://127.0.0.1:11434/v1', model: null, env: null, free: true, keys: 'https://ollama.com/download', perDay: null },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: null, env: 'DEEPSEEK_API_KEY', free: false, keys: 'https://platform.deepseek.com/api_keys', perDay: null },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', model: null, env: 'OPENAI_API_KEY', free: false, keys: 'https://platform.openai.com/api-keys', perDay: null },
  grok: { name: 'Grok', base: 'https://api.x.ai/v1', model: null, env: 'XAI_API_KEY', free: false, keys: 'https://console.x.ai', perDay: null },
};

const WIN = process.platform === 'win32';
/** Command lines for the apps: no permission to change files, and an empty folder to work in. */
export function appCommand(app, model, prompt, dir, seconds) {
  const own = model && model !== 'plan default' ? ['--model', model] : [];
  if (app === 'codex') return { file: 'codex', args: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', ...own, '-o', path.join(dir, 'answer.txt'), '-'], input: prompt, answer: path.join(dir, 'answer.txt'), shell: WIN };
  const local = WIN && path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe');
  return { file: local && fs.existsSync(local) ? local : 'agy', args: ['--sandbox', '--output-format', 'json', '--print-timeout', `${seconds}s`, ...own, '-p', prompt], shell: false };
}
/** Run an app without a shell where possible, and without passing it any of our keys. */
export function runApp({ file, args, input, answer, shell }, dir, ms) {
  const env = { ...process.env };
  for (const s of Object.values(SERVICES)) if (s.env) delete env[s.env];
  return new Promise((ok, no) => {
    const p = spawn(file, shell ? args.map((a) => (/[\s&|<>^]/.test(a) ? `"${a}"` : a)) : args, { cwd: dir, env, shell, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); no(new Error('took too long')); }, ms);
    p.stdout.on('data', (d) => { if (out.length < 2e6) out += d; }); p.stderr.on('data', (d) => { if (err.length < 2e4) err += d; });
    p.on('error', () => { clearTimeout(t); no(new Error('the app is not installed')); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code) return no(new Error(/auth|log ?in|sign ?in|credential/i.test(err + out) ? 'sign in to the app first' : /limit|quota/i.test(err + out) ? 'limit reached' : `the app stopped (${code})`));
      ok(answer && fs.existsSync(answer) ? fs.readFileSync(answer, 'utf8') : out);
    });
    if (input !== undefined) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  });
}

const day = () => new Date().toISOString().slice(0, 10);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) || d; } catch { return d; } };

/** Keys live in the home folder, never inside a project. */
export class Keys {
  constructor(dir = process.env.STILNYK_HOME || path.join(os.homedir(), '.stilnyk-keys')) { this.dir = dir; this.file = path.join(dir, 'keys.json'); }
  all() { return readJson(this.file, {}); }
  set(id, patch) {
    if (!SERVICES[id]) throw new Error(`Unknown service: ${id}. Known: ${Object.keys(SERVICES).join(', ')}`);
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const all = this.all();
    all[id] = { ...all[id], ...patch };
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.chmodSync(this.file, 0o600);
  }
  remove(id) { const all = this.all(); delete all[id]; if (fs.existsSync(this.file)) fs.writeFileSync(this.file, JSON.stringify(all, null, 2), { mode: 0o600 }); }
}

export class Models {
  constructor({ store, keys = new Keys(), services = SERVICES, fetcher = fetch, runner = runApp, timeout = 90000 } = {}) {
    Object.assign(this, { store, keys, services, fetcher, runner, timeout });
    this.resting = new Map(); // services to skip for a while, id -> time
    this.local = undefined;
  }

  /** What can be used right now, in order of preference. Key values never leave this class. */
  async ready({ paid = false, only } = {}) {
    if (only && !this.services[only]) throw new Error(`Unknown service: ${only}`);
    const saved = this.keys.all(), out = [];
    for (const [id, s] of Object.entries(this.services)) {
      if (only ? id !== only : !s.free && !paid) continue;
      const model = saved[id]?.model || s.model;
      if (s.app) {
        if (saved[id]?.on) out.push({ id, ...s, model });
      } else if (s.env) {
        const key = process.env[s.env] || saved[id]?.key;
        if (key && model) out.push({ id, ...s, model, key });
      } else {
        if (this.local === undefined) this.local = await this.#localModel(s.base);
        if (this.local) out.push({ id, ...s, model: saved[id]?.model || this.local, key: 'local' });
      }
    }
    return out;
  }

  async #localModel(base) {
    try { const r = await this.fetcher(`${base}/models`, { signal: AbortSignal.timeout(1200) }); return (await r.json()).data?.[0]?.id || null; } catch { return null; }
  }

  #usage(id) {
    const f = path.join(this.keys.dir, 'usage.json'), u = readJson(f, {}), t = u.day === day() ? u : { day: day(), n: {} };
    if (id) { t.n[id] = (t.n[id] || 0) + 1; try { fs.mkdirSync(this.keys.dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify(t)); } catch { /* the count is only a hint */ } }
    return t.n;
  }

  async status() {
    const saved = this.keys.all(), used = this.#usage(), rows = [];
    for (const [id, s] of Object.entries(this.services)) {
      const on = (await this.ready({ only: id })).length > 0, key = s.env && (process.env[s.env] || saved[id]?.key);
      rows.push({ id, name: s.name, ready: on, free: s.free, plan: Boolean(s.plan), model: saved[id]?.model || s.model || (s.env ? null : this.local), used: used[id] || 0, perDay: s.perDay, keys: s.keys, needs: on ? null : s.app ? `Install ${s.app}, sign in there, then run: stilnyk models add ${id}` : !s.env ? 'Start Ollama on this computer' : key ? 'Choose a model with --model' : 'Add a key' });
    }
    return rows;
  }

  /**
   * Ask one model. If a service is busy or down, the next one gets the question.
   * Repeated questions are answered from the local cache at no cost.
   */
  async ask(prompt, { system = '', prefer = 0, avoid, paid = false, only, maxTokens = 1500, cache = true, label = '' } = {}) {
    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('Ask something.');
    if (looksSecret(prompt) || looksSecret(system)) throw new Error('This text seems to hold a password or a key. It was not sent.');
    const file = this.store && path.join(this.store.dir, 'answers', crypto.createHash('sha256').update(JSON.stringify([prompt, system, only || '', maxTokens])).digest('hex').slice(0, 24) + '.json');
    if (cache && file) { const hit = readJson(file, null); if (hit?.text) return { ...hit, cached: true }; }
    const all = await this.ready({ paid, only });
    if (!all.length) throw new Error(only ? `${this.services[only].name} is not ready. Run: stilnyk models` : 'No model is connected yet. Run: stilnyk models');
    const turn = all.map((_, i) => all[(i + prefer) % all.length]);
    const rested = turn.filter((s) => !(this.resting.get(s.id) > Date.now()));
    let list = rested.length ? rested : turn;
    if (avoid && list.some((s) => s.id !== avoid)) list = [...list.filter((s) => s.id !== avoid), ...list.filter((s) => s.id === avoid)];
    const errors = [];
    for (const s of list) {
      this.#show(s, 'work', label);
      try {
        const r = await this.#call(s, prompt, system, maxTokens);
        this.#show(s, 'done', label);
        const answer = { ...r, by: s.id, name: s.name, at: Date.now() };
        if (cache && file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(answer)); }
        return answer;
      } catch (e) { errors.push(`${s.name}: ${e.message}`); this.#show(s, 'idle'); }
    }
    throw new Error(`No model answered. ${errors.join('; ')}`);
  }

  #show(s, status, task = '') { try { this.store?.status(s.id, status, looksSecret(task) ? '' : task, { name: s.name, room: 'models' }); } catch { /* the office is optional */ } }

  async #app(s, prompt, system) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stilnyk-app-'));
    try {
      const full = `${system ? system + '\n\n' : ''}Answer with text only. Do not create or change files and do not run commands.\n\n${prompt}`;
      if (s.app === 'agy' && full.length > 24000) throw new Error('the text is too long for this app');
      const ms = Math.max(this.timeout, 300000), raw = await this.runner(appCommand(s.app, s.model, full, dir, Math.round(ms / 1000) - 5), dir, ms);
      let text = raw, tokens = 0;
      if (s.app === 'agy') {
        let d;
        try { d = JSON.parse(raw.slice(raw.indexOf('{'))); } catch { throw new Error('unreadable answer'); }
        if (d.status && d.status !== 'SUCCESS') throw new Error('the app did not finish');
        text = String(d.response || ''); tokens = Number(d.usage?.total_tokens) || 0;
      }
      text = text.trim();
      if (!text) throw new Error('empty answer');
      return { text, model: s.model, tokens, cut: false };
    } catch (e) { this.resting.set(s.id, Date.now() + 300000); throw e; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  async #call(s, prompt, system, maxTokens) {
    this.#usage(s.id);
    if (s.app) return this.#app(s, prompt, system);
    let r;
    try {
      r = await this.fetcher(`${s.base}/chat/completions`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeout),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${s.key}` },
        body: JSON.stringify({ model: s.model, messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }], [s.id === 'openai' ? 'max_completion_tokens' : 'max_tokens']: maxTokens }),
      });
    } catch (e) { this.resting.set(s.id, Date.now() + 60000); throw new Error(e.name === 'TimeoutError' ? 'took too long' : 'no connection'); }
    if (!r.ok) {
      const wait = Number(r.headers.get('retry-after'));
      this.resting.set(s.id, Date.now() + (r.status === 429 ? Math.min(3600, wait > 0 ? wait : 60) : [400, 401, 403, 404].includes(r.status) ? 3600 : 30) * 1000);
      throw new Error(r.status === 429 ? 'limit reached' : [401, 403].includes(r.status) ? 'the key was refused' : r.status === 402 ? 'needs credit' : r.status === 404 ? `model ${s.model} not found` : `error ${r.status}`);
    }
    let d;
    try { d = await r.json(); } catch { throw new Error('unreadable answer'); }
    const c = d.choices?.[0], text = String(c?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text) throw new Error(c?.finish_reason === 'length' ? 'ran out of room for the answer' : 'empty answer');
    return { text, model: d.model || s.model, tokens: d.usage?.total_tokens || 0, cut: c.finish_reason === 'length' };
  }
}
