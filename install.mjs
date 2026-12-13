#!/usr/bin/env node
// Run only from a trusted source. The manifest catches a mixed or damaged
// checkout. Its integrity depends on independently authenticating that source.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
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
const tests = ['accounting','collector','collector-security','output-security',
  'periods','player','pricing','render-security','report'].map(t=>'tests/'+t+'.test.mjs');
const sources=[...files,...tests,'tools/demo.mjs'];
const digest = data => createHash('sha256').update(data).digest('hex');
function read(name) {
  const file=path.join(source,name);
  if (fs.realpathSync.native(file)!==file) throw Error();
  const st=fs.lstatSync(file,{bigint:true});
  if (!st.isFile() || st.nlink!==1n || st.size>2097152n) throw Error();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const now=fs.fstatSync(fd,{bigint:true});
    if (!now.isFile() || now.nlink!==1n || now.dev!==st.dev || now.ino!==st.ino || st.size!==now.size)
      throw Error();
    const data=fs.readFileSync(fd);
    if (st.size!==BigInt(data.length)) throw Error();
    return data;
  } finally { fs.closeSync(fd); }
}
function validate() {
  const manifest=new Set(read('PUBLIC-SHA256SUMS').toString().trimEnd().split('\n'));
  const copy=new Map();
  for (const name of sources) {
    const data=read(name);
    if (!manifest.has(digest(data)+'  '+name)) throw Error();
    copy.set(name,data);
  }
  if (!copy.get('SKILL.md').toString().startsWith('---\nname: codex-wrapped\n')) throw Error();
  return copy;
}
// Owner-only mode bits alone do not suppress inherited macOS access rules.
function checkAccess(dir) {
  if (process.platform !== 'darwin') return;
  const result=spawnSync('/bin/ls',['-ldne','.'],{
    cwd:dir,env:{LC_ALL:'C'},encoding:'utf8',timeout:3000,
    stdio:['ignore','pipe','pipe']
  });
  if (result.status!==0 || result.stderr || !/^d[^\n]* \.\n$/.test(result.stdout)) throw Error();
}
function verify(copy) {
  // Never enumerate and execute arbitrary *.test.mjs files from a checkout.
  // Run the exact bytes being installed in a fresh tree with no inherited secrets.
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-install-'));
  try {
    const tempRoot=fs.realpathSync.native(temp);
    checkAccess(tempRoot);
    const clean=path.join(tempRoot,'package');
    for (const [name,data] of copy) {
      const file=path.join(clean,name);
      fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
      fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
    }
    const result=spawnSync(process.execPath,['--test',...tests],{
      cwd:clean,env:{HOME:tempRoot,CODEX_HOME:path.join(tempRoot,'empty'),TMPDIR:tempRoot,
        PATH:'/usr/bin:/bin',TZ:'UTC',LANG:'en_US.UTF-8'},stdio:'ignore',timeout:180000
    });
    if (result.status!==0) throw Error();
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}

function install(copy) {
  const home=fs.realpathSync.native(os.homedir());
  const root=path.join(home,'.agents','skills'), target=path.join(root,'codex-wrapped');
  const mkdir = dir=>fs.mkdirSync(dir,{mode:0o700});
  const ensure=dir=>{
    const st=fs.lstatSync(dir);
    if (!st.isDirectory() || fs.realpathSync.native(dir)!==dir ||
      (st.mode & 0o022) || st.uid!==process.getuid()) throw Error();
  };
  for (const dir of [path.dirname(root),root]) {
    if (!fs.lstatSync(dir,{throwIfNoEntry:false})) mkdir(dir);
    ensure(dir);
    checkAccess(dir);
  }
  if (fs.lstatSync(target,{throwIfNoEntry:false})) {
    console.error('Existing installation left untouched.');
    process.exitCode=1;
    return;
  }
  mkdir(target);
  ensure(target);
  checkAccess(target);
  for (const dir of ['agents','scripts','assets']) mkdir(path.join(target,dir));
  // Make the entry point visible last. Never recursively remove a changed path.
  for (const name of [...files.slice(1),files[0]]) {
    const dest=path.join(target,name);
    ensure(path.dirname(dest));
    const {O_WRONLY,O_CREAT,O_EXCL,O_NOFOLLOW}=fs.constants;
    const fd=fs.openSync(dest,O_WRONLY|O_CREAT|O_EXCL|(process.platform==='darwin'?0x20000000:O_NOFOLLOW),0o600);
    try {
      if (fs.realpathSync.native(dest)!==dest ||
          (process.platform==='linux' && fs.readlinkSync('/proc/self/fd/'+fd)!==dest)) throw Error();
      fs.writeFileSync(fd,copy.get(name));
    } finally { fs.closeSync(fd); }
    if (!fs.readFileSync(dest).equals(copy.get(name))) throw Error();
  }
  console.log('Installed and verified '+files.length+' files in ~/.agents/skills/codex-wrapped');
}
if (process.argv.length!==2 || +process.versions.node.split('.')[0]<24 ||
    !['linux','darwin'].includes(process.platform)) {
  console.error('Run node install.mjs on macOS or Linux with Node.js 24 or later.');
  process.exitCode=1;
} else {
  try {
    const checked=validate();
    verify(checked);
    install(checked);
  } catch {
    console.error('Installation stopped. Check the source, checksums, tests and destination. Inspect any partial installation before retrying.');
    process.exitCode=1;
  }
}
