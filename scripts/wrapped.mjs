#!/usr/bin/env node
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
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
--out DIR writes a new report under DIR (default ~/.local/share/codex-wrapped/reports).
Open the HTML file locally to play. No browser is opened automatically.`;

export function render(data) {
  // An unexpected link in a package must not turn a local file into embedded
  // license text or base64 font data. Check before opening and again on the
  // descriptor that will be read, so a path replacement fails closed.
  const root = path.resolve(import.meta.dirname, '..');
  function bundled(name, encoding) {
    const file = path.join(root, name);
    const invalid = () => { throw new Error('Unsafe report asset.'); };
    if (fs.realpathSync.native(file) !== file) invalid();
    const expected = fs.lstatSync(file,{bigint:true});
    if (!expected.isFile() || expected.nlink !== 1n) invalid();
    const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK} = fs.constants;
    const fd = fs.openSync(file,O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      const actual = fs.fstatSync(fd,{bigint:true});
      if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino ||
          actual.nlink !== 1n || actual.size > 2_097_152n || fs.realpathSync.native(file) !== file) invalid();
      return fs.readFileSync(fd,encoding);
    } finally { fs.closeSync(fd); }
  }
  const template = bundled('assets/template.html','utf8').replace(/\r\n?/g, '\n');
  // Authorize the static player only. Session statistics stay in a separate,
  // non-executable JSON block and never contribute to the allowed script.
  const players = [...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (players.length !== 1) throw new Error('Invalid player template');
  const digest = createHash('sha256').update(players[0][1]).digest('base64');
  const license = bundled('LICENSE','utf8');
  const json = JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  const marker = '/*__WRAPPED_DATA__*/null';
  if (template.split(marker).length !== 2) throw new Error('Missing data marker');
  const asset = file => bundled('assets/'+file);
  const licenses = ['display','mono'].map(name => asset(name+'-OFL.txt').toString()).join('\n');
  if (/--!?>/.test(license) || /<\/script\b/i.test(licenses)) throw new Error('Invalid license text.');
  return template.replace('__PLAYER_HASH__', digest)
    .replace('__DISPLAY_FONT__', () => asset('display.ttf').toString('base64'))
    .replace('__MONO_FONT__', () => asset('mono.ttf').toString('base64'))
    .replace('<!--__FONTS__-->', () => '<script type="text/plain">'+licenses+'</script>')
    .replace('<!--__MIT__-->', () => '<!--\n'+license+'-->')
    .replace(marker, () => json);
}

// Only write to an ordinary local directory outside history, source and Git.
// Native aliases /tmp and /var are expected on macOS. Reject other redirects,
// including links that appear to point somewhere safe outside a checkout.
function canonical(target) {
  let dir = path.resolve(target);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest); }
    catch (e) {
      if (e.code !== 'ENOENT' || dir === path.dirname(dir)) throw e;
      if (fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink()) throw e;
      rest.unshift(path.basename(dir));
      dir = path.dirname(dir);
    }
  }
}
const fold = p => p.normalize('NFD').toLowerCase();
const contains = (dir,item) => fold(dir) === fold(item) || fold(item).startsWith(fold(dir)+path.sep);
// A macOS inherited access list can grant read/write despite mode 0700.
// Inspect only the directory itself. Never pass a session value, file name
// or inherited environment to the fixed, numeric, non-shell system command.
function checkAccess(dir) {
  if (process.platform !== 'darwin') return;
  const result = spawnSync('/bin/ls',['-ldne','.'],{
    cwd:dir, env:{LC_ALL:'C'}, encoding:'utf8', timeout:3000,
    stdio:['ignore','pipe','pipe']
  });
  if (result.status !== 0 || result.stderr || !/^d[^\n]* \.\n$/.test(result.stdout))
    throw new RangeError('Choose a private report folder without additional access rules.');
}
function safeRoot(out, home) {
  const root = canonical(out);
  for (const source of new Set([home,process.env.CODEX_HOME,path.join(os.homedir(),'.codex')])) {
    if (!source) continue;
    for (const name of ['sessions','archived_sessions']) {
      const history=path.join(source,name);
      let protectedDir;
      try { protectedDir=canonical(history); }
      catch (e) {
        // A dangling link cannot be read by the collector. It must not
        // prevent a report from a different, valid history directory.
        if (e.code!=='ENOENT' || !fs.lstatSync(history,{throwIfNoEntry:false})?.isSymbolicLink()) throw e;
        protectedDir=path.resolve(history);
      }
      if (contains(protectedDir,root) || contains(path.resolve(history),path.resolve(out)))
        throw new RangeError('Choose an output directory outside session history.');
    }
  }
  const requested = path.resolve(out);
  const direct = process.platform === 'darwin'
    ? requested.replace(/^\/(tmp|var|etc)(?=\/|$)/,'/private/$1') : requested;
  if (root !== direct || /[\x00-\x1f\x7f]/.test(root))
    throw new RangeError('Use a direct output directory without links or control characters.');
  const exists = file => fs.lstatSync(file,{throwIfNoEntry:false}) !== undefined;
  if (contains(path.dirname(import.meta.dirname),root))
    throw new RangeError('Keep private reports outside the skill directory.');
  for (let dir=root;;dir=path.dirname(dir)) {
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if (st && ((st.mode & 0o002) && !(st.mode & 0o1000)))
      throw new RangeError('Use a private output directory outside shared writable locations.');
    if (fold(path.basename(dir)) === '.git' || exists(path.join(dir,'.git')) ||
        (exists(path.join(dir,'HEAD')) && exists(path.join(dir,'objects')) && exists(path.join(dir,'refs'))))
      throw new RangeError('Choose a private directory outside any Git repository.');
    if (dir===path.dirname(dir)) break;
  }
  return root;
}

export function save(data, out, home) {
  const base = 'codex-wrapped-'+data.period.slug;
  if (!/^codex-wrapped-[a-z0-9-]{1,64}$/.test(base)) throw new Error('Invalid slug');
  const root = safeRoot(out,home);
  const html = render(data);
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  if (safeRoot(root,home)!==root) throw new Error('Output directory changed');
  checkAccess(root);
  const parent=fs.lstatSync(root);
  if (!parent.isDirectory() || parent.uid!==process.getuid() || (parent.mode & 0o022))
    throw new RangeError('Use a private output directory you own.');
  let dir;
  for (let i=1; i<=10000; i++) {
    dir = path.join(root,base+(i===1?'':'-'+i));
    try { fs.mkdirSync(dir,{mode:0o700}); break; }
    catch (e) { if (e.code !== 'EEXIST' || i===10000) throw e; }
  }
  const original=fs.lstatSync(dir,{bigint:true});
  checkAccess(dir);
  const {O_WRONLY,O_CREAT,O_EXCL,O_NOFOLLOW}=fs.constants;
  const flags=O_WRONLY|O_CREAT|O_EXCL|(process.platform==='darwin'?0x20000000:O_NOFOLLOW);
  function write(ext,content) {
    const st=fs.lstatSync(dir,{bigint:true});
    if (!st.isDirectory() || (st.mode & 0o077n) || original.dev!==st.dev ||
        original.ino!==st.ino || safeRoot(dir,home)!==dir) throw new Error('Unsafe output');
    const dest=path.join(dir,base+ext);
    const fd=fs.openSync(dest,flags,0o600);
    try {
      const file=fs.fstatSync(fd,{bigint:true});
      if (!file.isFile() || file.nlink!==1n || (file.mode & 0o077n) ||
          (process.platform==='linux' && fs.readlinkSync('/proc/self/fd/'+fd)!==dest) ||
          fs.realpathSync.native(dest)!==dest) throw new Error('Output path changed');
      fs.writeFileSync(fd,content);
    } finally { fs.closeSync(fd); }
    return dest;
  }
  const stats=write('.json',JSON.stringify(data,null,2)+'\n');
  const page=write('.html',html);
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
  const out = safeRoot(args.out || path.join(os.homedir(),'.local','share','codex-wrapped','reports'),home);
  const data = await buildReport(home,period);
  if (!data.coverage.scan.files) throw new RangeError('No local rollout files found. Check --home and access to the session folders.');
  if (!data.totals.sessions) throw new RangeError('No readable activity in this period. Check the dates, local logs and Node support for compressed files.');
  const {page,stats} = save(data,out,home);
  // Print only generated suffixes. Supplied path components may be sensitive.
  console.log(path.relative(out,page)+'\n'+path.relative(out,stats));
  if (data.coverage.incomplete) console.error('Partial coverage. See the coverage section of the report.');
}

if (import.meta.main ?? (process.argv[1] && process.argv[1]!=='-' &&
    pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url)) {
  main().catch(e => {
    console.error(e instanceof RangeError ? e.message : 'Could not complete the local report. Check input access, output permissions and runtime support.');
    process.exitCode = 1;
  });
}
