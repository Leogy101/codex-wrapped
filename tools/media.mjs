// Optional maintainer task. Render only the synthetic story in an isolated,
// offline document. No local history, browser profile or live website is used.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { demoHTML } from './demo.mjs';

const checkOnly=process.argv[2]==='--check-only';
const hosted=process.env.GITHUB_ACTIONS==='true';
if(process.argv.length>(checkOnly?3:2) || (hosted && !checkOnly)) throw Error('Use node tools/media.mjs --check-only in CI.');
const {chromium}=createRequire(import.meta.url)(hosted ? path.join(process.env.RUNNER_TEMP,'wrapped-browser') : 'playwright');
const html=await demoHTML();
assert.ok(html.includes('"synthetic":true'));
const browser=await chromium.launch({headless:true,...(hosted ? {channel:'chrome'} : {})});
// Local regeneration is staged for manual review outside the checkout. Never
// follow or overwrite anything in media/. CI creates no images on disk.
const tmp=checkOnly ? null : fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-story-'));
let requests=0,errors=0;
const overflowing=[];
try {
  const context=await browser.newContext({viewport:{width:360,height:640},deviceScaleFactor:1.5,
    offline:true,serviceWorkers:'block',timezoneId:'UTC',locale:'en-US',acceptDownloads:false});
  const page=await context.newPage();
  page.on('pageerror',()=>errors++);
  context.on('request',r=>{if(/^https?:/.test(r.url())) requests++});
  page.on('websocket',()=>requests++);
  await page.setContent(html);
  await page.evaluate(()=>document.fonts.ready);
  const slides=await page.locator('section.slide').evaluateAll(els=>els.map(el=>el.dataset.slide));
  assert.equal(slides.length,24);
  const active=page.locator('.slide.active');
  // Sample the actual CSS keyframes at fixed offsets for reproducible captures.
  async function atTime(id,ms){
    await page.evaluate(({i,ms})=>{
      if(Player.idx!==i) Player.go(i);
      const active=document.querySelector('.slide.active');
      for(const anim of document.getAnimations()){
        anim.pause();
        anim.currentTime=anim instanceof CSSTransition ? 2500 : ms;
      }
      active.querySelectorAll('[data-count]').forEach(el=>{
        el.removeAttribute('data-capture');
        el.textContent=Number(el.dataset.count).toLocaleString('en-US');
      });
      active.querySelectorAll('[data-w]').forEach(el=>{el.style.transition='none';el.style.width=el.dataset.w+'%'});
    },{i:slides.indexOf(id),ms});
    assert.equal(await active.getAttribute('data-slide'),id);
  }
  await atTime('cover',3300);
  await page.locator('#startBtn').click();
  assert.equal(await page.evaluate(()=>Music.on),true);
  await page.keyboard.press('p');
  assert.equal(await page.locator('#stage.paused').count(),1);
  await page.keyboard.press('m');
  assert.equal(await page.evaluate(()=>Music.on),false);
  await page.keyboard.press('ArrowRight');
  assert.equal(await active.getAttribute('data-slide'),'first');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await active.getAttribute('data-slide'),'intro');
  await atTime('quiz',3200);
  await page.locator('.opt[data-right=true]').dispatchEvent('click');
  assert.ok(await page.locator('.opt.right').count());
  await page.keyboard.press('p');
  assert.equal(await page.locator('#stage.paused').count(),0);
  for(const size of [{width:1280,height:780},{width:390,height:844},{width:360,height:640}]){
    await page.setViewportSize(size);
    for(const id of slides){
      if(id==='cover')continue;
      await atTime(id,4800);
      const overflow=await active.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return [...el.querySelectorAll('.content>div, .content>svg, .content>img')].some(n=>{
          const r=n.getBoundingClientRect();
          return r.bottom>box.bottom+2 || r.right>box.right+2;
        });
      });
      if(overflow) overflowing.push(id+' at '+size.width);
    }
  }
  // Keep the actual download bytes in memory. Capture the final browser
  // handoff without allowing a download or a device share sheet.
  await page.evaluate(()=>{
    const blobs=new Map(), url=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{ const key=url(blob); blobs.set(key,blob); return key; };
    HTMLAnchorElement.prototype.click=function(){
      window.cardExport={name:this.download,blob:blobs.get(this.href)};
    };
  });
  await atTime('summary',3600);
  const cards=[];
  for(let i=0;i<4;i++){
    await page.locator('#swatches button').nth(i).dispatchEvent('click');
    await page.waitForFunction(()=>!document.querySelector('#saveBtn').disabled);
    await page.evaluate(()=>document.querySelector('#cardImg').decode());
    await page.locator('#saveBtn').dispatchEvent('click');
    const card=await page.evaluate(async()=>{
      const {name,blob}=window.cardExport;
      window.cardExport=null;
      const bytes=new Uint8Array(await blob.arrayBuffer());
      let binary='';
      for(let j=0;j<bytes.length;j+=8192) binary+=String.fromCharCode(...bytes.subarray(j,j+8192));
      return {name,type:blob.type,data:btoa(binary)};
    });
    const bytes=Buffer.from(card.data,'base64');
    assert.equal(card.name,'codex-wrapped-demo.png');
    assert.equal(card.type,'image/png');
    assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[1080,1920]);
    cards.push(card.data);
    if(!checkOnly) await page.screenshot({path:path.join(tmp,'palette-'+i+'.png')});
  }
  assert.equal(new Set(cards).size,4);
  await page.locator('#replayBtn').dispatchEvent('click');
  assert.equal(await active.getAttribute('data-slide'),'intro');
  assert.deepEqual(overflowing,[]);
  assert.equal(errors,0);
  assert.equal(requests,0);
  if(!checkOnly){
    const dest=fs.mkdtempSync(path.join(os.tmpdir(),'wrapped-media-'));
    for(const id of ['days','model','receipts','tools']){
      await atTime(id,4800);
      const jpeg=await page.screenshot({type:'jpeg',quality:90});
      fs.writeFileSync(path.join(dest,id+'.jpg'),jpeg,{flag:'wx',mode:0o600});
    }
    const encode=(name,pattern,rate,width)=>execFileSync('ffmpeg',['-loglevel','error','-n','-framerate',String(rate),
      '-i',path.join(tmp,pattern),'-filter_complex','scale='+width+':-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none',
      '-loop','0',path.join(dest,name+'.gif')]);
    encode('cards','palette-%d.png',1,288);
    let n=0;
    for(const id of ['days','receipts','persona']){
      for(let t=0;t<26;t++){
        await atTime(id,125*t+190);
        await page.screenshot({path:path.join(tmp,'frame-'+(n++)+'.png'),scale:'css'});
      }
    }
    encode('story','frame-%d.png',8,288);
    assert.equal(errors,0);
    assert.equal(requests,0);
    console.log('Synthetic previews for local review in',dest);
  }
  console.log('Verified 24 slides at 3 sizes, quiz, keyboard, 4 PNG exports, replay, and zero external requests.');
} finally {
  await browser.close();
  if(tmp) fs.rmSync(tmp,{recursive:true,force:true});
}
