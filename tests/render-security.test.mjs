// Made-up sentinels only. Never run these checks on a user's session directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { periodFor } from '../scripts/periods.mjs';
import { buildReport } from '../scripts/report.mjs';
import { estimate } from '../scripts/pricing.mjs';
import { render } from '../scripts/wrapped.mjs';
import { demoHTML } from '../tools/demo.mjs';

const period = periodFor({year:2026,timezone:'UTC'});
const start = Date.parse('2026-02-01T12:00:00Z');
const marker = 'FICTIONAL-PRIVATE-MARKER';
const markup = '"></script><img data-canary="inert"><script>' + marker + '</script>';

async function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-security-'));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const dir = path.join(home,'archived_sessions');
  fs.mkdirSync(dir);
  const project = '/example/'+marker+'/client';
  const sample = {
    id:marker, user:marker+'@example.invalid', prompt:markup, cwd:project,
    env:{EXAMPLE_PASSWORD:marker}, headers:{Authorization:'Bearer '+marker}
  };
  const rows = [
    ['session_meta',{...sample,source:marker,originator:marker}],
    ['turn_context',{...sample,turn_id:marker,model:'gpt-5-'+marker,effort:markup}],
    ['event_msg',{type:'user_message',message:JSON.stringify(sample)}],
    ['response_item',{type:'function_call',name:'mcp__'+marker+'__read',arguments:JSON.stringify(sample)}],
    ['event_msg',{type:'skill_invoked',skill_name:marker}],
    ['token_usage_record',{model:marker,response_id:markup,usage:{
      input_tokens:40,output_tokens:11,cached_input_tokens:5,reasoning_output_tokens:1,
      private_note:sample,constructor:sample
    }}]
  ];
  const log=rows.map(([type,payload],i)=>JSON.stringify({
    timestamp:new Date(start+i*1000).toISOString(),type,payload,['__proto__']:sample
  })).join('\n');
  const file=path.join(dir,marker+'.jsonl');
  fs.writeFileSync(file,log);
  const data=await buildReport(home,period);
  assert.equal(fs.readFileSync(file,'utf8'),log);
  return data;
}

function checkedPlayer(html) {
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length,1);
  const body=scripts[0][1];
  const hash=createHash('sha256').update(body).digest('base64');
  const csp=html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1].split('; ');
  for(const rule of ["default-src 'none'","connect-src 'none'","base-uri 'none'","form-action 'none'",
    "script-src 'sha256-"+hash+"'","script-src-attr 'none'"]) assert.ok(csp.includes(rule));
  assert.ok(!/\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|eval|import)\s*\(/.test(body));
  return body;
}

test('private session labels and fake credentials stay out of JSON, HTML and canvas text',async t=>{
  const data=await fixture(t);
  assert.equal(data.totals.mcpCalls,1);
  assert.equal(data.totals.skillActivations,1);
  assert.equal(data.projects[0].name,'Project 1');
  assert.equal(data.models[0].name,'Other model');
  assert.equal(data.reasoning[0].name,'Unavailable');
  assert.equal(data.value.usd,null);
  const html=render(data);
  const js=checkedPlayer(html);
  const painted=[];
  const context=new Proxy({measureText:v=>({width:v.length*10}),fillText:v=>painted.push(v)},
    {get:(o,k)=>o[k]??(()=>{})});
  const card=vm.runInNewContext(js.split('const Player =')[0].replace('mount(el) {','draw, mount(el) {')+'\nCard',{
    document:{getElementById:()=>({textContent:JSON.stringify(data)}),fonts:{load:async()=>{}},
      createElement:()=>({getContext:()=>context})},
    window:{matchMedia:()=>({matches:true})},URLSearchParams,location:{search:''}
  });
  await card.draw();
  assert.ok(painted.includes('Other model'));
  assert.ok(painted.includes('Unavailable'));
  assert.ok(!/Project 1|Skill 1|Integration 1|example\.invalid|data-canary/.test(painted.join(' ')));
  for (const text of [JSON.stringify(data),html,painted.join(' ')]) {
    assert.equal(text.includes(marker),false);
    assert.equal(text.includes('EXAMPLE_PASSWORD'),false);
    assert.equal(text.includes('/example/'),false);
    assert.equal(text.includes('data-canary'),false);
  }
});

