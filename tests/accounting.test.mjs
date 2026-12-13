import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reconcile } from '../scripts/accounting.mjs'

const values = (input, output, cached = 0, reasoning = 0, write = 0) => ({
  input_tokens: input, output_tokens: output, total_tokens: input + output,
  cached_input_tokens: cached, reasoning_output_tokens: reasoning, cache_write_input_tokens: write,
})
const base = {session:'s', turn:'t', project:'project', model:'gpt-5', effort:'high'}
const old = (ts, cumulative, sample, overrides = {}) => ({
  ...base, ts, type: 'token_count',
  info: {total_token_usage: cumulative, last_token_usage: sample}, ...overrides,
})
const record = (ts, response, usage, cumulative, overrides = {}) => ({
  ...base, ts, type:'token_usage_record',
  info: {response_id: response, usage, thread_token_usage: cumulative,
    turn_token_usage: values(9999, 1)}, ...overrides,
})
const first = values(100, 10, 40, 3, 4)
const second = values(130, 20, 110, 5, 2)
const all = values(230, 30, 150, 8, 6)
const totals = rows => reconcile(rows).events.map(event => event.total)

test('broadcasts, empty rate updates and cumulative totals do not inflate counts', () => {
  const rows = [old(1, first, first), old(2, first, first), old(3, null, null),
    old(4, all, second), old(5, all, second, {turn:'next'})]
  const result = reconcile(rows)
  assert.equal(result.skipped, 3)
  assert.equal(result.warnings, 0)
  assert.deepEqual(result.events[0], {ts:1, turn:'t', project:'project', model:'gpt-5', effort:'high',
    input:100, cached:40, output:10, reasoning:3, write:4, total:110, aggregate:false})
  assert.deepEqual(result.events.map(e=>e.total), [110, 150])
  assert.deepEqual(reconcile(rows), result)
})

test('cumulative-only deltas retain a baseline across report boundaries', () => {
  const {events} = reconcile([old(10, first), old(20, all)])
  assert.deepEqual(events.filter(e=>e.ts >= 20), [{ts:20, turn:'t', project:'project', model:'gpt-5', effort:'high',
    input:130, cached:110, output:20, reasoning:5, write:2, total:150, aggregate:true}])
  assert.deepEqual(totals([old(10, undefined, first), old(20, all)]), [110,150])
  assert.deepEqual(totals([record(10, 'r1', first, first), old(20, all)]), [110,150])
})

test('reset starts a new baseline and an incomplete prefix charges only its last sample', () => {
  const result = reconcile([old(1,all,second), old(2,first,first), old(3,all,second,{turn:'next'})])
  assert.deepEqual(result.events.map(e=>e.total), [150,110,150])
  assert.ok(result.warnings >= 1)
  assert.deepEqual(totals([old(1,all),old(2,first)]), [260,110])
})

test('new and old views match even when recorded in opposite order', () => {
  const modern = record(1,'r1',first,first)
  const other = {...record(4,'r2',second,all), type:'token_usage'}
  other.payload = other.info
  delete other.info
  const {events} = reconcile([modern,old(2,first,first),old(3,all,second),other, {...other,ts:10}])
  assert.deepEqual(events.map(e=>[e.ts,e.total]), [[1,110],[4,150]])
})

test('ledger drift does not double a response and identical independent IDs remain distinct', () => {
  assert.deepEqual(totals([record(1,'r1',first,first), old(2,all,first),
    record(3,'r2',first,values(200,20)), old(4, values(330,40), first)]), [110,110])
  assert.deepEqual(totals([record(1,'r1',first), record(2,'r2',first)]), [110,110])
})

test('one matched sample does not shadow a later, legacy-only identical sample', () => {
  assert.deepEqual(totals([record(1,'r1',first,first), old(2,first,first),
    old(3,values(200,20),first)]), [110,110])
})

test('a coincident cumulative total cannot consume a different response’s mirror', () => {
  const rows = [record(1,'alpha',first,first),old(2,all,first),
    record(3,'beta',second,all),old(4,values(360,50),second)]
  assert.deepEqual(totals(rows), [110,150])
})

test('response IDs suppress replays and legacy mirrors across session files', () => {
  const shared = {}
  const modern = record(1,'r1',first,first)
  assert.equal(reconcile([modern],shared).events.length, 1)
  assert.equal(reconcile([{...modern,session:'copy'},old(2,first,first,{session:'copy'})],shared).events.length,0)
  assert.equal(reconcile([record(3,'r2',first,first,{session:'other'})],shared).events.length,1)
})

test('forks do not double legacy history even when file order is reversed', () => {
  const parent = [old(1, first, first)]
  const child = [old(2,first,first,{session:'child',fork:'s'}),old(3,all,second,{session:'child',fork:'s',turn:'t2'})]
  for (const order of [[parent,child],[child,parent]]) {
    const shared = {}
    assert.equal(order.flatMap(rows=>reconcile(rows,shared).events).reduce((a,b)=>a+b.total,0),260)
    assert.equal(reconcile([old(1,first,first,{session:'unrelated'})],shared).events.length,1)
  }
})

test('synthetic context-window fill is not a sampled token event', () => {
  const marker = old(2, {...values(0,0), total_tokens:8000}, {total_tokens:7890})
  marker.info.model_context_window = 8000
  assert.deepEqual(totals([old(1,first,first),marker,old(3,all,second)]), [110,150])
})

test('unknown tokens stay null while explicit zeros are measured', () => {
  const {events} = reconcile([old(1, null, {input_tokens:20,output_tokens:5}),
    old(2,null,{input_tokens:0,output_tokens:4,reasoning_output_tokens:0}),
    old(3,null,{total_tokens:12})])
  assert.deepEqual(events.map(e=>[e.total,e.input,e.cached,e.reasoning]),[[25,20,null,null],[4,0,null,0],[12,null,null,null]])
})

test('invalid counters cannot create negative tokens or false subsets', () => {
  const result = reconcile([old(1,null,{input_tokens:-1,output_tokens:'ten'}),
    old(2,null,values(3,1,9,5)),old(3,null,{total_tokens:Number.MAX_SAFE_INTEGER+10})])
  assert.ok(result.warnings > 0)
  assert.equal(result.events.length,1)
  assert.equal(result.events[0].total,4)
  assert.equal(result.events[0].reasoning,null)
  assert.equal(result.events[0].cached,null)
})

test('last-only rebroadcast is ambiguous, other turns still count', () => {
  const result = reconcile([old(1,null,first), old(2,null,first), old(3,null,first,{turn:'next'})])
  assert.deepEqual(result.events.map(e=>e.total),[110,110])
  assert.ok(result.warnings > 0)
})

test('out-of-order old snapshot cannot lower the cumulative baseline', () => {
  const rows = [old(1, first), old(2, all), old(3, first), old(4, values(330,40,190,11,10))]
  assert.deepEqual(totals(rows), [110,150,110])
})

test('disagreeing category counters do not charge the whole snapshot twice', () => {
  const result = reconcile([old(1, first), old(2, values(90,30))])
  assert.equal(result.events[1].total,10)
  assert.equal(result.events[1].input,null)
  assert.equal(result.events[1].output,null)
  assert.ok(result.warnings)
})

test('fork counters with no explicit sample provide a baseline only', () => {
  assert.deepEqual(totals([old(1,first,null,{fork:'parent'}),old(2,all,null,{fork:'parent'})]), [150])
})

test('missing legacy turn ID still joins adjacent records after ledger drift', () => {
  const modern = record(1,'r1',first,first)
  modern.info.model = 'gpt-5.3-codex'
  const {events} = reconcile([modern,old(2,all,first,{turn:null})])
  assert.equal(events.length,1)
  assert.equal(events[0].model,'gpt-5.3-codex')
})

test('subset measurements can come from matching cumulative deltas', () => {
  const {events} = reconcile([old(1,first,first),old(2,all,{input_tokens:130,output_tokens:20})])
  assert.equal(events[1].reasoning,5)
  assert.equal(events[1].cached,110)
})

