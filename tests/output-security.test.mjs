// Never point these probes at a real profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {save} from '../scripts/wrapped.mjs';
import {periodFor} from '../scripts/periods.mjs';

function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-output-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const home=path.join(root,'rollouts');
  fs.mkdirSync(path.join(home,'sessions'),{recursive:true});
  return {root,home,data:{period:periodFor({year:2026,timezone:'UTC'})}};
}

test('no report writes to Git checkouts, worktrees, bare stores, linked destinations or the skill',t=>{
  const {root,home,data}=setup(t);
  const repo=path.join(root,'repo');
  fs.mkdirSync(repo);
  const out=path.join(repo,'docs','saved');
  for (const type of ['dir','file','bare']) {
    const dot=path.join(repo,'.git');
    if(type==='dir') fs.mkdirSync(dot);
    if(type==='file') fs.writeFileSync(dot,'gitdir: ignored');
    if(type==='bare') for (const key of ['HEAD','objects','refs']) fs.mkdirSync(path.join(repo,key));
    assert.throws(()=>save(data,out,home),/outside any Git/);
    assert.equal(fs.existsSync(path.dirname(out)),false);
    if(type!=='bare')fs.rmSync(dot,{recursive:true});
  }
  const external=path.join(root,'external');
  fs.mkdirSync(external);
  fs.symlinkSync(external,path.join(root,'alias'));
  assert.throws(()=>save(data,path.join(root,'alias','out'),home),/direct output/);
  assert.deepEqual(fs.readdirSync(external),[]);
  assert.throws(()=>save(data,path.join(import.meta.dirname,'..','docs'),home),/outside the skill/);
  for (const slug of ['../../example','a/b','../x','x\nother']) {
    assert.throws(()=>save({period:{slug}},external,home),/Invalid slug/);
  }
});

test('exclusive output avoids a planted report folder and protects both files', t=>{
  const {root,home,data}=setup(t);
  const dest=path.join(root,'out');
  fs.mkdirSync(dest);
  fs.symlinkSync(home,path.join(dest,'codex-wrapped-2026'));
  const {page,stats}=save(data,dest,home);
  assert.equal(path.basename(path.dirname(stats)),'codex-wrapped-2026-2');
  assert.deepEqual(fs.readdirSync(home),['sessions']);
  for(const f of [page,stats,path.dirname(page)]) assert.equal(fs.statSync(f).mode&0o077,0);
});

test('shared output roots and inherited access grants fail before a report is created',t=>{
  const {root,home,data}=setup(t);
  const dest=path.join(root,'private');
  fs.mkdirSync(dest);
  fs.chmodSync(dest,0o770);
  assert.throws(()=>save(data,dest,home),/private output directory/);
  if(process.platform==='darwin'){
    fs.chmodSync(dest,0o700);
    const rule='everyone allow read,write,execute,file_inherit,directory_inherit';
    assert.equal(spawnSync('/bin/chmod',['+a',rule,dest]).status,0);
    assert.throws(()=>save(data,dest,home),/access rules/);
  }
  assert.deepEqual(fs.readdirSync(dest),[]);
});

test('installed command uses a private default and redacts user-supplied paths and errors', t=>{
  const {root,home}=setup(t);
  const name='EXAMPLE-PRIVATE-PATH';
  const dest=path.join(root,name);
  fs.mkdirSync(dest);
  const file=path.join(home,'sessions','one.jsonl');
  fs.writeFileSync(file,JSON.stringify({timestamp:'2026-01-01T00:00:00Z',type:'event_msg',
    payload:{type:'user_message',message:name}}));
  const run=(...args)=>spawnSync(process.execPath,[path.join(import.meta.dirname,'../scripts/wrapped.mjs'),
    '--year','2026','--timezone','UTC',...args],{
    env:{HOME:dest,CODEX_HOME:home},cwd:dest,encoding:'utf8'
  });
  fs.mkdirSync(path.join(dest,'.git'));
  const fail=run('--out',dest);
  assert.equal(fail.status,1);
  assert.doesNotMatch(fail.stderr+fail.stdout,/EXAMPLE-PRIVATE|\/Users\/|\/home\//);
  fs.rmdirSync(path.join(dest,'.git'));
  const ok=run();
  assert.equal(ok.status,0);
  assert.doesNotMatch(ok.stdout+ok.stderr,/EXAMPLE-PRIVATE|\/Users\/|\/home\//);
  for(const p of ok.stdout.trim().split('\n')){
    assert.match(p,/^codex-wrapped-2026\/codex-wrapped-2026\.(html|json)$/);
    assert.equal(fs.statSync(path.join(dest,'.local/share/codex-wrapped/reports',p)).mode&0o777,0o600);
  }
});

test('shared writable non-sticky output ancestors are unsafe, dangling archives do not block live data', t=>{
  const {root,home,data}=setup(t);
  const shared=path.join(root,'shared');
  fs.mkdirSync(shared);
  fs.chmodSync(shared,0o777);
  assert.throws(()=>save(data,path.join(shared,'nested'),home),/private output directory/);
  assert.deepEqual(fs.readdirSync(shared),[]);
  fs.symlinkSync(path.join(root,'missing'),path.join(home,'archived_sessions'));
  const result=save(data,path.join(root,'private'),home);
  assert.equal(fs.statSync(result.page).mode & 0o777,0o600);
});
