#!/usr/bin/env node
// Fresh installations only. A failed test or an existing target stops the copy.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('.',import.meta.url));
const files = [
  'SKILL.md','agents/openai.yaml','LICENSE',
  'scripts/collector.mjs','scripts/periods.mjs','scripts/report.mjs',
  'scripts/accounting.mjs','scripts/pricing.mjs','scripts/wrapped.mjs',
  'assets/template.html','assets/display.ttf','assets/mono.ttf',
  'assets/display-OFL.txt','assets/mono-OFL.txt'
];
const args = process.argv.slice(2);
if (args.length || +process.versions.node.split('.')[0] < 24) {
  console.error('Run node install.mjs with Node.js 24 or later.');
  process.exit(1);
}
const tests = fs.readdirSync(path.join(source,'tests')).filter(f=>f.endsWith('.test.mjs')).sort();
if (!tests.length || spawnSync(process.execPath,['--test',...tests.map(f=>'tests/'+f)],
  {cwd:source,stdio:'inherit'}).status !== 0) process.exit(1);
const copy = new Map(files.map(f=>[f,fs.readFileSync(path.join(source,f))]));
if (!copy.get('SKILL.md').toString().startsWith('---\nname: codex-wrapped\n')) throw Error('Invalid skill metadata');
const root = path.join(os.homedir(),'.agents','skills');
const target = path.join(root,'codex-wrapped');
const created = [];
try {
  for (const dir of [path.dirname(root),root]) {
    const st = fs.lstatSync(dir,{throwIfNoEntry:false});
    if (st && !st.isDirectory()) throw Error('The skills folder or its parent is a link or non-directory.');
    if (!st) fs.mkdirSync(dir,{mode:0o700});
  }
  fs.mkdirSync(target,{mode:0o700});
  created.push(target);
  for (const dir of ['agents','scripts','assets']) {
    const dest=path.join(target,dir);
    fs.mkdirSync(dest,{mode:0o700});
    created.push(dest);
  }
  // Publish the entry point last so discovery cannot see a partial install.
  for (const name of [...files.slice(1),files[0]]) {
    const dest=path.join(target,name);
    fs.writeFileSync(dest,copy.get(name),{flag:'wx',mode:0o600});
    created.push(dest);
    if (!fs.readFileSync(dest).equals(copy.get(name))) throw Error('Verification failed');
  }
  console.log('Installed and verified '+files.length+' files in '+target);
} catch (e) {
  for (const p of created.reverse()) {
    try { if (fs.lstatSync(p).isDirectory()) fs.rmdirSync(p); else fs.unlinkSync(p); }
    catch { /* Leave unexpected files intact. */ }
  }
  console.error(e.code==='EEXIST' ? 'Existing installation left untouched.' :
    'Installation failed. '+(e.code || e.message));
  process.exitCode=1;
}
