import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { collect } from '../scripts/collector.mjs';

const timestamp = '2026-02-02T00:00:00Z';
const meta = (id, extra) => JSON.stringify({timestamp,type:'session_meta',payload:{id,...extra}})+'\n';
const prompt = (time, extra) =>
  JSON.stringify({timestamp:time,type:'event_msg',payload:{type:'user_message',...extra}})+'\n';

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-reader-'));
  t.after(() => fs.rmSync(base,{force:true,recursive:true}));
  const home = path.join(base,'home');
  const dir = path.join(home,'sessions');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'a.jsonl'),meta('first'));
  return {base,home,dir};
}

test('home links, ancestor links and hard links do not import unrelated files', async t => {
  const {base,home,dir} = setup(t);
  const alias = path.join(base,'alias');
  fs.symlinkSync(home,alias);
  fs.symlinkSync(base,path.join(base,'parent-alias'));
  const outside = path.join(base,'unrelated.jsonl');
  fs.writeFileSync(outside,meta('outside'));
  fs.linkSync(outside,path.join(dir,'linked.jsonl'));
  for (const target of [alias,path.join(base,'parent-alias','home')]) {
    const linked = await collect(target);
    assert.deepEqual(linked.sessions,[]);
    assert.equal(linked.quality.symlinks,1);
  }
  const actual = await collect(home);
  assert.deepEqual(actual.sessions.map(s => s.id),['first']);
  assert.equal(actual.quality.unreadable,1);
});

test('reject a directory replaced by a symlink after discovery even with the same inode', async t => {
  const {base,home,dir} = setup(t);
  const nested = path.join(dir,'nested');
  fs.mkdirSync(nested);
  fs.writeFileSync(path.join(nested,'b.jsonl'),meta('moved'));
  const seen = [];
  const {quality} = await collect(home,session => {
    seen.push(session.id);
    if (session.id !== 'first') return;
    const outside = path.join(base,'outside');
    fs.renameSync(nested,outside);
    fs.symlinkSync(outside,nested);
  });
  assert.deepEqual(seen,['first']);
  assert.equal(quality.unreadable,1);
});

test('a second link added between header and body reads invalidates the snapshot', async t => {
  const {base,home,dir} = setup(t);
  const second = path.join(dir,'b.jsonl');
  fs.writeFileSync(second,meta('second'));
  const seen = [];
  const {quality} = await collect(home,session => {
    seen.push(session.id);
    if (session.id === 'first') fs.linkSync(second,path.join(base,'outside'));
  });
  assert.deepEqual(seen,['first']);
  assert.equal(quality.unreadable,1);
});

test('reject over-nested, wide and non-UTF8 records, allowing punctuation in strings', async t => {
  const {home,dir} = setup(t);
  const manyBrackets = '[{,"\\'.repeat(80000);
  const invalidBytes = Buffer.concat([Buffer.from('{"timestamp":"'+timestamp+
    '","type":"event_msg","payload":{"type":"user_message","value":"'),
    Buffer.from([0xff]), Buffer.from('"}}\n')]);
  const arrays = '['.repeat(200)+'0'+']'.repeat(200);
  const wide = '['+'0,'.repeat(66000)+'0]';
  const nestedPrompt = json => prompt(timestamp,{extra:'insert'}).replace('"insert"',json);
  const text = meta('shapes') + nestedPrompt(arrays) + nestedPrompt(wide)
    + prompt(1e15) + prompt(-1e15) + prompt('0000-01-01T00:00:00Z')
    + prompt(timestamp,{message:manyBrackets});
  fs.writeFileSync(path.join(dir,'b.jsonl'),Buffer.concat([Buffer.from(text),invalidBytes]));
  const {sessions,quality} = await collect(home);
  assert.equal(quality.malformed,6);
  assert.equal(sessions[1].events.filter(e => e.type === 'prompt').length,1);
  assert.equal(JSON.stringify(sessions).includes(manyBrackets),false);
});

test('constructor keys, cyclic parent labels and instructions stay inert', async t => {
  const {home,dir} = setup(t);
  const malicious = JSON.parse('{"__proto__":{"injected":true},"constructor":{"prototype":{"injected":true}}}');
  const commands = '</script><script>throw Error()</script>';
  fs.writeFileSync(path.join(dir,'b.jsonl'),meta('__proto__',{forked_from_id:'constructor'})
    +prompt(timestamp,{...malicious,message:commands}));
  fs.writeFileSync(path.join(dir,'c.jsonl'),meta('constructor',{forked_from_id:'__proto__'}));
  const {sessions} = await collect(home);
  assert.deepEqual(sessions.map(s => s.id),['first','constructor','__proto__']);
  assert.equal(Object.hasOwn(Object.prototype,'injected'),false);
  assert.doesNotMatch(JSON.stringify(sessions),/injected|<script>/);
});

test('bounded identifiers preserve duplicate and parent identity across rollouts', async t => {
  const {home,dir} = setup(t);
  const large = '\u0000'.repeat(4096);
  const turn = JSON.stringify({timestamp,type:'turn_context',payload:{turn_id:large}})+'\n';
  fs.writeFileSync(path.join(dir,'b.jsonl'),meta(large)+turn);
  fs.writeFileSync(path.join(dir,'c.jsonl'),meta(large)+turn);
  fs.writeFileSync(path.join(dir,'d.jsonl'),meta('child',{forked_from_id:large})+turn);
  const {sessions,quality} = await collect(home);
  assert.equal(quality.duplicates,1);
  assert.equal(quality.inherited,1);
  assert.equal(sessions[2].fork,sessions[1].id);
  assert.ok(sessions[1].id.length <= 128);
  assert.ok(sessions[1].events.at(-1).turn.length <= 128);
});

test('excessive line counts invalidate a snapshot instead of counting an incomplete prefix', async t => {
  const {home,dir} = setup(t);
  fs.writeFileSync(path.join(dir,'b.jsonl'),meta('flood')+'\n'.repeat(250000));
  const {sessions,quality} = await collect(home);
  assert.equal(quality.unreadable,1);
  assert.deepEqual(sessions.map(s => s.id),['first']);
});

test('reject excessive Zstandard expansion and truncated frames without merging partial rows', {
  skip:!zlib.createZstdDecompress
}, async t => {
  const {home,dir} = setup(t);
  const compressed = zlib.zstdCompressSync(meta('partial'));
  const repeated = zlib.zstdCompressSync(Buffer.alloc(1024*1024,120));
  fs.writeFileSync(path.join(dir,'b.jsonl.zst'),Buffer.concat([compressed,...Array(40).fill(repeated)]));
  fs.writeFileSync(path.join(dir,'c.jsonl.zst'),Buffer.concat([compressed,compressed.subarray(0,-2)]));
  const {sessions,quality} = await collect(home);
  assert.deepEqual(sessions.map(s => s.id),['first']);
  assert.equal(quality.unreadable,2);
  assert.equal(quality.compressed,2);
});
