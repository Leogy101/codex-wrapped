import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildReport } from '../scripts/report.mjs';
import { periodFor } from '../scripts/periods.mjs';
import { save, render } from '../scripts/wrapped.mjs';

const sentinel = 'SENSITIVE-CANARY-EXAMPLE';
const privateValue = sentinel + '</script><script>throw Error("private")</script>';
const count = n => ({input_tokens:n*100,cached_input_tokens:n*60,output_tokens:n*40,
  reasoning_output_tokens:n*10,total_tokens:n*140});
const row = (ms,type,payload) => ({timestamp:new Date(Date.UTC(2026,0,1)+ms).toISOString(),type,payload});
const usage = (ms,n) => row(ms,'event_msg',{type:'token_count',info:{total_token_usage:count(n)}});
const period = periodFor({period:'daily',date:'2026-01-01',timezone:'UTC'});
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-offline-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const put=(name,rows)=>{
    const file=path.join(home,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    return file;
  };
  const rows = [
    row(-8000,'session_meta',{id:privateValue,cwd:privateValue,originator:'Codex Desktop'}),
    row(-7000,'turn_context',{model:'gpt-5',effort:'high',turn_id:'a'}),
    usage(-5000,10),
    row(0,'turn_context',{model:'gpt-5',effort:'medium',turn_id:'b'}),
    row(120,'event_msg',{type:'user_message',message:privateValue}),
    row(200,'response_item',{type:'function_call',name:'mcp__'+sentinel+'__read',arguments:privateValue,call_id:privateValue}),
    row(250,'response_item',{type:'function_call',name:privateValue,arguments:privateValue,call_id:'c2'}),
    row(400,'event_msg',{type:'skill_invoked',skill_name:privateValue}),
    row(450,'compacted',{message:privateValue}),usage(1000,11),usage(1500,11),
    row(120000,'event_msg',{type:'task_complete',message:privateValue}),
    usage(86400000,15)
  ];
  const original=put('sessions/2025/12/31/source.jsonl',rows);
  put('archived_sessions/dup.jsonl',rows);
  put('archived_sessions/cli.jsonl',[
    row(60000,'session_meta',{id:'two',source:'cli',cwd:'path/'+sentinel}),
    row(70000,'turn_context',{turn_id:'c',effort:privateValue,model:privateValue}),
    row(180000,'event_msg',{type:'task_complete',output:privateValue}),
    row(880000,'event_msg',{type:'task_complete'})
  ]);
  return {home,original};
}

test('range filtering preserves the earlier counter baseline and merges overlapping activity', async t=>{
  const {home}=fixture(t);
  const d=await buildReport(home,period);
  assert.equal(d.totals.sessions,2);
  assert.equal(d.totals.active,1);
  assert.equal(d.totals.archived,1);
  assert.equal(d.totals.toolCalls,2);
  assert.equal(d.totals.skillActivations,1);
  assert.equal(d.totals.projects,2);
  assert.equal(d.totals.compactions,1);
  assert.equal(d.totals.mcpCalls,1);
  assert.equal(d.usage.records,1);
  assert.deepEqual(d.usage.tokens,{input:100,cached:60,write:null,output:40,reasoning:10,total:140});
  assert.equal(d.value.status,'partial');
  assert.equal(d.duration.sumSeconds,940);
  assert.equal(d.duration.estimatedActiveSeconds,180);
  assert.equal(d.duration.longestSeconds,820);
  assert.equal(d.models.find(m=>m.name==='gpt-5').tokens.total,140);
  assert.equal(d.reasoning.find(e=>e.name==='medium').turns,1);
  assert.equal(d.reasoning.find(e=>e.name==='Unavailable').turns,1);
  assert.equal(d.coverage.scan.duplicates,1);
  assert.equal(d.coverage.firstDay,'2026-01-01');
});

