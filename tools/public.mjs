// A closed inventory for packaging, CI and review before a push. Operates on
// indexed bytes in --staged mode. Never prints source lines or unexpected paths.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {demoHTML} from './demo.mjs';

const root=path.dirname(import.meta.dirname), manifest='PUBLIC-SHA256SUMS';
const digest=b=>createHash('sha256').update(b).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe'],maxBuffer:4000000});
function disk(name){
  const p=path.join(root,name);
  const st=fs.lstatSync(p);
  if (!st.isFile() || st.nlink!==1 || st.size>2097152 || fs.realpathSync.native(p)!==p) throw Error();
  return fs.readFileSync(p);
}
async function check(mode){
  if (!['--check','--staged','--refresh'].includes(mode)) throw Error();
  const entries=new Map();
  if(mode==='--staged'){
    for(const row of git('ls-files','--stage','-z').toString().split('\0').filter(Boolean)){
      const match=/^100644 ([0-9a-f]{40,64}) 0\t([^\r\n\t]+)$/.exec(row);
      if(!match || entries.has(match[2])) throw Error();
      entries.set(match[2],match[1]);
    }
  }
  const read=name=>mode==='--staged'?git('cat-file','blob',entries.get(name)):disk(name);
  const original=read(manifest).toString();
  const list=new Map();
  for (const line of original.trimEnd().split('\n')) {
    const m=/^([a-f0-9]{64})  ([.a-zA-Z0-9_-]+(?:\/[.a-zA-Z0-9_-]+)*)$/.exec(line);
    if(!m || list.has(m[2]) || m[2].split('/').some(k=>['.','..','.git','node_modules'].includes(k))) throw Error();
    const name=m[2];
    if (/^docs\//.test(name) && name!=='docs/index.html') throw Error();
    if (/(^|\/)(?:\.env(?:\.|$)|codex-wrapped-|private-|sessions\/|archived_sessions\/)|\.(?:jsonl|zst|zip|gz|map|key|pem|log|sqlite|bundle|pfx|p12)$/i.test(name)) throw Error();
    if (/\.(?:json|json5|csv|tsv|xml|ndjson)$/i.test(name)) throw Error();
    if (/\.html$/i.test(name) && !['docs/index.html','assets/template.html'].includes(name)) throw Error();
    list.set(name,m[1]);
  }
  if (!list.has('docs/index.html') || !list.has('install.mjs')) throw Error();
  if(mode==='--staged' && (entries.size!==list.size+1 || [...list.keys()].some(f=>!entries.has(f)))) throw Error();
  const verified=[];
  for (const [name,expected] of list) {
    const data=read(name);
    if (data.length>2097152) throw Error();
    if(name==='docs/index.html' && !data.equals(Buffer.from(await demoHTML()))) throw Error();
    const hash=digest(data);
    // Refreshing text never implicitly approves new pixels or font bytes.
    if(expected!==hash && (mode!=='--refresh'|| /^(media\/)|\.ttf$/i.test(name))) throw Error();
    if(!/\.(?:jpg|gif|ttf)$/i.test(name)) {
      const text=data.toString();
      if(data.includes(0) || /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-(?:proj-|ant-)?)[A-Za-z0-9_-]{24,}|(?:AKIA|ASIA)[A-Z0-9]{16}|\/(?:Users|home|Volumes)\/[^/\s]+\/|[A-Z]:\\Users\\[^\\\s]+\\/.test(text)) throw Error();
      if(name!=='docs/index.html' && /"schemaVersion"\s*:\s*\d+\s*,\s*"period"\s*:\s*\{/.test(text)) throw Error();
    }
    verified.push(hash+'  '+name);
  }
  const result=verified.join('\n')+'\n';
  if (mode==='--refresh'){
    const tmp=path.join(root,'.manifest-'+process.pid);
    fs.writeFileSync(tmp,result,{flag:'wx'});
    fs.renameSync(tmp,path.join(root,manifest));
  } else if(original!==result) throw Error();
  console.log('Verified '+verified.length+' listed files and the synthetic demo.');
}
if(process.argv.length>3) process.exitCode=1;
else check(process.argv[2]||'--check').catch(()=>{
  console.error('Public inventory check failed. Review file names, staged content, links, demo and checksums locally.');
  process.exitCode=1;
});
