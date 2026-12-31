#!/usr/bin/env node
// Gives every new session and subagent the digest, so nobody starts from zero.
import fs from 'node:fs';
import { Store } from './store.mjs';
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  const store = new Store(process.env.CLAUDE_PROJECT_DIR ? undefined : input.cwd);
  if (fs.existsSync(store.dir) && store.cards().length) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name || 'SessionStart', additionalContext: `${store.brief()}\n\nMore: the stilnyk tools brief, find, check_file and add.` } }));
  }
} catch { /* the hook must never stop Claude from starting */ }
