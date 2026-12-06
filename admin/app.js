import {parse,serialize} from './parser.js';
const BRANCH='feature/thoughts-editor',BASE='https://api.github.com/repos/lazyjobseeker/lazyjobseeker.github.io/contents/_thoughts';
const $=id=>document.getElementById(id);
let token=null,epoch=0,last=0,started=0,controller=null,files=[],original=null,sha=null,loadedName=null,dirty=false,busy=false;
const idle=600000,max=86400000;
function status(s){$('status').textContent=s}
function logout(reason='Logged out. Revoke your token on GitHub now.'){epoch++;controller?.abort();token=null;controller=null;files=[];original=null;sha=null;loadedName=null;dirty=false;busy=false;$('auth').reset();$('edit').reset();$('docs').replaceChildren();$('preview').textContent='';$('editor').hidden=true;$('login').hidden=false;status(reason)}
function check(){if(token&&(Date.now()-last>=idle||Date.now()-started>=max)){logout('Session expired. Revoke your token on GitHub.');return false}return !!token}
for(const e of ['pointerdown','keydown','touchstart'])document.addEventListener(e,()=>{if(check())last=Date.now()},{passive:true});
setInterval(check,1000);document.addEventListener('visibilitychange',check);window.addEventListener('pagehide',()=>logout());window.addEventListener('pageshow',e=>{if(e.persisted)logout()});
function path(name){if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(name)||name.includes('..'))throw Error('Invalid filename');return BASE+'/'+encodeURIComponent(name)}
async function api(url,method='GET',body){if(!check())throw Error('Login required');const e=epoch;const r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal,cache:'no-store',redirect:'error'});if(e!==epoch||!check())throw Error('Session ended');if(!r.ok)throw Error('GitHub HTTP '+r.status+(r.status===409||r.status===422?' — conflict or invalid request; reload before retrying.':''));return r.json()}
const ref='?ref='+encodeURIComponent(BRANCH);
function list(){const q=$('search').value.toLowerCase();$('docs').replaceChildren(...files.filter(x=>x.name.toLowerCase().includes(q)).map(x=>new Option(x.name,x.name)))}
async function refresh(){files=(await api(BASE+ref)).filter(x=>x.type==='file'&&x.name.endsWith('.md'));list()}
function fields(){return {koTitle:$('koTitle').value,enTitle:$('enTitle').value,tagsText:$('tags').value,ko:$('ko').value,en:$('en').value}}
function preview(){try{$('preview').textContent=serialize(original,fields())}catch(e){$('preview').textContent=e.message}}
function fill(f,name){$('edit').reset();$('filename').value=name;$('filename').readOnly=!!sha;for(const k of ['koTitle','enTitle','ko','en'])$(k).value=f?.[k]||'';$('tags').value=f?.tagsText||'';dirty=false;preview()}
function discard(){return !dirty||window.confirm('Discard unsaved changes?')}
async function run(fn){if(busy)return;busy=true;const e=epoch;try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch)busy=false}}
$('auth').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const t=$('token').value.trim();$('token').value='';if(!t.startsWith('github_pat_'))return status('Fine-grained PAT required');token=t;controller=new AbortController();last=started=Date.now();run(async()=>{try{await refresh();$('login').hidden=true;$('editor').hidden=false;fill(null,new Date().toISOString().slice(0,10)+'-thought.md');status('Connected. Write permission is checked only on commit.')}catch(err){logout('Connection failed: '+err.message)}})});
$('logout').onclick=()=>logout();$('search').oninput=list;$('refresh').onclick=()=>run(refresh);
$('new').onclick=()=>{if(busy||!discard())return;original=null;sha=null;loadedName=null;fill(null,new Date().toISOString().slice(0,10)+'-thought.md')};
$('open').onclick=()=>run(async()=>{if(!discard()||!$('docs').value)return;const name=$('docs').value;const f=await api(path(name)+ref);if(f.encoding!=='base64')throw Error('Unsupported encoding');const source=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)));const p=parse(source);original=p;sha=f.sha;loadedName=name;fill(p,name);status('Loaded '+name)});
$('edit').oninput=()=>{dirty=true;preview()};
$('edit').onsubmit=e=>{e.preventDefault();run(async()=>{const name=$('filename').value;const url=path(name);if(sha&&name!==loadedName)throw Error('Cannot rename existing file');const content=serialize(original,fields());if(!window.confirm('Commit '+name+' to '+BRANCH+'?'))return;const bytes=new TextEncoder().encode(content);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const result=await api(url,'PUT',{message:(sha?'Update':'Add')+' thought: '+name,content:btoa(binary),branch:BRANCH,...(sha?{sha}:{})});sha=result.content.sha;loadedName=name;original=parse(content);$('filename').readOnly=true;dirty=false;status('Committed '+result.commit.sha+' to '+BRANCH);await refresh()})};
