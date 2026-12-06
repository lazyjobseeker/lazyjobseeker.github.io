import {parse,serialize,pacificDate} from './parser.js';
import {tagKey,catalogOf,uniqueTags,newTag} from './tags.js';
const BRANCH='master',BASE='https://api.github.com/repos/lazyjobseeker/lazyjobseeker.github.io/contents/_thoughts';
const $=id=>document.getElementById(id);
let token=null,epoch=0,last=0,started=0,controller=null,files=[],original=null,sha=null,loadedName=null,dirty=false,busy=false;
let catalog=new Map(),selected=[],tagsReady=false;
const idle=600000,max=86400000;
function status(s){$('status').textContent=s}
function logout(reason='Logged out. Revoke your token on GitHub now.'){epoch++;controller?.abort();token=null;controller=null;files=[];catalog=new Map();selected=[];tagsReady=false;renderTags();original=null;sha=null;loadedName=null;dirty=false;busy=false;$('auth').reset();$('edit').reset();$('docs').replaceChildren();$('preview').textContent='';$('editor').hidden=true;$('login').hidden=false;status(reason)}
function check(){if(token&&(Date.now()-last>=idle||Date.now()-started>=max)){logout('Session expired. Revoke your token on GitHub.');return false}return !!token}
for(const e of ['pointerdown','keydown','touchstart'])document.addEventListener(e,()=>{if(check())last=Date.now()},{passive:true});
setInterval(check,1000);document.addEventListener('visibilitychange',check);window.addEventListener('pagehide',()=>logout());window.addEventListener('pageshow',e=>{if(e.persisted)logout()});
function path(name){if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(name)||name.includes('..'))throw Error('Invalid filename');return BASE+'/'+encodeURIComponent(name)}
async function api(url,method='GET',body){if(!check())throw Error('Login required');const e=epoch;const r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal,cache:'no-store',redirect:'error'});if(e!==epoch||!check())throw Error('Session ended');if(!r.ok)throw Error('GitHub HTTP '+r.status+(r.status===409||r.status===422?' — conflict or invalid request; reload before retrying.':''));return r.json()}
const ref='?ref='+encodeURIComponent(BRANCH);
function list(){const q=$('search').value.toLowerCase();$('docs').replaceChildren(...files.filter(x=>x.name.toLowerCase().includes(q)).map(x=>new Option(x.name,x.name)))}
function decode(f){if(f.encoding!=='base64')throw Error('Unsupported encoding');return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)))}
async function refresh(){tagsReady=false;renderTags();const next=(await api(BASE+ref)).filter(x=>x.type==='file'&&x.name.endsWith('.md'));const groups=[];for(const file of next){const f=await api(path(file.name)+ref);groups.push(parse(decode(f)).tagsText.split('\n'))}if(!check())throw Error('Session ended');files=next;catalog=catalogOf(groups);tagsReady=true;list();renderTags()}
function tagButton(text,action){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=action;return b}
function changeTags(next){selected=uniqueTags(next);$('tagSearch').value='';dirty=true;renderTags();preview()}
function renderTags(){const q=tagKey($('tagSearch').value),keys=new Set(selected.map(tagKey));$('selectedTags').replaceChildren(...selected.map(t=>tagButton(t+' ×',()=>changeTags(selected.filter(x=>tagKey(x)!==tagKey(t))))));const matches=[...catalog.entries()].filter(([k])=>k.includes(q)&&!keys.has(k)).sort((a,b)=>a[1].localeCompare(b[1]));$('existingTags').replaceChildren(...matches.map(([k,t])=>tagButton('+ '+t,()=>changeTags([...selected,t]))));const create=$('createTag');create.hidden=!tagsReady||!q||catalog.has(q)||keys.has(q);create.textContent='Create new tag: '+q;$('tagSearch').disabled=!tagsReady;$('save').disabled=!tagsReady;$('tagHint').textContent=tagsReady?(matches.length?'Select an existing tag or explicitly create a new one.':'No matching unselected tags.'):'Tag catalog unavailable or loading. Refresh before saving.'}
$('tagSearch').oninput=e=>{e.stopPropagation();renderTags()};
$('tagSearch').onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
$('createTag').onclick=()=>{try{const t=newTag($('tagSearch').value,catalog);if(!window.confirm('Create new tag "'+t+'"?'))return;changeTags([...selected,t])}catch(e){status(e.message)}};

function fields(){return {koTitle:$('koTitle').value,enTitle:$('enTitle').value,tagsText:selected.join('\n'),ko:$('ko').value,en:$('en').value}}
function preview(){try{$('preview').textContent=serialize(original,fields())}catch(e){$('preview').textContent=e.message}}
function fill(f,name){$('edit').reset();$('filename').value=name;$('filename').readOnly=!!sha;for(const k of ['koTitle','enTitle','ko','en'])$(k).value=f?.[k]||'';selected=uniqueTags((f?.tagsText||'').split('\n'));renderTags();dirty=false;preview()}
function discard(){return !dirty||window.confirm('Discard unsaved changes?')}
async function run(fn){if(busy)return;busy=true;const e=epoch;try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch)busy=false}}
$('auth').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const t=$('token').value.trim();$('token').value='';if(!t.startsWith('github_pat_'))return status('Fine-grained PAT required');token=t;controller=new AbortController();last=started=Date.now();run(async()=>{try{await refresh();$('login').hidden=true;$('editor').hidden=false;fill(null,pacificDate()+'-thought.md');status('Connected. Write permission is checked only on commit.')}catch(err){logout('Connection failed: '+err.message)}})});
$('logout').onclick=()=>logout();$('search').oninput=list;$('refresh').onclick=()=>run(refresh);
$('new').onclick=()=>{if(busy||!discard())return;original=null;sha=null;loadedName=null;fill(null,pacificDate()+'-thought.md')};
$('open').onclick=()=>run(async()=>{if(!discard()||!$('docs').value)return;const name=$('docs').value;const f=await api(path(name)+ref);if(f.encoding!=='base64')throw Error('Unsupported encoding');const source=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)));const p=parse(source);original=p;sha=f.sha;loadedName=name;fill(p,name);status('Loaded '+name)});
$('edit').oninput=()=>{dirty=true;preview()};
$('edit').onsubmit=e=>{e.preventDefault();run(async()=>{if(!tagsReady)throw Error('Refresh tag catalog before saving');const name=$('filename').value;const url=path(name);if(sha&&name!==loadedName)throw Error('Cannot rename existing file');const content=serialize(original,fields());if(!window.confirm('Commit '+name+' to '+BRANCH+'?'))return;const bytes=new TextEncoder().encode(content);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const result=await api(url,'PUT',{message:(sha?'Update':'Add')+' thought: '+name,content:btoa(binary),branch:BRANCH,...(sha?{sha}:{})});sha=result.content.sha;loadedName=name;original=parse(content);$('filename').readOnly=true;dirty=false;status('Committed '+result.commit.sha+' to '+BRANCH);await refresh()})};