test('HTML keeps values inert and allows only the static player in local and demo reports',async t=>{
  const data=await fixture(t);
  const player=checkedPlayer(render(data));
  const demo=await demoHTML();
  assert.equal(checkedPlayer(demo)===player,true);
  assert.equal(demo.includes(marker),false);
  assert.ok(demo.includes('"synthetic":true'));
  // Exercise the encoder independently in case a later field escapes the allowlist.
  data.period={...data.period,label:markup};
  data.usage.status.input=markup;
  data.value.asOf=markup;
  data.personality.colors[0]=markup;
  data.personality.legend[0].letter=markup;
  const html=render(data);
  assert.equal(checkedPlayer(html)===player,true);
  const raw=html.match(/id="wrapped-data" type="application\/json">([^<]*)<\/script>/)[1];
  assert.equal(JSON.parse(raw).period.label,markup);
  const slides=vm.runInNewContext(player.split('const Player =')[0]+'\nS.map(s=>s.html()).join("")',{
    document:{getElementById:()=>({textContent:raw})},window:{matchMedia:()=>({matches:true})},
    URLSearchParams,location:{search:''}
  });
  assert.equal(slides.includes('<img data-canary'),false);
  assert.equal(slides.includes('<script>'),false);
  assert.ok(slides.includes('&lt;img data-canary'));
});

test('unsafe per-record and combined token counts cannot stop a recap or corrupt other groups',async()=>{
  const cap=Number.MAX_SAFE_INTEGER;
  const data=await buildReport(null,period,async(_,visit)=>{
    const tokens=[[10,5],[cap,10],[cap,0],[2,1]].map(([input,output],i)=>({
      type:'token_usage',ts:start+1000*i,project:marker,model:'gpt-5',effort:'low',
      info:{response_id:'r'+i,usage:{input_tokens:input,cached_input_tokens:0,output_tokens:output}}
    }));
    await visit({events:[],tokens});
    return {quality:{files:1,privateDetail:marker}};
  });
  assert.equal(data.coverage.incomplete,true);
  assert.equal(data.coverage.scan.suppressedTokenRows,2);
  assert.ok(data.coverage.scan.accountingWarnings>=2);
  assert.equal(data.usage.records,2);
  assert.equal(data.value.pricedEvents,2);
  assert.equal(data.value.status,'partial');
  for(const group of [data.usage,data.models[0],data.reasoning[0]]) assert.equal(group.tokens.total,18);
  assert.equal(data.projects[0].tokens,18);
  assert.equal(JSON.stringify(data).includes(marker),false);
  assert.equal(estimate([{model:'gpt-5',input:cap,output:10,cached:0}]).usd,null);
});

test('demo generation refuses linked source assets and linked output paths',
  {skip:process.platform==='win32'}, t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-demo-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    for(const dir of ['scripts','assets','tools']) fs.mkdirSync(path.join(root,dir));
    const resources=['tools/demo.mjs','LICENSE','assets/template.html',
      ...['display','mono'].flatMap(name=>['assets/'+name+'-OFL.txt','assets/'+name+'.ttf']),
      ...['wrapped','collector','accounting','report','pricing','periods'].map(name=>'scripts/'+name+'.mjs')];
    for (const name of resources) fs.copyFileSync(new URL('../'+name,import.meta.url),path.join(root,name));
    const docs=path.join(root,'docs'), dest=path.join(docs,'index.html');
    const other=path.join(root,'other');
    const sentinel=path.join(other,'index.html');
    fs.mkdirSync(other);
    fs.writeFileSync(sentinel,marker);
    const run=(...args)=>spawnSync(process.execPath,['tools/demo.mjs',...args],{
      cwd:root,env:{...process.env,HOME:root,CODEX_HOME:other},encoding:'utf8'
    });
    fs.symlinkSync(other,docs);
    assert.match(run().stderr,/Unsafe demo directory/);
    fs.unlinkSync(docs);
    fs.mkdirSync(docs);
    for (const link of [fs.symlinkSync,fs.linkSync]) {
      link(sentinel,dest);
      assert.match(run().stderr,/Unsafe demo destination/);
      assert.match(run('--check').stderr,/Unsafe demo destination/);
      fs.unlinkSync(dest);
    }
    for (const [name,link] of [['assets/display.ttf',fs.symlinkSync],['LICENSE',fs.linkSync]]) {
      const file=path.join(root,name);
      fs.renameSync(file,file+'.original');
      link(sentinel,file);
      assert.match(run().stderr,/Unsafe report asset/);
      assert.equal(fs.existsSync(dest),false);
      fs.unlinkSync(file);
      fs.renameSync(file+'.original',file);
    }
    const assets=path.join(root,'assets');
    fs.renameSync(assets,assets+'.original');
    fs.symlinkSync(assets+'.original',assets);
    assert.match(run().stderr,/Unsafe report asset/);
    assert.equal(fs.existsSync(dest),false);
    fs.unlinkSync(assets);
    fs.renameSync(assets+'.original',assets);
    assert.equal(fs.readFileSync(sentinel,'utf8'),marker);
    assert.equal(run().status,0);
    assert.equal(run('--check').status,0);
    assert.equal(fs.readFileSync(dest,'utf8').includes(marker),false);
  });
