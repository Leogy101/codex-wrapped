// Only this synthetic event generator can populate the public demonstration.
// This tool accepts no session directory, log files, report JSON or environment overrides.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildReport } from '../scripts/report.mjs';
import { periodFor } from '../scripts/periods.mjs';
import { render } from '../scripts/wrapped.mjs';

const repo='https://github.com/Leogy101/codex-wrapped';
async function synthetic(_,visit) {
  let state=77,files=0;
  const pick = n => {
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state*n/4294967296);
  };
  for(let day=0;day<365;day++){
    const midnight=Date.UTC(2026,0,1+day);
    const weekend=[0,6].includes(new Date(midnight).getUTCDay());
    const sessions=pick(weekend?3:6);
    for(let k=0;k<sessions;k++){
      const id='fictional-'+(++files);
      const hour=pick(4)===0?pick(24):8+pick(10);
      const t=midnight+(hour*60+pick(25))*60000;
      const project='folder-'+pick(8), model=['gpt-5.4','gpt-5.4','gpt-5.4','gpt-5.3-codex','gpt-5.4-mini','gpt-5.2-codex'][pick(6)];
      const events=[],tokens=[];
      const turns=2+pick(11);
      for(let i=0;i<turns;i++){
        const effort=['high','medium','high','medium','low','xhigh','high'][pick(7)];
        const turn=id+'-'+i, start=t+i*120000;
        const row={project,model,effort,turn};
        events.push({...row,ts:start,type:'turn'},{...row,ts:start+200,type:'prompt'});
        if(!pick(4))events.push({...row,ts:start+500,type:'skill',name:'example-'+pick(1+pick(6))});
        if(!pick(23))events.push({...row,ts:start+600,type:'compaction'});
        const calls=1+pick(8);
        for(let j=0;j<calls;j++){
          const name=['exec_command','exec_command','apply_patch','exec_command','read_file','view_image','update_plan','connector'][pick(8)];
          events.push({...row,ts:start+1000+j*8000,type:'tool',name,
            server:name==='connector'?'integration-'+pick(1+pick(5)):null});
        }
        const input=2000+pick(14000),output=400+pick(1500);
        const cached=pick(input-800);
        tokens.push({...row,ts:start+70000,type:'token_usage',session:id,info:{response_id:turn,
          usage:{input_tokens:input,cached_input_tokens:cached,cache_write_input_tokens:pick(700),
            output_tokens:output,reasoning_output_tokens:pick(output),total_tokens:input+output}}});
      }
      await visit({id,archived:!pick(4),source:pick(3)?'Desktop':'CLI',events,tokens});
    }
  }
  return {quality:{files,compressed:0,malformed:0,oversized:0,unreadable:0,unsupportedCompression:0,symlinks:0,duplicates:0,inherited:0}};
}

export async function demoHTML(){
  const period=periodFor({year:2026,timezone:'UTC'});
  const data=await buildReport(null,period,synthetic);
  data.synthetic=true;
  return render(data)
    .replace('<title>Codex Wrapped</title>', `<title>Codex Wrapped · Interactive demo</title>
<meta name="description" content="Play a synthetic Codex Desktop and CLI recap. Explore animated usage slides, token counts and share cards without connecting an account.">
<meta property="og:title" content="Codex Wrapped · Play the demo">
<meta property="og:image" content="https://raw.githubusercontent.com/Leogy101/codex-wrapped/main/media/social.jpg">`)
    .replace('</style>',`
.demo-repo{position:fixed;top:26px;right:30px;font:700 14px var(--mono);z-index:51;color:#fff;text-underline-offset:5px}
.demo-repo:hover{color:var(--lime)}
@media(max-width:900px){.demo-repo{display:none}}
</style>`)
    .replace('<body>',`<body><a class="demo-repo" target="_blank" rel="noopener noreferrer" href="${repo}">View on GitHub ↗</a>
<template id="demo-help">Tap or use ← → to move. M mutes. P pauses.<br><a href="${repo}#install" style="color:inherit;text-underline-offset:3px" target="_blank" rel="noopener noreferrer">Get the skill on GitHub ↗</a></template>`);
}

if(import.meta.main ?? (process.argv[1] && process.argv[1]!=='-' &&
    pathToFileURL(fs.realpathSync(process.argv[1])).href===import.meta.url)){
  const docs=new URL('../docs',import.meta.url);
  const dest=new URL('../docs/index.html',import.meta.url);
  if(process.argv.length>3 || process.argv[2] && process.argv[2]!=='--check') throw Error('Use node tools/demo.mjs [--check]');
  const dir=fs.lstatSync(docs,{throwIfNoEntry:false});
  if(dir && !dir.isDirectory()) throw Error('Unsafe demo directory.');
  const file=fs.lstatSync(dest,{throwIfNoEntry:false});
  if(file && (!file.isFile() || file.nlink!==1)) throw Error('Unsafe demo destination.');
  const html=await demoHTML();
  if(process.argv[2]==='--check'){
    if(fs.readFileSync(dest,'utf8')!==html) throw Error('Demo differs. Regenerate with node tools/demo.mjs.');
    console.log('Static demo matches the synthetic build.');
  }else{
    if(!dir) fs.mkdirSync(docs);
    // Never truncate an existing inode. Publish only the complete static page.
    const temp=new URL('../docs/.index-'+process.pid+'.tmp',import.meta.url);
    fs.writeFileSync(temp,html,{flag:'wx'});
    fs.renameSync(temp,dest);
  }
}
