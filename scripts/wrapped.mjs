#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { periodFor } from './periods.mjs';
import { buildReport } from './report.mjs';

const help = `Codex Wrapped • local, offline HTML story and JSON statistics
  node scripts/wrapped.mjs [--period daily|weekly|monthly|yearly|all-time]
                           [--date YYYY-MM-DD] [--timezone America/Chicago]
  node scripts/wrapped.mjs --year YYYY
  node scripts/wrapped.mjs --from YYYY-MM-DD [--to YYYY-MM-DD]

The default is the current calendar year in the system time zone. Weeks start
on Monday. Either range bound may be omitted. Both dates are inclusive.
--home DIR uses a Codex home instead of CODEX_HOME or ~/.codex.
--out DIR writes a new report under DIR (default ./codex-wrapped-reports).
Open the HTML file locally to play. No browser is opened automatically.`;

export function render(data) {
  const template = fs.readFileSync(new URL('../assets/template.html',import.meta.url),'utf8');
  const license = fs.readFileSync(new URL('../LICENSE',import.meta.url),'utf8');
  const json = JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  const marker = '/*__WRAPPED_DATA__*/null';
  if (template.split(marker).length !== 2) throw new Error('Missing data marker');
  const asset = file => fs.readFileSync(new URL('../assets/'+file,import.meta.url));
  const licenses = ['display','mono'].map(name => asset(name+'-OFL.txt').toString()).join('\n');
  return template.replace('__DISPLAY_FONT__', () => asset('display.ttf').toString('base64'))
    .replace('__MONO_FONT__', () => asset('mono.ttf').toString('base64'))
    .replace('<!--__FONTS__-->', () => '<script type="text/plain">'+licenses+'</script>')
    .replace('<!--__MIT__-->', () => '<!--\n'+license+'-->')
    .replace(marker, () => json);
}

// Resolve existing ancestors before creating directories. This also prevents
// writing through a symlink into an original session tree.
function canonical(target) {
  let dir = path.resolve(target);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(dir), ...rest); }
    catch (e) {
      if (e.code !== 'ENOENT' || dir === path.dirname(dir)) throw e;
      if (fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink()) throw e;
      rest.unshift(path.basename(dir));
      dir = path.dirname(dir);
    }
  }
}
function safeRoot(out, home) {
  const root = canonical(out);
  for (const source of new Set([home,process.env.CODEX_HOME,path.join(os.homedir(),'.codex')])) {
    if (!source) continue;
    for (const name of ['sessions','archived_sessions']) {
      const protectedDir = canonical(path.join(source,name)).toLowerCase();
      const lower = root.toLowerCase();
      if (lower === protectedDir || lower.startsWith(protectedDir+path.sep)) {
        throw new RangeError('Choose an output directory outside session history.');
      }
    }
  }
  return root;
}
export function save(data, out, home) {
  const root = safeRoot(out,home);
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  const base = 'codex-wrapped-'+data.period.slug;
  if (!/^[a-z0-9-]+$/.test(base)) throw new Error('Invalid slug');
  const html = render(data);
  let dir;
  for (let i=1; i<=10000; i++) {
    dir = path.join(root,base+(i===1?'':'-'+i));
    try { fs.mkdirSync(dir,{mode:0o700}); break; }
    catch (e) { if (e.code !== 'EEXIST' || i===10000) throw e; }
  }
  const options = {mode:0o600,flag:'wx'};
  const page = path.join(dir,base+'.html');
  const stats = path.join(dir,base+'.json');
  fs.writeFileSync(stats,JSON.stringify(data,null,2)+'\n',options);
  fs.writeFileSync(page,html,options);
  return {page,stats};
}

async function main() {
  const options = Object.fromEntries(['period','date','from','to','year','timezone','home','out']
    .map(k => [k,{type:'string'}]));
  options.help = {type:'boolean',short:'h'};
  options['no-open'] = {type:'boolean'};
  let args;
  try { args = parseArgs({options}).values; }
  catch { throw new RangeError('Invalid arguments. Use --help for supported flags.'); }
  if (args.help) return console.log(help);
  if (args.home === '' || args.out === '') throw new RangeError('Please provide a directory.');
  const period = periodFor(args);
  const home = path.resolve(args.home || process.env.CODEX_HOME || path.join(os.homedir(),'.codex'));
  const out = safeRoot(args.out || 'codex-wrapped-reports',home);
  const data = await buildReport(home,period);
  if (!data.coverage.scan.files) throw new RangeError('No local rollout files found. Check --home and access to the session folders.');
  if (!data.totals.sessions) throw new RangeError('No readable activity in this period. Check the dates, local logs and Node support for compressed files.');
  const {page,stats} = save(data,out,home);
  console.log(page+'\n'+stats);
  if (data.coverage.incomplete) console.error('Partial coverage. See the coverage section of the report.');
}

if (process.argv[1] && pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url) {
  main().catch(e => {
    console.error(e instanceof RangeError ? e.message : 'Could not complete the local report. Check input access, output permissions and runtime support.');
    process.exitCode = 1;
  });
}
