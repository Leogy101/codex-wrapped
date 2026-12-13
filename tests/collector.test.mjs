import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { collect } from '../scripts/collector.mjs';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-collector-test-'));
  t.after(() => fs.rmSync(home, {recursive:true, force:true}));
  function put(name, rows) {
    const p = path.join(home,name);
    fs.mkdirSync(path.dirname(p), {recursive:true});
    const body = rows.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n');
    fs.writeFileSync(p, name.endsWith('.zst') ? zlib.zstdCompressSync(body) : body);
    return p;
  }
  return {home,put};
}
const ts = n => new Date(Date.UTC(2026,1,1,12,0,n)).toISOString();
const rec = (n,type,payload) => ({timestamp:ts(n),type,payload});
const meta = (id,extra={}) => rec(0,'session_meta',{id,source:'cli',cwd:'/workspace',...extra});
const item = (n,type,fields) => rec(n,'response_item',{type,...fields});
const evt = (n,type,fields) => rec(n,'event_msg',{type,...fields});
const done = (n,type,fields) => evt(n,'item_completed',{item:{type,...fields}});
const events = (s,k) => s.events.filter(x => x.type === k);

test('Desktop, nested calls, MCP namespaces, usage records and client mirrors', async t => {
  const {home,put} = fixture(t);
  const secret = 'private prompt or tool output sentinel';
  const usage = {input_tokens:33,input_tokens_details:{cached_tokens:11},output_tokens:8,
    output_tokens_details:{reasoning_tokens:3},total_tokens:41};
  const p = put('sessions/2026/02/01/a.jsonl',[
    meta('a',{source:'vscode',originator:'Codex Desktop',base_instructions:secret}),
    evt(1,'task_started',{turn_id:'t'}),
    item(2,'message',{role:'user',content:[{text:'<environment_context>private</environment_context>'}]}),
    rec(3,'turn_context',{turn_id:'t',model:'gpt-5',effort:'high',cwd:'/new'}),
    item(4,'message',{role:'user',content:[{text:secret}]}),
    done(4,'UserMessage',{id:'message',content:[{text:secret}]}),
    item(5,'custom_tool_call',{name:'exec',input:secret,call_id:'outer'}),
    done(6,'CommandExecution',{id:'nested',command:secret}),
    item(6,'function_call',{name:'find',namespace:'mcp__docs',call_id:'docs',arguments:secret}),
    done(7,'McpToolCall',{server:'docs',tool:'find',id:'docs',result:secret}),
    done(8,'McpToolCall',{server:'extra',tool:'new',id:'extra'}),
    item(9,'function_call_output',{call_id:'docs',output:secret}),
    rec(10,'token_usage_record',{thread_id:'a',response_id:'r',turn_id:'t',model:'gpt-5',
      usage,thread_token_usage:usage,turn_token_usage:usage,secret}),
    evt(10,'token_count',{info:{model_context_window:123,total_token_usage:usage,last_token_usage:usage,secret}}),
    rec(11,'compacted',{replacement_history:[secret]}),
    done(12,'ContextCompaction',{id:'comp'}),
    evt(13,'task_complete',{last_agent_message:secret}),
  ]);
  const before = fs.statSync(p);
  const one = await collect(home);
  const two = await collect(home);
  assert.deepEqual(one,two);
  assert.equal(fs.statSync(p).mtimeMs,before.mtimeMs);
  assert.ok(!JSON.stringify(one).includes(secret));
  const [s] = one.sessions;
  assert.equal(s.source,'Desktop');
  assert.equal(s.archived,false);
  assert.equal(events(s,'prompt').length,1);
  assert.equal(events(s,'turn').length,1);
  assert.equal(events(s,'turn')[0].model,'gpt-5');
  assert.equal(events(s,'turn')[0].effort,'high');
  assert.equal(events(s,'tool').length,4);
  assert.deepEqual(events(s,'tool').map(x => x.server).filter(Boolean),['docs','extra']);
  assert.equal(events(s,'compaction').length,1);
  assert.equal(s.events.at(-1).ts,Date.parse(ts(13)));
  assert.deepEqual(s.tokens.map(x => x.type),['token_usage','token_count']);
  assert.equal(s.tokens[0].project,'/new');
  assert.equal(s.tokens[0].info.usage.cached_input_tokens,11);
  assert.equal(s.tokens[0].info.usage.reasoning_output_tokens,3);
  assert.equal(s.tokens[1].info.model_context_window,123);
});

