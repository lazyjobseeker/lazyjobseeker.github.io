import {searchDocs,matches} from './search.js';
import {parse,serialize,pacificDate} from './parser.js';
import {tagKey,catalogOf,uniqueTags,newTag} from './tags.js';
const BRANCH='master',BASE='https://api.github.com/repos/lazyjobseeker/lazyjobseeker.github.io/contents/_thoughts';
const $=id=>document.getElementById(id);
let token=null,epoch=0,started=0,controller=null,files=[],original=null,sha=null,loadedName=null,dirty=false,busy=false;
let searchIndex=[],sessionUpdates=new Map();
let baseline=null,lastCommit=null,committing=false;
let catalog=new Map(),selected=[],tagsReady=false;
const max=86400000;
function showTab(mode,focus=false){
  const write=mode==='write';
  $('writePanel').hidden=!write;$('browsePanel').hidden=write;
  for(const [id,active] of [['writeTab',write],['browseTab',!write]]){
    $(id).setAttribute('aria-selected',String(active));$(id).tabIndex=active?0:-1;
  }
  if(!write)list();
  if(focus)$(write?'koTitle':'search').focus();
}
for(const [id,mode] of [['writeTab','write'],['browseTab','browse']]){
  $(id).onclick=()=>showTab(mode,true);
  $(id).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const target=e.key==='Home'?'write':e.key==='End'?'browse':mode==='write'?'browse':'write';showTab(target);$(target+'Tab').focus()}};
}
function status(s){$('status').textContent=s}
function logout(reason='Logged out. Revoke your token on GitHub now.'){epoch++;baseline=null;lastCommit=null;committing=false;controller?.abort();token=null;controller=null;files=[];searchIndex=[];sessionUpdates.clear();$('results').replaceChildren();$('searchCount').textContent='';$('search').value='';catalog=new Map();selected=[];tagsReady=false;renderTags();original=null;sha=null;loadedName=null;dirty=false;busy=false;$('auth').reset();$('edit').reset();$('preview').textContent='';showTab('write');$('editor').hidden=true;$('login').hidden=false;status(reason)}
function check(){if(token&&Date.now()-started>=max){logout('Session expired. Revoke your token on GitHub.');return false}return !!token}
setInterval(check,1000);document.addEventListener('visibilitychange',check);window.addEventListener('pagehide',()=>logout());window.addEventListener('pageshow',e=>{if(e.persisted)logout()});
function path(name){if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(name)||name.includes('..'))throw Error('Invalid filename');return BASE+'/'+encodeURIComponent(name)}
async function api(url,method='GET',body){if(!check())throw Error('Login required');const e=epoch;const r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal,cache:'no-store',redirect:'error'});if(e!==epoch||!check())throw Error('Session ended');if(r.status===204)return null;if(!r.ok)throw Error('GitHub HTTP '+r.status+(r.status===409||r.status===422?' — conflict or invalid request; reload before retrying.':''));return r.json()}
const ref='?ref='+encodeURIComponent(BRANCH);
function highlight(el,value,q){let pos=0;for(const hit of matches(value,q)){el.append(document.createTextNode(value.slice(pos,hit.start)));const mark=document.createElement('mark');mark.textContent=value.slice(hit.start,hit.end);el.append(mark);pos=hit.end}el.append(document.createTextNode(value.slice(pos)))}
function list(){if($('browsePanel').hidden)return;const q=$('search').value.trim(),results=searchDocs(searchIndex,q,$('scope').value);$('searchCount').textContent=results.length+' matching documents';$('results').replaceChildren();for(const {d,count,parts} of results){const b=document.createElement('button');b.type='button';b.className='search-result';for(const [value,cls] of [[d.koTitle,'result-title'],[d.enTitle,'result-title'],[d.name+' · '+d.tagsText.replace(/\n/g,', ')+' · '+d.modifiedText+(q?' · '+count+' matches':''),'result-meta']]){const el=document.createElement('span');el.className=cls;highlight(el,value,q);b.append(el)}for(const part of parts){const el=document.createElement('span');el.className='result-snippet';highlight(el,part.label+': '+part.text,q);b.append(el)}b.onclick=()=>openDoc(d.name);$('results').append(b)}}
function decode(f){if(f.encoding!=='base64')throw Error('Unsupported encoding');return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)))}
function applyIndex(index){
  searchIndex=index;catalog=catalogOf(index.map(p=>p.tagsText.split('\n')));tagsReady=true;list();renderTags()
}
async function refresh(next=null){
  const e=epoch;
  const indexUrl=new URL('./search-index.json',window.location.href.endsWith('/admin')?window.location.href+'/':window.location.href);
  const [listing,response]=await Promise.all([
    Promise.resolve(next??api(BASE+ref)).catch(err=>{throw Error('GitHub file list: '+err.message)}),
    fetch(indexUrl,{cache:'no-store',signal:controller.signal}).catch(err=>{throw Error('Search index ('+indexUrl.pathname+'): '+err.message)})
  ]);
  if(!response.ok)throw Error('Search index HTTP '+response.status);
  const rows=await response.json().catch(()=>{throw Error('Search index is not valid JSON; check Pages deployment')});
  if(!Array.isArray(rows))throw Error('Invalid search index');
  const index=new Map();
  for(const d of rows){
    if(!['name','koTitle','enTitle','ko','en','modifiedText'].every(k=>typeof d[k]==='string')||!(d.tags==null||Array.isArray(d.tags)))throw Error('Invalid search index record');
    index.set(d.name,{...d,tagsText:(d.tags||[]).join('\n'),modified:Date.parse(d.modifiedText)||0});
  }
  if(e!==epoch||!check())throw Error('Session ended');
  files=listing.filter(x=>x.type==='file'&&x.name.endsWith('.md'));
  for(const [name,d] of sessionUpdates){if(files.some(f=>f.name===name&&f.sha===d.blobSha))index.set(name,d);else sessionUpdates.delete(name)}
  applyIndex(files.map(f=>index.get(f.name)).filter(Boolean));
  const missing=files.filter(f=>!index.has(f.name)).length;
  if(missing)status('Search index is awaiting deployment for '+missing+' document(s). Refresh after deployment.');
}
function tagButton(text,action){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=action;return b}
function changeTags(next){selected=uniqueTags(next);$('tagSearch').value='';dirty=true;renderTags();preview()}
function renderTags(){const q=tagKey($('tagSearch').value),keys=new Set(selected.map(tagKey));$('selectedTags').replaceChildren(...selected.map(t=>tagButton(t+' ×',()=>changeTags(selected.filter(x=>tagKey(x)!==tagKey(t))))));const matches=[...catalog.entries()].filter(([k])=>k.includes(q)&&!keys.has(k)).sort((a,b)=>a[1].localeCompare(b[1]));$('existingTags').replaceChildren(...matches.map(([k,t])=>tagButton('+ '+t,()=>changeTags([...selected,t]))));const create=$('createTag');create.hidden=!tagsReady||!q||catalog.has(q)||keys.has(q);create.textContent='Create new tag: '+q;$('tagSearch').disabled=!tagsReady;updateSave();$('tagHint').textContent=tagsReady?(matches.length?'Select an existing tag or explicitly create a new one.':'No matching unselected tags.'):'Tag catalog unavailable or loading. Refresh before saving.'}
$('tagSearch').oninput=e=>{e.stopPropagation();renderTags()};
$('tagSearch').onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
$('createTag').onclick=()=>{try{const t=newTag($('tagSearch').value,catalog);if(!window.confirm('Create new tag "'+t+'"?'))return;changeTags([...selected,t])}catch(e){status(e.message)}};

