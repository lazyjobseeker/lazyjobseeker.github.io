import {clearStories,showStories} from './story-cards.js';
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
  $('statistics').hidden=!$('editor').hidden&&mode!=='statistics';
  if($('editor').hidden){$('statistics').removeAttribute('role');$('statistics').removeAttribute('aria-labelledby')}else{$('statistics').setAttribute('role','tabpanel');$('statistics').setAttribute('aria-labelledby','statisticsTab')}
  $('writePanel').hidden=!write;$('browsePanel').hidden=mode!=='browse';$('importPanel').hidden=mode!=='import';$('storyPanel').hidden=mode!=='story';
  for(const [id,active] of [['writeTab',write],['browseTab',mode==='browse'],['importTab',mode==='import'],['statisticsTab',mode==='statistics'],['storyTab',mode==='story']]){
    $(id).setAttribute('aria-selected',String(active));$(id).tabIndex=active?0:-1;
  }
  if(mode==='browse')list();if(mode==='import')renderImports();if(mode==='story'&&!$('editor').hidden&&check())showStories(api);
  if(focus)$(write?'koTitle':mode==='browse'?'search':mode==='statistics'?'statisticsTab':mode==='story'?'storyTab':'importRefresh').focus();
}
for(const [id,mode] of [['writeTab','write'],['browseTab','browse'],['importTab','import'],['statisticsTab','statistics'],['storyTab','story']]){
  $(id).onclick=()=>showTab(mode,true);
  $(id).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const modes=['write','browse','import','statistics','story'];const target=e.key==='Home'?'write':e.key==='End'?'story':modes[(modes.indexOf(mode)+(e.key==='ArrowRight'?1:modes.length-1))%modes.length];showTab(target);$(target+'Tab').focus()}};
}
function status(s){$('status').textContent=s}
function logout(reason='Logged out. Revoke your token on GitHub now.'){clearStories();epoch++;clearBrowseGraph();importPosts=[];importCursor='';importOrigin=null;$('importResults').replaceChildren();baseline=null;lastCommit=null;committing=false;controller?.abort();token=null;controller=null;files=[];searchIndex=[];sessionUpdates.clear();socialCache.clear();socialReady=false;$('results').replaceChildren();$('searchCount').textContent='';$('search').value='';catalog=new Map();selected=[];tagsReady=false;renderTags();original=null;sha=null;loadedName=null;dirty=false;busy=false;$('auth').reset();$('edit').reset();updateBodyCounts();$('preview').textContent='';$('editor').hidden=true;$('login').hidden=false;showTab('write');status(reason)}
function check(){if(token&&Date.now()-started>=max){logout('Session expired. Revoke your token on GitHub.');return false}return !!token}
setInterval(check,1000);document.addEventListener('visibilitychange',check);window.addEventListener('pagehide',()=>logout());window.addEventListener('pageshow',e=>{if(e.persisted)logout()});
function path(name){if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(name)||name.includes('..'))throw Error('Invalid filename');return BASE+'/'+encodeURIComponent(name)}
async function api(url,method='GET',body,allowMissing=false){if(!check())throw Error('Login required');const e=epoch;const r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal,cache:'no-store',redirect:'error'});if(e!==epoch||!check())throw Error('Session ended');if(r.status===204)return null;if(r.status===404&&allowMissing)return null;if(!r.ok)throw Error('GitHub HTTP '+r.status+(r.status===409||r.status===422?' — conflict or invalid request; reload before retrying.':''));return r.json()}
const ref='?ref='+encodeURIComponent(BRANCH);
function highlight(el,value,q){let pos=0;for(const hit of matches(value,q)){el.append(document.createTextNode(value.slice(pos,hit.start)));const mark=document.createElement('mark');mark.textContent=value.slice(hit.start,hit.end);el.append(mark);pos=hit.end}el.append(document.createTextNode(value.slice(pos)))}
const SOCIAL_PLATFORMS={threads:{label:'Threads',maxLength:500,workflow:'thought-threads.yml'}};
const socialCache=new Map();let socialReady=false;
async function loadSocial(){socialReady=false;try{const f=await api(repoApi+'/contents/state.json?ref=social-publishing-state');const data=JSON.parse(decode(f));if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid social state');socialCache.clear();for(const [name,state] of Object.entries(data))socialCache.set(name,state);socialReady=true}finally{list()}}
function list(){if($('browsePanel').hidden)return;syncBrowseGraph();const q=$('search').value.trim(),lang=$('browseLanguage').value,results=searchDocs(searchIndex,q,$('scope').value).filter(({d})=>graphAllows(d.name));$('searchCount').textContent=results.length+' matching documents'+(browseCy&&!graphRoot.hidden?' in graph view':'');$('results').replaceChildren();const limited=browseCy&&!graphRoot.hidden;graphMore.hidden=!limited||results.length<=browseGraphLimit;for(const {d,count,parts} of (limited?results.slice(0,browseGraphLimit):results)){const card=document.createElement('div');card.className='search-result social-card';const b=document.createElement('button');b.type='button';b.className='result-open';const title=document.createElement('span');title.className='result-title';highlight(title,d[lang+'Title'],q);b.append(title);for(const part of parts){const el=document.createElement('span');el.className='result-snippet';highlight(el,part.label+': '+part.text,q);b.append(el)}b.onclick=()=>openDoc(d.name);card.append(b);const row=document.createElement('div');row.className='social-tags';const tags=document.createElement('span');tags.textContent=d.tagsText.split('\n').filter(Boolean).map(t=>'#'+t).join(' ');row.append(tags);const charCount=document.createElement('span');charCount.className='social-char-count';const chars=Array.from((d[lang]||'').trim()).length;charCount.textContent=chars.toLocaleString('en-US')+' chars';charCount.title='Body character count (Unicode code points)';row.append(charCount);for(const [key,platform] of Object.entries(SOCIAL_PLATFORMS)){const icon=document.createElement('button');icon.type='button';icon.className='social-icon';icon.textContent='';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('fill','currentColor');path.setAttribute('d','M12 0C5.4 0 1.8 4.3 1.8 12S5.4 24 12 24c5.9 0 9.5-3.2 9.5-7.8 0-3.3-1.9-5.4-5-6.4-.5-3.2-2.2-4.9-5-4.9-2.1 0-3.7 1-4.7 2.6l1.8 1.2c.7-1.1 1.6-1.6 2.9-1.6 1.5 0 2.4.8 2.8 2.3-4.9-.4-7.5 1.4-7.5 4.5 0 2.7 2 4.4 4.7 4.4 3.3 0 5.1-2.3 5.3-6.1 1.6.8 2.5 2.1 2.5 4 0 3.4-2.8 5.6-7.3 5.6-5.2 0-8-3.4-8-9.8s2.8-9.8 8-9.8c4.4 0 7 2.2 8 6l2.1-.6C20.8 2.7 17.4 0 12 0zm2.7 11.5c-.1 3.1-1.2 4.6-3.2 4.6-1.5 0-2.5-.8-2.5-2.1 0-1.8 1.8-2.8 5.7-2.5z');svg.append(path);icon.append(svg);const state=(key==='threads'&&d.threads_source_id&&d.threads_source_language===lang)?{status:'published',post_id:d.threads_source_id}:socialCache.get(d.name)?.[key]?.[lang]||{};icon.dataset.state=state.status||'ready';icon.title=platform.label+' — '+(state.status||'ready');icon.setAttribute('aria-label',icon.title);icon.disabled=!socialReady||['published','publishing','uncertain'].includes(state.status);icon.onclick=()=>run(()=>publishSocial(d.name,lang,key));row.append(icon)}card.append(row);$('results').append(card)}}
async function publishSocial(name,lang,key){const platform=SOCIAL_PLATFORMS[key];await loadSocial();const state=socialCache.get(name)?.[key]?.[lang];if(['published','publishing','uncertain'].includes(state?.status))throw Error('Publication blocked by existing state');const f=await api(path(name)+ref),p=parse(decode(f)),body=p[lang].trim();if(p.threads_source_id&&p.threads_source_language===lang)throw Error('Imported Threads post already published');if(!body||Array.from(body).length>platform.maxLength)throw Error('Committed body must contain 1–'+platform.maxLength+' characters. Edit and commit the Thought first.');if(!window.confirm('Publish to '+platform.label+'?\n\n'+body))return;const rid=crypto.randomUUID();await api(repoApi+'/actions/workflows/'+platform.workflow+'/dispatches','POST',{ref:BRANCH,inputs:{filename:name,language:lang,source_sha:f.sha,request_id:rid}});const local=socialCache.get(name)||{};(local[key]??={})[lang]={status:'publishing',request_id:rid};socialCache.set(name,local);list();for(let i=0;i<150;i++){await new Promise(r=>setTimeout(r,2000));await loadSocial();const next=socialCache.get(name)?.[key]?.[lang];if(next?.request_id===rid&&next.status!=='publishing'){status('Threads: '+next.status+(next.error?' — '+next.error:''));return}if(next?.request_id!==rid){const pending=socialCache.get(name)||{};(pending[key]??={})[lang]={status:'publishing',request_id:rid};socialCache.set(name,pending);list()}}socialReady=false;list();throw Error('Publication result unavailable. Check Actions before retrying.')}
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
  files=listing.filter(x=>x.type==='file'&&x.name.endsWith('.md'));socialCache.clear();
  for(const [name,d] of sessionUpdates){if(files.some(f=>f.name===name&&f.sha===d.blobSha))index.set(name,d);else sessionUpdates.delete(name)}
  applyIndex(files.map(f=>index.get(f.name)).filter(Boolean));try{await loadSocial()}catch(err){status('Social state unavailable: '+err.message)}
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
function updateBodyCounts(){for(const lang of ['ko','en']){$(lang+'CharCount').textContent=Array.from($(lang).value.trim()).length.toLocaleString('en-US')+' chars'}}
function preview(){updateBodyCounts();updateSave();try{$('preview').textContent=serialize(original,fields())}catch(e){$('preview').textContent=e.message}}
function nextThoughtName(){const stem=pacificDate()+'-thought';const names=new Set(files.map(f=>f.name));let name=stem+'.md',n=2;while(names.has(name))name=stem+'-'+(n++)+'.md';return name}
function fill(f,name){importOrigin=null;$('importSource').textContent='';$('edit').reset();$('filename').value=name;$('filename').readOnly=!!sha;for(const k of ['koTitle','enTitle','ko','en'])$(k).value=f?.[k]||'';selected=uniqueTags((f?.tagsText||'').split('\n'));lastCommit=null;baseline=snapshot();renderTags();preview()}
function discard(){return !dirty||window.confirm('Discard unsaved changes?')}
async function run(fn){if(busy)return;busy=true;updateSave();const e=epoch;try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch){busy=false;committing=false;updateSave();if(!$('editor').hidden&& !$('writePanel').hidden&&document.activeElement===document.body)$('koTitle').focus()}}}
$('auth').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const t=$('token').value.trim();$('token').value='';if(!t.startsWith('github_pat_'))return status('Fine-grained PAT required');token=t;controller=new AbortController();started=Date.now();run(async()=>{try{status('Connecting…');await refresh();$('login').hidden=true;$('editor').hidden=false;fill(null,nextThoughtName());showTab('write');if(searchIndex.length===files.length)status('Connected. Write permission is checked only on commit.')}catch(err){logout('Connection failed: '+err.message)}})});
$('logout').onclick=()=>logout();$('search').oninput=list;$('scope').onchange=list;$('browseLanguage').onchange=list;$('refresh').onclick=()=>run(refresh);
$('new').onclick=()=>{if(busy||!discard())return;original=null;sha=null;loadedName=null;fill(null,nextThoughtName())};
function openDoc(name){return run(async()=>{if(!discard()||!name)return;const f=await api(path(name)+ref);if(f.encoding!=='base64')throw Error('Unsupported encoding');const source=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)));const p=parse(source);original=p;sha=f.sha;loadedName=name;fill(p,name);showTab('write');status('Loaded '+name)})}
$('edit').oninput=()=>{dirty=true;preview()};
$('edit').onsubmit=e=>{e.preventDefault();run(async()=>{if(!tagsReady)throw Error('Refresh tag catalog before saving');if(sha&&snapshot()===baseline)return;const name=$('filename').value;const url=path(name);if(sha&&name!==loadedName)throw Error('Cannot rename existing file');let content=serialize(original,fields());if(importOrigin){await loadSocial();if(await findImported(importOrigin.id))throw Error('Threads post already linked');content=content.replace('\n---\n','\nthreads_source_id: "'+importOrigin.id+'"\nthreads_source_language: '+importOrigin.lang+'\n---\n')}if(!window.confirm('Commit '+name+' to '+BRANCH+'?'))return;const submitted=snapshot();committing=true;updateSave();const bytes=new TextEncoder().encode(content);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const result=await api(url,'PUT',{message:(sha?'Update':'Add')+' thought: '+name,content:btoa(binary),branch:BRANCH,...(sha?{sha}:{})});sha=result.content.sha;loadedName=name;original=parse(content);importOrigin=null;$('importSource').textContent='';$('filename').readOnly=true;baseline=submitted;lastCommit={sha:result.commit.sha,time:new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',dateStyle:'medium',timeStyle:'long'}).format(new Date(result.commit.committer?.date||Date.now()))};committing=false;updateSave();status('Committed '+result.commit.sha+' to '+BRANCH);const modifiedText=original.lines.find(x=>x.startsWith('last_modified_at: '))?.slice(18)||'';
const record={...original,name,blobSha:sha,modifiedText,modified:Date.parse(modifiedText)||0};
sessionUpdates.set(name,record);files=[...files.filter(f=>f.name!==name),{name,sha,type:'file'}];applyIndex([...searchIndex.filter(d=>d.name!==name),record]);})};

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

let importPosts=[],importCursor='',importOrigin=null;
const from64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const to64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));
function linkedPost(id){for(const [name,state] of socialCache)for(const lang of ['ko','en'])if(String(state.threads?.[lang]?.post_id||'')===id)return name;return searchIndex.find(d=>String(d.threads_source_id||'')===id)?.name}
async function findImported(id){const linked=linkedPost(id);if(linked)return linked;const listing=await api(BASE+ref);for(const f of listing.filter(f=>f.type==='file'&&f.name.endsWith('.md'))){const indexed=searchIndex.find(d=>d.name===f.name&&d.blobSha===f.sha);if(indexed)continue;const doc=parse(decode(await api(path(f.name)+ref)));if(doc.threads_source_id===id)return f.name}return null}
function renderImports(){const root=$('importResults');root.replaceChildren();for(const p of importPosts){const card=document.createElement('div');card.className='search-result social-card';const body=document.createElement('div');body.style.whiteSpace='pre-wrap';body.textContent=p.text;const meta=document.createElement('div');meta.className='social-tags';meta.textContent=(p.timestamp||'')+' · '+Array.from(p.text.trim()).length+' chars';const linked=linkedPost(String(p.id));const b=tagButton(linked?'Open linked thought':'Import to editor',()=>{if(linked)return openDoc(linked);run(async()=>{await loadSocial();const existing=await findImported(String(p.id));if(existing){status('Already linked: '+existing);return}if(!discard())return;const lang=$('importLanguage').value;original=null;sha=null;loadedName=null;fill(null,nextThoughtName());importOrigin={id:String(p.id),lang};$(lang).value=p.text;$('importSource').textContent='Threads source: '+p.id+' ('+lang+')';preview();showTab('write');status('Imported draft. Add titles, translation and tags before committing.')})});card.append(body,meta,b);root.append(card)}$('importMore').hidden=!importCursor}
async function fetchImports(more){const e=epoch,rid=crypto.randomUUID();const keys=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt']);const publicKey=to64(await crypto.subtle.exportKey('spki',keys.publicKey));await api(repoApi+'/actions/workflows/thought-threads-import.yml/dispatches','POST',{ref:BRANCH,inputs:{request_id:rid,public_key:publicKey,cursor:more?importCursor:''}});for(let i=0;i<120;i++){await new Promise(r=>setTimeout(r,2000));if(e!==epoch||!check())return;let f;try{f=await api(repoApi+'/contents/import-results/'+rid+'.json?ref=thought-translation-results')}catch(err){if(err.message.startsWith('GitHub HTTP 404')){status('Waiting for Threads lookup… '+(i+1)*2+'s');continue}throw err}const envelope=JSON.parse(decode(f));const chunks=await Promise.all(envelope.chunks.map(c=>crypto.subtle.decrypt({name:'RSA-OAEP'},keys.privateKey,from64(c))));const bytes=new Uint8Array(chunks.reduce((n,c)=>n+c.byteLength,0));let offset=0;for(const c of chunks){bytes.set(new Uint8Array(c),offset);offset+=c.byteLength}const result=JSON.parse(new TextDecoder().decode(bytes));if(e!==epoch||!check())return;if(result.request_id!==rid||result.error)throw Error(result.error||'Invalid import response');importPosts=[...new Map([...(more?importPosts:[]),...result.posts].map(p=>[String(p.id),p])).values()];importCursor=result.cursor||'';renderImports();status('Loaded '+importPosts.length+' text posts');return}throw Error('Threads lookup timed out. Check Actions.')}
$('importRefresh').onclick=()=>run(()=>fetchImports(false));$('importMore').onclick=()=>run(()=>fetchImports(true));

/* Admin graph uses the same local Cytoscape library and tag/thought topology
   as the public Thoughts graph, but the live admin index and existing cards. */
// Update canvas colors without rebuilding the graph or changing its viewport.
function applyAdminGraphTheme(graph){
 if(!graph)return;
 const dark=document.documentElement.dataset.theme==='dark';
 graph.style()
 .selector('node').style({color:dark?'#e2e8f0':'#334155','text-background-color':dark?'#1b222d':'#fff','background-color':dark?'#94a3b8':'#94a3b8'})
 .selector('node[kind="tag"]').style({'background-color':dark?'#7999b8':'#364b60'})
 .selector('edge').style({'line-color':dark?'#8495ad':'#94a3b8'})
 .update();
}
document.addEventListener('admin-theme-change',()=>applyAdminGraphTheme(browseCy));
let browseCy=null,browseGraphKey='',browseGraphLoading=null,browseSelected=null,browseGraphTimer=null,browseGraphLimit=12;
const graphRoot=document.createElement('div');
graphRoot.id='thoughts-graph-ui';
graphRoot.innerHTML='<div class="tg-frame"><div class="tg-tools"><span>Thoughts graph</span><button type="button" data-action="fullscreen" aria-label="Toggle fullscreen" aria-pressed="false">⛶</button></div><div class="tg-stage"><div class="tg-canvas" aria-label="Thoughts network"></div><div class="tg-controls"><button type="button" data-action="in" aria-label="Zoom in">+</button><button type="button" data-action="out" aria-label="Zoom out">−</button><button type="button" data-action="reset" aria-label="Reset graph">⌂</button></div></div><div class="tg-footer"><span class="tg-legend"><i></i> Thought <i></i> Tag</span><span class="tg-status" role="status">Loading…</span></div></div>';
const graphCanvas=graphRoot.querySelector('.tg-canvas'),graphFrame=graphRoot.querySelector('.tg-frame'),graphStatus=graphRoot.querySelector('.tg-status');
const graphToggle=document.createElement('button');graphToggle.type='button';graphToggle.textContent='Hide graph';graphToggle.setAttribute('aria-pressed','true');
$('searchCount').before(graphToggle,graphRoot);
const graphMore=document.createElement('button');graphMore.type='button';graphMore.textContent='Load more';graphMore.hidden=true;$('results').after(graphMore);
const graphCSS=document.createElement('link');graphCSS.rel='stylesheet';graphCSS.href='/assets/css/thoughts-graph.css';document.head.append(graphCSS);
function clearBrowseGraph(){clearTimeout(browseGraphTimer);browseCy?.destroy();browseCy=null;browseGraphKey='';browseSelected=null;browseGraphLimit=12;graphStatus.textContent='Loading…';graphMore.hidden=true;}
function graphAllows(name){if(!browseCy||graphRoot.hidden)return true;const n=browseCy.getElementById('thought:'+name);if(!n.length||n.hasClass('dim'))return false;const p=n.renderedPosition();return p.x>=0&&p.y>=0&&p.x<=graphCanvas.clientWidth&&p.y<=graphCanvas.clientHeight;}
function scheduleBrowseCards(){clearTimeout(browseGraphTimer);browseGraphTimer=setTimeout(()=>{browseGraphLimit=12;list()},150);}
function highlightBrowseGraph(){if(!browseCy)return;const q=$('search').value.trim().toLowerCase();browseCy.elements().removeClass('dim focus neighbor match');if(browseSelected){const near=browseSelected.data('kind')==='thought'?browseSelected.closedNeighborhood().union(browseSelected.neighborhood('node').neighborhood()):browseSelected.closedNeighborhood();browseCy.elements().difference(near).addClass('dim');browseSelected.addClass('focus');browseSelected.neighborhood('node').addClass('neighbor')}else if(q){const matches=browseCy.nodes().filter(n=>n.data('label').toLowerCase().includes(q));matches.addClass('match');/* Existing full-text search remains authoritative for cards. */}}
function syncBrowseGraph(){if(graphRoot.hidden)return;const lang=$('browseLanguage').value;const key=JSON.stringify([lang,searchIndex.map(d=>[d.name,d[lang+'Title'],d.tagsText])]);if(browseCy&&key===browseGraphKey){highlightBrowseGraph();return}if(browseGraphLoading)return;const e=epoch;browseGraphLoading=(async()=>{try{if(!window.cytoscape)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/assets/js/cytoscape.min.js';script.onload=resolve;script.onerror=()=>reject(Error('Graph library unavailable'));document.head.append(script)});if(e!==epoch||$('browsePanel').hidden||graphRoot.hidden)return;clearBrowseGraph();const elements=[],tags=new Map();for(const d of searchIndex){const id='thought:'+d.name;elements.push({data:{id,label:d[lang+'Title']||d.name,kind:'thought'}});for(const tag of new Set(d.tagsText.split('\n').filter(Boolean))){const tid='tag:'+tag;tags.set(tid,(tags.get(tid)||0)+1);elements.push({data:{id:'edge:'+elements.length,source:id,target:tid}})}}for(const [id,count] of tags)elements.push({data:{id,label:id.slice(4),kind:'tag',size:Math.min(32,12+4*Math.sqrt(count))}});browseCy=window.cytoscape({container:graphCanvas,elements,minZoom:.25,maxZoom:3,wheelSensitivity:.2,style:[{selector:'node',style:{'background-color':'#94a3b8',width:8,height:8,label:'','font-size':11,'text-valign':'bottom','text-margin-y':6,color:'#334155','text-wrap':'wrap','text-max-width':130,'text-background-color':'#fff','text-background-opacity':.9}},{selector:'node[kind="tag"]',style:{'background-color':'#364b60',width:'data(size)',height:'data(size)',label:'data(label)','font-weight':'bold'}},{selector:'node.hover-label, node.focus, node.neighbor, node.match',style:{label:'data(label)'}},{selector:'edge',style:{width:.75,'line-color':'#94a3b8',opacity:.4}},{selector:'.dim',style:{opacity:.12}},{selector:'node.dim',style:{label:''}},{selector:'.focus, .match',style:{'border-width':2,'border-color':'#7895b2'}}],layout:{name:'cose',animate:false,fit:true,padding:35,randomize:true}});applyAdminGraphTheme(browseCy);browseGraphKey=key;browseCy.on('mouseover','node',ev=>ev.target.addClass('hover-label'));browseCy.on('mouseout','node',ev=>ev.target.removeClass('hover-label'));browseCy.on('tap','node',ev=>{browseSelected=ev.target;highlightBrowseGraph();scheduleBrowseCards()});browseCy.on('tap',ev=>{if(ev.target===browseCy){browseSelected=null;highlightBrowseGraph();scheduleBrowseCards()}});browseCy.on('viewport dragfree resize',scheduleBrowseCards);graphStatus.textContent=searchIndex.length+' Thoughts · '+tags.size+' Tags';highlightBrowseGraph();scheduleBrowseCards()}catch(err){clearBrowseGraph();graphStatus.textContent='Graph unavailable — list remains available';}finally{browseGraphLoading=null}})();}
graphToggle.onclick=()=>{graphRoot.hidden=!graphRoot.hidden;graphToggle.textContent=graphRoot.hidden?'Show graph':'Hide graph';graphToggle.setAttribute('aria-pressed',String(!graphRoot.hidden));if(!graphRoot.hidden&&browseCy){browseCy.resize();browseCy.fit(undefined,35)}list()};
graphMore.onclick=()=>{browseGraphLimit+=12;list()};
graphRoot.querySelectorAll('[data-action]').forEach(b=>b.onclick=async()=>{const a=b.dataset.action;if(a==='fullscreen'){try{if(document.fullscreenElement===graphFrame)await document.exitFullscreen();else if(graphFrame.requestFullscreen)await graphFrame.requestFullscreen();else graphFrame.classList.toggle('tg-expanded')}catch{graphFrame.classList.toggle('tg-expanded')}return}if(!browseCy)return;if(a==='reset'){browseSelected=null;$('search').value='';highlightBrowseGraph();browseCy.fit(undefined,35);list();return}browseCy.zoom({level:Math.max(browseCy.minZoom(),Math.min(browseCy.maxZoom(),browseCy.zoom()*(a==='in'?1.2:1/1.2))),renderedPosition:{x:graphCanvas.clientWidth/2,y:graphCanvas.clientHeight/2}})});
function resizeBrowseGraph(){if(browseCy&&!$('browsePanel').hidden&&!graphRoot.hidden){browseCy.resize();scheduleBrowseCards()}}
document.addEventListener('fullscreenchange',resizeBrowseGraph);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&graphFrame.classList.contains('tg-expanded')){graphFrame.classList.remove('tg-expanded');resizeBrowseGraph()}});
if(window.ResizeObserver)new ResizeObserver(resizeBrowseGraph).observe(graphCanvas);
$('search').addEventListener('input',()=>{browseSelected=null;browseGraphLimit=12;list()});