test('all emitted data, slide text and card text use only safe statistics', async t=>{
  const {home}=fixture(t);
  const data=await buildReport(home,period);
  const html=render(data);
  assert.doesNotMatch(html, /SENSITIVE-CANARY|claude|anthropic|spotify|__AIS|fonts\.googleapis|fetch\(|XMLHttpRequest|Math\.random\(/i);
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(html.includes('Copyright (c) 2026 Nate Herk'));
  assert.ok(html.includes('SIL Open Font License'));
  const raw=html.match(/id="wrapped-data" type="application\/json">([^<]*)<\/script>/)[1];
  assert.deepEqual(JSON.parse(raw),data);
  const js=html.split('<script>')[1].split('</script>')[0];
  new vm.Script(js);
  const text=[];
  const canvas={getContext:()=>new Proxy({
    measureText:v=>({width:v.length*20}),fillText:v=>text.push(v)
  },{get:(o,k)=>o[k] || (()=>{})})};
  const context={
    document:{getElementById:()=>({textContent:raw}),createElement:()=>canvas,fonts:{load:async()=>{}}},
    window:{matchMedia:()=>({matches:false})},URLSearchParams,location:{search:''}
  };
  const script=js.split('const Player =')[0].replace('mount(el) {','draw, mount(el) {');
  const {slides,card}=vm.runInNewContext(script+'\n({slides:S.map(s=>s.html()),card:Card})',context);
  assert.ok(slides.length>=20);
  assert.doesNotMatch(slides.join(''), /NaN|undefined|\[object Object\]|SENSITIVE-CANARY/);
  await card.draw();
  assert.equal(canvas.width,1080);
  assert.equal(canvas.height,1920);
  assert.doesNotMatch(text.join(' '),/Project |Integration |Skill |SENSITIVE-CANARY|\$[0-9]/);
  assert.ok(text.includes('gpt-5'));
});

test('CLI output is byte-stable across repeated runs, with no mutation of source history', async t=>{
  const {home,original}=fixture(t);
  const before=fs.readFileSync(original);
  const mtime=fs.statSync(original).mtimeMs;
  const run=()=>execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/wrapped.mjs',import.meta.url)),
    '--period','daily','--date','2026-01-01','--timezone','UTC','--out',path.join(home,'out'),'--no-open'],
    {encoding:'utf8',env:{...process.env,CODEX_HOME:home},stdio:['ignore','pipe','pipe']}).trim().split('\n').map(p=>path.join(home,'out',p));
  const a=run(), b=run();
  assert.notEqual(a[0],b[0]);
  for (const i of [0,1]) {
    assert.deepEqual(fs.readFileSync(a[i]),fs.readFileSync(b[i]));
    assert.ok(!fs.readFileSync(a[i],'utf8').includes(sentinel));
    if (process.platform!=='win32') assert.equal(fs.statSync(a[i]).mode&0o077,0);
  }
  assert.deepEqual(fs.readFileSync(original),before);
  assert.equal(fs.statSync(original).mtimeMs,mtime);
});

test('refuses direct and symlinked output under either session tree', async t=>{
  const {home}=fixture(t);
  const data=await buildReport(home,period);
  for (const name of ['sessions','archived_sessions']) {
    const direct=path.join(home,name);
    assert.throws(()=>save(data,path.join(direct,'new'),home),/outside session history/);
    assert.ok(!fs.existsSync(path.join(direct,'new')));
    if (process.platform!=='win32') {
      const link=path.join(home,'alias-'+name);
      fs.symlinkSync(direct,link);
      assert.throws(()=>save(data,path.join(link,'nested','out'),home),/outside session history/);
    }
  }
});

test('missing telemetry is unavailable and retains no token or cost placeholders',async t=>{
  const {home}=fixture(t);
  fs.rmSync(path.join(home,'sessions'),{recursive:true});
  fs.unlinkSync(path.join(home,'archived_sessions','dup.jsonl'));
  const d=await buildReport(home,period);
  assert.equal(d.usage.status.total,'unavailable');
  assert.equal(d.usage.tokens.total,null);
  assert.equal(d.value.usd,null);
  assert.equal(d.value.status,'unavailable');
  assert.equal(d.clock.peakHour,null);
  assert.equal(d.totals.prompts,0);
  assert.doesNotMatch(render(d),/SENSITIVE-CANARY/);
});

test('legacy id-less contexts distinguish identical last-only samples from a same-turn rebroadcast',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-turn-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  fs.mkdirSync(path.join(home,'sessions'));
  const sample=ms=>row(ms,'event_msg',{type:'token_count',info:{last_token_usage:count(1)}});
  const rows=[row(0,'session_meta',{id:'thread',source:'cli'}),
    row(1,'turn_context',{model:'gpt-5',effort:'low'}),sample(2),sample(3),
    row(4,'turn_context',{model:'gpt-5',effort:'high'}),sample(5)];
  fs.writeFileSync(path.join(home,'sessions','legacy.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n'));
  const report=await buildReport(home,period);
  assert.equal(report.usage.records,2);
  assert.equal(report.usage.tokens.total,280);
  assert.deepEqual(report.reasoning.map(e=>e.tokens.total),[140,140]);
});