function fields(){return {koTitle:$('koTitle').value,enTitle:$('enTitle').value,tagsText:selected.join('\n'),ko:$('ko').value,en:$('en').value}}
function snapshot(){return JSON.stringify({name:$('filename').value,...fields(),tagsText:[...selected].sort().join('\n')})}
function updateSave(){dirty=baseline!==null&&snapshot()!==baseline;const saved=!!sha&&!dirty;const b=$('save'),s=$('saveState');b.disabled=busy||!tagsReady||saved;b.textContent=committing?'Committing…':saved?'No changes to commit':'Review & commit';s.dataset.state=committing?'busy':saved?'saved':'unsaved';s.textContent=committing?'Committing to GitHub…':saved?'All changes saved':sha?'Unsaved changes':'Not saved yet';$('lastCommit').textContent=lastCommit?'Last commit: '+lastCommit.time+' · '+lastCommit.sha.slice(0,12):sha?'Loaded from GitHub · file SHA '+sha.slice(0,12):'';for(const el of $('edit').querySelectorAll('input,textarea,button'))if(el!==b)el.disabled=busy||(el.id==='tagSearch'&&!tagsReady)}
function preview(){updateSave();updateThreads();try{$('preview').textContent=serialize(original,fields())}catch(e){$('preview').textContent=e.message}}
function nextThoughtName(){const stem=pacificDate()+'-thought';const names=new Set(files.map(f=>f.name));let name=stem+'.md',n=2;while(names.has(name))name=stem+'-'+(n++)+'.md';return name}
function fill(f,name){$('edit').reset();$('filename').value=name;$('filename').readOnly=!!sha;for(const k of ['koTitle','enTitle','ko','en'])$(k).value=f?.[k]||'';selected=uniqueTags((f?.tagsText||'').split('\n'));lastCommit=null;baseline=snapshot();renderTags();preview()}
function discard(){return !dirty||window.confirm('Discard unsaved changes?')}
async function run(fn){if(busy)return;busy=true;updateSave();const e=epoch;try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch){busy=false;committing=false;updateSave();if(!$('editor').hidden&& !$('writePanel').hidden&&document.activeElement===document.body)$('koTitle').focus()}}}
$('auth').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const t=$('token').value.trim();$('token').value='';if(!t.startsWith('github_pat_'))return status('Fine-grained PAT required');token=t;controller=new AbortController();started=Date.now();run(async()=>{try{status('Connecting…');await refresh();$('login').hidden=true;$('editor').hidden=false;fill(null,nextThoughtName());showTab('write');if(searchIndex.length===files.length)status('Connected. Write permission is checked only on commit.')}catch(err){logout('Connection failed: '+err.message)}})});
$('logout').onclick=()=>logout();$('search').oninput=list;$('scope').onchange=list;$('refresh').onclick=()=>run(refresh);
$('new').onclick=()=>{if(busy||!discard())return;original=null;sha=null;loadedName=null;fill(null,nextThoughtName())};
function openDoc(name){return run(async()=>{if(!discard()||!name)return;const f=await api(path(name)+ref);if(f.encoding!=='base64')throw Error('Unsupported encoding');const source=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)));const p=parse(source);original=p;sha=f.sha;loadedName=name;fill(p,name);showTab('write');status('Loaded '+name)})}
$('edit').oninput=()=>{dirty=true;preview()};
$('edit').onsubmit=e=>{e.preventDefault();run(async()=>{if(!tagsReady)throw Error('Refresh tag catalog before saving');if(sha&&snapshot()===baseline)return;const name=$('filename').value;const url=path(name);if(sha&&name!==loadedName)throw Error('Cannot rename existing file');const content=serialize(original,fields());if(!window.confirm('Commit '+name+' to '+BRANCH+'?'))return;const threads=threadsPayload();if(Object.values(threads).some(t=>Array.from(t).length>500||!t.trim()))throw Error('Threads text must contain 1–500 characters. Edit it or deselect the language.');const submitted=snapshot();committing=true;updateSave();const bytes=new TextEncoder().encode(content);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const result=await api(url,'PUT',{message:(sha?'Update':'Add')+' thought: '+name,content:btoa(binary),branch:BRANCH,...(sha?{sha}:{})});sha=result.content.sha;loadedName=name;original=parse(content);$('filename').readOnly=true;baseline=submitted;lastCommit={sha:result.commit.sha,time:new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',dateStyle:'medium',timeStyle:'long'}).format(new Date(result.commit.committer?.date||Date.now()))};committing=false;updateSave();status('Committed '+result.commit.sha+' to '+BRANCH);const modifiedText=original.lines.find(x=>x.startsWith('last_modified_at: '))?.slice(18)||'';
const record={...original,name,blobSha:sha,modifiedText,modified:Date.parse(modifiedText)||0};
sessionUpdates.set(name,record);files=[...files.filter(f=>f.name!==name),{name,sha,type:'file'}];applyIndex([...searchIndex.filter(d=>d.name!==name),record]);if(Object.keys(threads).length){try{await api(repoApi+'/actions/workflows/thought-threads.yml/dispatches','POST',{ref:BRANCH,inputs:{request_id:result.commit.sha,...threads}});status('Blog committed; Threads workflow requested. Check Actions for publication result.')}catch(err){status('Blog committed; Threads request failed or uncertain: '+err.message+' — check Actions before retrying.')}finally{for(const lang of ['ko','en']){const el=$(lang+'Threads');if(el)el.checked=false}updateThreads()}}})};

const repoApi='https://api.github.com/repos/lazyjobseeker/lazyjobseeker.github.io';
async function translate(source,target){
  const title=$(source+'Title').value,body=$(source).value;
  if(!title.trim()||!body.trim())throw Error('Enter the source title and body first.');
  if(Array.from(title+body).length>20000)throw Error('Translation limit: 20,000 characters.');
  if(!window.confirm('Send this public draft to Google via GitHub Actions?'+($(target+'Title').value||$(target).value?' Existing target text will be replaced on success.':'')))return;
  const id=crypto.randomUUID(),e=epoch;
  status('Starting translation…');
  await api(repoApi+'/actions/workflows/thought-translation.yml/dispatches','POST',{ref:BRANCH,inputs:{request_id:id,source,target,title,body}});
  const url=repoApi+'/contents/results/'+id+'.json?ref=thought-translation-results';
  for(let i=0;i<90;i++){
    await new Promise(resolve=>setTimeout(resolve,2000));
    if(e!==epoch||!check())return;
    let f;
    try{f=await api(url)}catch(err){if(err.message.startsWith('GitHub HTTP 404')){status('Waiting for translation… '+(2*(i+1))+'s');continue}throw err}
    const result=JSON.parse(decode(f));
    if(result.request_id!==id||result.source!==source||result.target!==target)throw Error('Unexpected translation response');
    if(result.error)throw Error(result.error);
    if(typeof result.title!=='string'||typeof result.body!=='string')throw Error('Invalid translation response');
    $(target+'Title').value=result.title;$(target).value=result.body;preview();
    status('Translation ready. Review Markdown and wording before committing.');return;
  }
  throw Error('Translation timed out. Check the Actions tab; the workflow may still finish.');
}
$('translateKoEn').onclick=()=>run(()=>translate('ko','en'));
$('translateEnKo').onclick=()=>run(()=>translate('en','ko'));

function threadsPayload(){
  const result={};
  for(const lang of ['ko','en'])if($(lang+'Threads')?.checked)result[lang]=$(lang+'ThreadsText').value;
  return result;
}
function updateThreads(){
  for(const lang of ['ko','en']){
    const check=$(lang+'Threads'),field=$(lang+'ThreadsText'),count=$(lang+'ThreadsCount');
    if(!check||!field||!count)continue;
    field.hidden=!check.checked;
    const n=Array.from(check.checked?field.value:$(lang).value).length;
    count.textContent=n+' / 500 characters'+(n>500?' — exceeds Threads limit':'');
  }
}
for(const lang of ['ko','en']){
  const check=$(lang+'Threads');
  if(check)check.onchange=()=>{if(check.checked)$(lang+'ThreadsText').value=$(lang).value.trim();updateThreads()};
}
