#!/usr/bin/env node
import { run } from '../src/cli.mjs';
run(process.argv.slice(2)).then((code) => { if (code !== null) process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });
