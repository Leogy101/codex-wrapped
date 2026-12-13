// Exercise the actual inline player without a browser, external modules or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {buildReport} from '../scripts/report.mjs';
import {periodFor} from '../scripts/periods.mjs';
import {render} from '../scripts/wrapped.mjs';

const noop=()=>{};
const click={stopPropagation:noop};
async function mockPlayer(period) {
  const data=await buildReport(null,period,async (_,visit)=>{
    const start=Date.parse('2026-12-05T15:00:00Z');
    const model='gpt-5.4',effort='low';
    visit({id:'local',source:'CLI',archived:false,
      events:['turn','prompt','skill','tool','compaction'].map((type,i)=>({
        ts:start+i*12000,model,effort,type,project:'hidden',name:'hidden',server:'hidden'
      })),
      tokens:[{ts:start+90000,model,effort,type:'token_usage',info:{
        response_id:'test',usage:{input_tokens:100,output_tokens:30,cached_input_tokens:60}
      }}]});
    return {quality:{malformed:0,unreadable:0,oversized:0,unsupportedCompression:0,symlinks:0}};
  });
  const script=render(data).split('<script>')[1].split('</script>')[0];
  let frame, audioTick, started=0, downloads=0, share;
  const colors=new Set(), listeners={}, elements=new Map();
  const options=[true,false,false].map(right=>({dataset:{right:String(right)},
    classList:{add:noop,remove:noop},querySelector:()=>({})}));
  const swatches=Array.from({length:4},(_,i)=>({dataset:{i},classList:{toggle:noop}}));
  const element = id=>{
    if (!elements.has(id)) elements.set(id,{
      style:{},dataset:{},classList:{toggle:noop,add:noop,remove:noop},
      addEventListener:(name,fn)=>listeners[name]=fn,
      querySelector:element,querySelectorAll:key=>key==='.opt'?options:key==='button'?swatches:[],
      getBoundingClientRect:()=>({left:0,width:400})
    });
    return elements.get(id);
  };
  Object.defineProperty(element('#slides'),'innerHTML',{set(markup){
    this.children=Array.from(markup.matchAll(/<section /g),(_,i)=>element(i));
    assert.doesNotMatch(markup,/NaN|undefined|hidden<\/|\[object Object\]/);
  }});
  element('#wrapped-data').textContent=JSON.stringify(data);
  const document={getElementById:id=>element('#'+id),querySelector:element,
    addEventListener:(k,f)=>listeners[k]=f,fonts:{load:async()=>{}},
    createElement(tag){
      if (tag==='a') return {click(){downloads++}};
      const ctx=new Proxy({measureText:v=>({width:v.length*22}),
        fillRect(x,y,w){if(w===1080) colors.add(this.fillStyle);}}, {get:(o,k)=>o[k]??noop});
      return {getContext:()=>ctx,toBlob(fn,type){
        assert.deepEqual([this.width,this.height,type],[1080,1920,'image/png']);
        fn(new Blob(['simulated'],{type}));
      }};
    }};
  function AudioContext() {
    const param={setValueAtTime:noop,exponentialRampToValueAtTime:noop,
      linearRampToValueAtTime:noop,cancelScheduledValues:noop};
    const create=()=>({threshold:{},ratio:{},delayTime:{},gain:param,frequency:param,detune:{},Q:{},
      start(){started++},stop:noop,connect:noop});
    return {currentTime:0,sampleRate:8000,createBuffer:()=>({getChannelData:()=>new Float32Array(10)}),
      createGain:create,createDelay:create,createDynamicsCompressor:create,createConvolver:create,
      createBiquadFilter:create,createBufferSource:create,createOscillator:create,resume:noop,suspend:noop};
  }
  const ctx={document,window:{AudioContext,matchMedia:()=>({matches:false})},URLSearchParams,
    performance:{now:()=>0},location:{search:''},requestAnimationFrame:f=>{frame=f},
    setInterval:f=>{audioTick=f},clearInterval:noop,clearTimeout:noop,setTimeout:noop,
    URL,File,Blob,navigator:{canShare:()=>true,share:async payload=>{share=payload}}};
  const {S,Player,Music}=vm.runInNewContext(script+'\n({S,Player,Music})',ctx);
  const key=k=>listeners.keydown({key:k,target:{},preventDefault:noop});
  assert.equal(Player.idx,0);
  assert.equal(started,0);
  assert.equal(S.length,24);
  element('#startBtn').onclick(click);
  audioTick();
  assert.ok(started>0);
  assert.ok(Music.on);
  key('M'); assert.equal(Music.on,false); key('m'); assert.ok(Music.on);
  key('p'); frame(90000); assert.equal(Player.idx,1); key('P');
  key('ArrowRight'); assert.equal(Player.idx,2); key('ArrowLeft'); assert.equal(Player.idx,1);
  listeners.pointerdown({target:{closest:()=>null},clientX:350}); listeners.pointerup();
  assert.equal(Player.idx,2);
  for(let i=3;i<S.length;i++){
    Player.go(i);
    assert.equal(Player.idx,i);
    if(S[i].quiz){
      frame(90000); assert.equal(Player.idx,i);
      options[0].onclick(click); frame(3000); assert.equal(Player.idx,i+1);
    }
  }
  for(const swatch of swatches){
    swatch.onclick(click);
    await new Promise(resolve=>setImmediate(resolve));
    element('#saveBtn').onclick(click);
  }
  assert.equal(colors.size,4);
  assert.equal(downloads,4);
  await element('#shareBtn').onclick(click);
  assert.deepEqual(Object.keys(share),['files']);
  assert.equal(share.files[0].type,'image/png');
  element('#replayBtn').onclick(click); assert.equal(Player.idx,1);
  key('End'); assert.equal(Player.idx,S.length-1);
  key('Home'); assert.equal(Player.idx,1);
}
test('story controls, sound scheduling, quiz, card palettes and PNG-only share',async()=>{
  await mockPlayer(periodFor({period:'yearly',year:2026,timezone:'UTC'}));
  await mockPlayer(periodFor({period:'daily',date:'2026-12-05',timezone:'UTC'}));
});