test('archived CLI with structured skill envelopes, named MCP tools, begin/end mirrors', async t => {
  const {home,put} = fixture(t);
  put('archived_sessions/x.jsonl',[
    meta('x',{source:'exec'}),
    rec(1,'turn_context',{turn_id:'t',collaboration_mode:{settings:{model:'gpt-5-mini',reasoning_effort:'low'}}}),
    item(2,'message',{role:'user',content:[{text:'I wrote $example and SKILL.md in the prompt.'}]}),
    item(3,'message',{role:'user',content:[{text:'<skill>\n<name>example</name>\n<path>/skills/example/SKILL.md</path>\nsecret\n</skill>'}]}),
    evt(4,'skill_invoked',{skill_name:'example'}),
    item(5,'function_call',{name:'skills__read',call_id:'r',arguments:'{"package":"other"}'}),
    item(6,'function_call',{name:'mcp__calendar__read',call_id:'c'}),
    evt(7,'mcp_tool_call_begin',{call_id:'c',invocation:{server:'calendar',tool:'read'}}),
    evt(8,'mcp_tool_call_end',{call_id:'c'}),
    evt(9,'exec_command_begin',{call_id:'cmd'}),
    evt(10,'exec_command_end',{call_id:'cmd'}),
    evt(11,'context_compacted'),
  ]);
  const {sessions:[s]} = await collect(home);
  assert.equal(s.archived,true);
  assert.equal(s.source,'CLI');
  assert.equal(events(s,'turn')[0].effort,'low');
  assert.equal(events(s,'prompt').length,1);
  assert.deepEqual(events(s,'skill').map(e => e.name),['example','other']);
  assert.deepEqual(events(s,'tool').map(e => e.name),['skills__read','mcp__calendar__read','exec_command']);
  assert.equal(events(s,'tool')[1].server,'calendar');
  assert.equal(events(s,'compaction').length,1);
});

test('resolve duplicates by ID, favor longer snapshots and visit parents before children', async t => {
  const {home,put} = fixture(t);
  const parent = [meta('p'),rec(1,'turn_context',{turn_id:'old'}),evt(2,'user_message')];
  put('sessions/z.jsonl',parent);
  put('archived_sessions/b.jsonl',[...parent,evt(3,'task_complete')]);
  put('sessions/a.jsonl',[
    meta('child',{source:{subagent:{}},forked_from_id:'p',subagent_history_start_ordinal:4}),
    ...parent, rec(5,'turn_context',{turn_id:'new'}),evt(6,'user_message'),
    rec(7,'token_usage_record',{thread_id:'child',turn_id:'new',usage:{input_tokens:5}}),
  ]);
  put('sessions/c.jsonl',[meta('fork',{forked_from_id:'p'}),...parent,
    rec(3,'turn_context',{turn_id:'later'}),evt(4,'user_message')]);
  const seen = [];
  const {sessions,quality} = await collect(home,s => seen.push(s));
  assert.deepEqual(sessions,[]);
  assert.deepEqual(seen.map(x => x.id),['p','child','fork']);
  assert.ok(seen[0].archived);
  assert.equal(quality.duplicates,1);
  assert.ok(quality.inherited >= 4);
  assert.equal(seen[1].source,'Subagent');
  assert.equal(seen[1].tokens[0].session,'child');
  assert.equal(seen[1].tokens[0].fork,'p');
  for (const s of seen) {
    assert.equal(events(s,'prompt').length,1);
    assert.equal(events(s,'turn').length,1);
  }
});

test('native zstd, malformed records, partial live tail, split UTF-8 and symlinks', {
  skip:!zlib.createZstdDecompress
}, async t => {
  const {home,put} = fixture(t);
  const head = meta('z',{source:'desktop',base_instructions:'x'.repeat(150000)+'🎵'});
  const rows = [head,evt(1,'user_message')];
  put('archived_sessions/a.jsonl.zst',rows);
  put('sessions/l.jsonl',[meta('l'),'not-json',evt(2,'user_message'),'{"timestamp":']);
  const outside = put('private.jsonl',[meta('other')]);
  fs.symlinkSync(outside,path.join(home,'sessions/link.jsonl'));
  fs.symlinkSync(home,path.join(home,'sessions/cycle'));
  fs.writeFileSync(path.join(home,'sessions/bad.jsonl.zst'),'bad data');
  const {sessions,quality} = await collect(home);
  assert.deepEqual(sessions.map(x => x.id),['z','l']);
  assert.equal(quality.compressed,2);
  assert.equal(quality.unreadable,1);
  assert.equal(quality.malformed,2);
  assert.equal(quality.symlinks,2);
  assert.ok(sessions.every(x => events(x,'prompt').length === 1));
});

test('limit oversized records without losing the next event', async t => {
  const {home,put} = fixture(t);
  put('sessions/big.jsonl',[meta('b'),'x'.repeat(16*1024*1024+1),evt(1,'user_message')]);
  const {sessions:[s],quality} = await collect(home);
  assert.equal(quality.oversized,1);
  assert.equal(events(s,'prompt').length,1);
});