test('alternate input/output detail aliases are inclusive subsets', () => {
  const {events} = reconcile([record(1,'alias',{input_tokens:20, output_tokens:8,
    cache_read_input_tokens:12, reasoning_tokens:5})])
  assert.deepEqual(events.map(e=>[e.cached,e.reasoning,e.total]),[[12,5,28]])
})

test('a restored old counter under a different turn cannot inflate the next delta', () => {
  const rows = [old(1,first),old(2,all,null,{turn:'b'}),old(3,first,null,{turn:'c'}),
    old(4,values(330,40,190,11,10),null,{turn:'c'})]
  assert.deepEqual(totals(rows),[110,150,110])
})

test('replaying a legacy mirror after a turn change does not create a phantom sample', () => {
  const rows = [record(1,'r1',first,first),old(2,first,first),record(3,'r2',second,all),
    old(4,all,second),old(5,first,first,{turn:'c'})]
  assert.deepEqual(totals(rows),[110,150])
})

test('a resumed mirror is suppressed even if its counters reset in between', () => {
  const small = values(4,1)
  const rows = [record(1,'r1',first,first),old(2,first,first),record(3,'r2',small,values(104,11)),
    old(4,small,small),old(5,first,first,{turn:'restored'})]
  assert.deepEqual(totals(rows),[110,5])
})

test('a saved sample can resume on a new turn with a different cumulative ledger', () => {
  const rows = [record(1,'r1',first,first),old(2,first,first),record(3,'r2',second,all),
    old(4,all,second),old(5,values(177,11),first,{turn:'restored'})]
  assert.deepEqual(totals(rows),[110,150])
})

test('a consistent counter advance on a new turn is counted even with an identical split', () => {
  const rows = [record(1,'r1',first,first),old(2,first,first),
    old(3,values(200,20,80,6,8),first,{turn:'other'})]
  assert.deepEqual(totals(rows),[110,110])
})

test('an identified sample takes precedence over an earlier cumulative mirror with the same response ID', () => {
  const legacy = old(1, all)
  legacy.info.response_id='sample'
  const actual = record(2,'sample',second,all)
  const rows = [legacy,actual]
  assert.deepEqual(totals(rows),[150])
  assert.equal(reconcile(rows).events[0].ts,2)
})

test('impossible combined cache subsets are unavailable, not reported as measured',()=>{
  const result=reconcile([record(1,'conflicting',values(50,20,40,5,20))])
  assert.deepEqual(result.events.map(e=>[e.input,e.output,e.cached,e.write]),[[50,20,null,null]])
  assert.ok(result.warnings)
})

test('different response IDs prove distinct charges despite equal sampled amounts',()=>{
  const legacy = old(2,values(200,20,80,6,8),first)
  legacy.info.response_id='r2'
  assert.deepEqual(totals([record(1,'r1',first,first),legacy]),[110,110])
})

test('mixed client logs preserve independent observations when only one channel logged each sample',()=>{
  const twice = values(200,20,80,6,8), thrice = values(300,30,120,9,12)
  const a=record(1,'r1',first,first), b=record(2,'r2',first,twice), c=record(3,'r3',first,thrice)
  const x=old(1,first,first), y=old(2,twice,first), z=old(3,thrice,first)
  for(const rows of [[a,y,c],[x,b,z],[a,x,b,z],[x,b,y,c],[a,b,y,z],[x,y,c,z]]) {
    assert.deepEqual(totals(rows),[110,110,110])
  }
})

test('later missing counters do not retroactively collapse an earlier continuous turn',()=>{
  const rows=[record(1,'r1',first,first), old(2,values(200,20,80,6,8),first),
    record(3,'r3',second,null,{turn:'other'})]
  assert.deepEqual(totals(rows),[110,110,150])
})

test('a last-only sample can recur in one turn after a different request',()=>{
  assert.deepEqual(totals([old(1,null,first),old(2,null,second),old(3,null,first)]),[110,150,110])
})
