// Optional maintainer task. Render only the synthetic story in an isolated,
// offline document. No local history, browser profile or live website is used.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { demoHTML } from './demo.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
const dest=fileURLToPath(new URL('../media/',import.meta.url));
const html=await demoHTML();
assert.ok(html.includes('"synthetic":true'));
const browser=await chromium.launch({headless:true});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-story-'));
const requests=[],errors=[],overflowing=[];
try {
  const context=await browser.newContext({viewport:{width:360,height:640},deviceScaleFactor:1.5,
    offline:true,serviceWorkers:'block',timezoneId:'UTC',locale:'en-US',acceptDownloads:true});
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url())) requests.push(r.url())});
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
  for(const id of ['days','model','receipts','clock','projects','tools','persona','quiz']){
    await atTime(id,4800);
    await page.screenshot({path:path.join(dest,id+'.jpg'),type:'jpeg',quality:90});
  }
  await atTime('summary',3600);
  const cards=[];
  for(let i=0;i<4;i++){
    await page.locator('#swatches button').nth(i).dispatchEvent('click');
    await page.waitForFunction(()=>!document.querySelector('#saveBtn').disabled);
    await page.evaluate(()=>document.querySelector('#cardImg').decode());
    const png=page.waitForEvent('download',{timeout:5000});
    await page.locator('#saveBtn').dispatchEvent('click');
    const down=await png;
    const bytes=fs.readFileSync(await down.path());
    assert.equal(down.suggestedFilename(),'codex-wrapped-demo.png');
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[1080,1920]);
    cards.push(bytes.toString('base64'));
    await page.screenshot({path:path.join(tmp,'palette-'+i+'.png')});
  }
  assert.equal(new Set(cards).size,4);
  await page.locator('#replayBtn').dispatchEvent('click');
  assert.equal(await active.getAttribute('data-slide'),'intro');
  const encode=(name,pattern,rate,width)=>execFileSync('ffmpeg',['-loglevel','error','-y','-framerate',String(rate),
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
  assert.deepEqual(overflowing,[]);
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
  console.log('Verified 24 slides at 3 sizes, quiz, keyboard, 4 PNG downloads, replay, and zero external requests.');
} finally {
  await browser.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
