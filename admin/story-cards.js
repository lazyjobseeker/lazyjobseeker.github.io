// Private Story Cards: shared Admin API session, private-only repository, no browser persistence.
const $=id=>document.getElementById(id);
const API='https://api.github.com/repos/lazyjobseeker/';
const TYPES=['chapter','sequence','episode','character','worldbuilding','foreshadowing'];
const PHASES=['brainstorming','outlined','drafting','revising','complete'];
const fields={story:'storyProject',title:'storyTitle',type:'storyType',parent:'storyParent',order:'storyOrder',status:'storyPhase',tags:'storyTags',targetEpisodes:'storyTarget',initial:'storyInitial',event:'storyEvent',final:'storyFinal',notes:'storyNotes',manuscript:'storyManuscript'};
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let adminApi=null,base=null,branch=null,repoId=null,epoch=0,busy=false,cards=[],current=null,baseline=null;
const status=s=>{$('storyStatus').textContent=s};
const path=id=>{if(!idPattern.test(id))throw Error('Invalid card ID');return '/contents/story-cards/'+id+'.json'};
function active(){return Boolean(adminApi&&base)}
export function clearStories(message=''){
  epoch++;adminApi=null;base=null;branch=null;repoId=null;busy=false;cards=[];current=null;baseline=null;
  $('storyWorkspace').hidden=true;$('storyEdit').reset();$('storyEdit').hidden=true;$('storyParent').replaceChildren();$('storyId').textContent='';$('storySearch').value='';$('storyFilter').value='';$('storyList').replaceChildren();$('storyMetrics').textContent='';setBusy(false);status(message);
}
function setBusy(value){busy=value;for(const el of $('storyPanel').querySelectorAll('input,textarea,select,button'))el.disabled=value;}
async function run(fn){if(busy)return;const e=epoch;setBusy(true);try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch)setBusy(false)}}
async function request(suffix='',method='GET',body,allowMissing=false){
  if(!active())throw Error('Admin login required');const e=epoch;
  const data=await adminApi(base+suffix,method,body,allowMissing);
  if(e!==epoch||!active())throw Error('Session ended');return data;
}
async function verify(){const r=await request();if(r.private!==true||r.visibility!=='private'||r.full_name.toLowerCase()!==('lazyjobseeker/'+decodeURIComponent(base.slice(API.length))).toLowerCase()||(repoId!==null&&r.id!==repoId)){const api=adminApi;clearStories('Connection refused: repository must remain private and unchanged.');adminApi=api;throw Error('Private repository required')}repoId=r.id;if(!branch)branch=r.default_branch;if(typeof branch!=='string'||!branch)throw Error('Initialize the repository first')}
const ref=()=>'?ref='+encodeURIComponent(branch);
function decode(f){if(f.encoding!=='base64')throw Error('Unsupported file encoding');return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)))}
function encode(s){const bytes=new TextEncoder().encode(s);if(bytes.length>700000)throw Error('Card too large (700 KB limit)');let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary)}
function validate(c,id){
  if(!c||c.version!==1||c.id!==id||!idPattern.test(id)||!TYPES.includes(c.type)||!PHASES.includes(c.status))throw Error('Invalid story card: '+id);
  for(const k of ['story','title','parent','tags','initial','event','final','notes','manuscript'])if(typeof c[k]!=='string')throw Error('Invalid field '+k);
  if(!c.story.trim()||!c.title.trim()||c.story.length>120||c.title.length>200||!Number.isSafeInteger(c.order)||c.order<0||c.order>100000||!Number.isSafeInteger(c.targetEpisodes)||c.targetEpisodes<0||c.targetEpisodes>10000||c.parent&&!idPattern.test(c.parent))throw Error('Invalid card metadata');
  return c;
}
function formCard(){const c={version:1,id:current.id};for(const [key,id] of Object.entries(fields))c[key]=['order','targetEpisodes'].includes(key)?Number($(id).value):$(id).value;return c}
function discard(){return !current||JSON.stringify(formCard())===baseline||window.confirm('Discard unsaved Story Card changes?')}
function parentOptions(selected=''){const root=$('storyParent');root.replaceChildren(new Option('Unassigned / root',''));const type=$('storyType').value,project=$('storyProject').value;const expected=type==='sequence'?'chapter':type==='episode'?'sequence':null;if(expected)for(const c of cards.filter(c=>c.type===expected&&c.story===project&&c.id!==current?.id))root.add(new Option(c.title,c.id));if(selected&&!Array.from(root.options).some(o=>o.value===selected)){const opt=new Option('Invalid or missing parent',selected);root.add(opt)}root.value=selected}
function openCard(c,sha=null){current={id:c.id,sha};$('storyEdit').hidden=false;$('storyId').textContent=c.id;for(const [key,id] of Object.entries(fields))if(key!=='parent')$(id).value=c[key];parentOptions(c.parent);baseline=JSON.stringify(formCard());}
function render(){const q=$('storySearch').value.trim().toLowerCase(),type=$('storyFilter').value;const root=$('storyList');root.replaceChildren();$('storyMetrics').textContent= TYPES.map(t=>t+': '+cards.filter(c=>c.type===t).length).join(' · ')+' · '+cards.filter(c=>c.status==='complete').length+' complete';for(const c of [...cards].sort((a,b)=>a.story.localeCompare(b.story)||TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.order-b.order||a.title.localeCompare(b.title))){if(type&&type!==c.type||q&&!Object.values(c).join(' ').toLowerCase().includes(q))continue;const b=document.createElement('button');b.type='button';b.className='search-result';const title=document.createElement('span');title.className='result-title';title.textContent=c.title;const meta=document.createElement('span');meta.className='result-meta';meta.textContent=c.story+' · '+c.type+' · '+c.order+' · '+c.status;b.append(title,meta);b.onclick=()=>run(async()=>{if(!discard())return;await verify();const f=await request(path(c.id)+ref());openCard(validate(JSON.parse(decode(f)),c.id),f.sha);status('Loaded private card')});root.append(b)}}
async function refresh(){await verify();const root=await request('/contents'+ref());if(!Array.isArray(root))throw Error('Cannot verify Contents access');const listing=root.some(f=>f.name==='story-cards')?await request('/contents/story-cards'+ref()):null;if(listing!==null&&!Array.isArray(listing))throw Error('Invalid card directory');if(listing&&listing.length>=1000)throw Error('Card directory limit reached; refusing partial index');const files=(listing||[]).filter(f=>f.type==='file'&&f.name.endsWith('.json'));const next=[];for(let i=0;i<files.length;i+=6){const batch=await Promise.all(files.slice(i,i+6).map(async f=>{const id=f.name.slice(0,-5);const data=await request(path(id)+ref());return validate(JSON.parse(decode(data)),id)}));next.push(...batch)}cards=next;render();status('Loaded '+cards.length+' private cards')}
async function loadRepository(api){
  if(busy||!discard())return;
  const name=$('storyRepo').value.trim();
  clearStories();adminApi=api;
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)||name.toLowerCase()==='lazyjobseeker.github.io'){status('Choose a separate private repository.');return}
  base=API+encodeURIComponent(name);
  await run(async()=>{try{await refresh();$('storyWorkspace').hidden=false}catch(err){clearStories('Card loading refused: '+err.message+' — check Admin PAT repository and Contents permissions.');adminApi=api}});
}
export function showStories(api){if(!adminApi){adminApi=api;loadRepository(api)}}
$('storyLoad').onclick=()=>{if(adminApi)loadRepository(adminApi)};
$('storyRefresh').onclick=()=>run(async()=>{if(!discard())return;try{await refresh()}catch(err){const api=adminApi;clearStories('Card loading refused: '+err.message);adminApi=api;return}current=null;baseline=null;$('storyEdit').reset();$('storyEdit').hidden=true;$('storyId').textContent=''});
$('storyNew').onclick=()=>{if(!active()||!discard())return;const c={version:1,id:crypto.randomUUID(),story:'',title:'',type:'sequence',parent:'',order:0,status:'brainstorming',tags:'',targetEpisodes:4,initial:'',event:'',final:'',notes:'',manuscript:''};openCard(c);$('storyTitle').focus()};
$('storySearch').oninput=render;$('storyFilter').onchange=render;
$('storyType').onchange=()=>parentOptions();$('storyProject').oninput=()=>parentOptions($('storyParent').value);
$('storyEdit').onsubmit=e=>{e.preventDefault();if(!current)return;run(async()=>{const c=validate(formCard(),current.id);if(c.parent){const p=cards.find(x=>x.id===c.parent);if(!p||p.story!==c.story||!((c.type==='sequence'&&p.type==='chapter')||(c.type==='episode'&&p.type==='sequence')))throw Error('Choose a valid parent in the same story')}if(cards.some(x=>x.parent===c.id&&(x.story!==c.story||!((c.type==='chapter'&&x.type==='sequence')||(c.type==='sequence'&&x.type==='episode')))))throw Error('Move child cards before changing parent type or story');if(current.sha&&JSON.stringify(c)===baseline)return status('No changes');if(!window.confirm('Commit this card to the private repository?'))return;await verify();const body={message:'Save story card '+c.id,content:encode(JSON.stringify(c,null,2)+'\n'),branch};if(current.sha)body.sha=current.sha;const result=await request(path(c.id),'PUT',body);current.sha=result.content.sha;baseline=JSON.stringify(c);cards=cards.filter(x=>x.id!==c.id);cards.push(c);render();status('Private commit: '+result.commit.sha)})};
window.addEventListener('pagehide',()=>clearStories());window.addEventListener('pageshow',e=>{if(e.persisted)clearStories()});window.addEventListener('beforeunload',e=>{if(current&&JSON.stringify(formCard())!==baseline){e.preventDefault();e.returnValue=''}});