test('missing roots and empty history are valid', async t => {
  const {home} = fixture(t);
  const {sessions,quality} = await collect(home);
  assert.deepEqual(sessions,[]);
  assert.equal(quality.unreadable,0);
  assert.equal(quality.files,0);
});

test('mixed generations of turn records do not reuse stale effort or count starts twice', async t => {
  const {home,put} = fixture(t);
  put('sessions/a.jsonl',[
    meta('a'),evt(1,'task_started'),rec(2,'turn_context',{turn_id:'a',model:'gpt-5',effort:'high'}),
    evt(3,'user_message'),rec(4,'turn_context',{model:'gpt-5-mini'}),evt(5,'user_message'),
    evt(6,'task_started',{turn_id:'c'}),rec(7,'turn_context',{model:'gpt-5',effort:'low'}),
    item(8,'message',{role:'developer',content:[{text:'<skill><name>skill-a</name><path>/folder/SKILL.md</path></skill>'}]}),
  ]);
  const {sessions:[s]} = await collect(home);
  assert.deepEqual(events(s,'turn').map(x => [x.turn,x.effort]),[['a','high'],[null,null],['c','low']]);
  assert.equal(events(s,'prompt').length,2);
  assert.equal(events(s,'skill').length,1);
});

test('measure explicit skill reads only, once per skill and turn', async t => {
  const {home,put} = fixture(t);
  const cmd = (id,script,status=0) => done(6,'CommandExecution',
    {id,exit_code:status,command:['/bin/zsh','-lc',script]});
  put('sessions/a.jsonl',[
    meta('a',{source:'vscode',originator:'codex-app'}),
    evt(1,'task_started'),rec(2,'turn_context',{model:'gpt-5'}),
    done(3,'DynamicToolCall',{id:'one',namespace:'integration',tool:'skills_read',arguments:{name:'skill-one'}}),
    done(4,'DynamicToolCall',{id:'two',namespace:'skills',tool:'read',arguments:{package:'skill-two'}}),
    item(5,'function_call',{call_id:'three',name:'skills__read',arguments:'{"package":"skill-two","resource":"docs"}'}),
    cmd('direct',"cat '/Users/a name/.agents/skills/skill-three/SKILL.md'"),
    cmd('repeat','cat /example/me/.codex/skills/skill-three/SKILL.md'),
    cmd('failed','cat /example/me/.codex/skills/wrong/SKILL.md',1),
    cmd('compound','cat /example/me/.codex/skills/wrong/SKILL.md && echo hello'),
    cmd('quoted',"echo 'cat /skills/wrong/SKILL.md'"),
    evt(7,'task_started'),rec(8,'turn_context',{model:'gpt-5'}),
    evt(9,'skill_activated',{name:'skill-one'})
  ]);
  const {sessions:[s]} = await collect(home);
  assert.equal(s.source,'Desktop');
  assert.equal(events(s,'turn').length,2);
  assert.deepEqual(events(s,'skill').map(x => x.name),['skill-one','skill-two','skill-three','skill-one']);
});

test('nested thread-spawn metadata excludes copied parent turns even when timestamps change', async t => {
  const {home,put} = fixture(t);
  put('sessions/parent.jsonl', [meta('parent'),rec(1,'turn_context',{turn_id:'first'}),
    evt(2,'user_message'),item(3,'function_call',{name:'a',call_id:'parent-tool'})]);
  put('sessions/child.jsonl', [meta('child',{source:{subagent:{thread_spawn:{parent_thread_id:'parent'}}}}),
    rec(4,'turn_context',{turn_id:'first'}),evt(5,'user_message'),
    item(6,'function_call',{name:'a',call_id:'parent-tool'}),
    rec(7,'turn_context',{turn_id:'child'}),evt(8,'user_message'),
    item(9,'function_call',{name:'b',call_id:'child-tool'})]);
  const {sessions}=await collect(home);
  const child=sessions.find(s=>s.id==='child');
  assert.equal(child.fork,'parent');
  assert.equal(events(child,'prompt').length,1);
  assert.deepEqual(events(child,'tool').map(e=>e.name),['b']);
});

test('an invalid calendar date or timestamp cannot insert activity or shift subsequent turn attribution', async t => {
  const {home,put} = fixture(t);
  put('sessions/bad-time.jsonl',[meta('dates'),rec(1,'turn_context',{turn_id:'real'}),
    {...rec(2,'turn_context',{turn_id:'bad'}),timestamp:'2026-02-30T15:00:00Z'},
    {...rec(3,'turn_context',{turn_id:'invalid'}),timestamp:'unparseable'},
    evt(4,'user_message')]);
  const {sessions:[s],quality}=await collect(home);
  assert.equal(quality.malformed,2);
  assert.equal(events(s,'turn').length,1);
  assert.equal(events(s,'prompt')[0].turn,'real');
});
