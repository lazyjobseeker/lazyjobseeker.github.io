// Private Story Cards: shared Admin API session, private-only repository, no browser persistence.
const $=id=>document.getElementById(id);
const API='https://api.github.com/repos/lazyjobseeker/';
const TYPES=['chapter','sequence','episode','character','worldbuilding','foreshadowing','seed'];
const SEED_STORY='Seed';
const isSeed=c=>c?.type==='seed';
const sameTagScope=(c,seedScope)=>isSeed(c)===seedScope;
const PHASES=['brainstorming','outlined','drafting','revising','complete'];
const fields={story:'storyProject',title:'storyTitle',type:'storyType',parent:'storyParent',order:'storyOrder',status:'storyPhase',tags:'storyTags',targetEpisodes:'storyTarget',notes:'storyNotes',manuscript:'storyManuscript'};
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let adminApi=null,base=null,branch=null,repoId=null,epoch=0,busy=false,cards=[],current=null,baseline=null;
const pending=new Map(), originals=new Map(), deletedCards=new Map();
let structuralBase=null,insertionPending=false,reclassificationPending=false;
function hasStructuralChanges(){return insertionPending||reclassificationPending||deletedCards.size>0}
function stagedCount(){return pending.size+deletedCards.size}
function clearStructuralDrafts(){deletedCards.clear();structuralBase=null;insertionPending=false;reclassificationPending=false}
function captureStructuralBase(){if(!structuralBase)structuralBase=new Map([...originals].map(([id,v])=>[id,v.sha]))}
function releaseStructuralBase(){if(!hasStructuralChanges())structuralBase=null}
let storyCommitDialog=null;
// Optional v1 field. Only Episodes may carry nonempty sourceSeeds.
function sourceIds(c){return c?.sourceSeeds??[]}
function validateSourceIds(c){
 const ids=sourceIds(c);
 if((c.sourceSeeds!==undefined&&!Array.isArray(c.sourceSeeds))||!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!idPattern.test(id)||id===c.id)||new Set(ids).size!==ids.length||(c.type!=='episode'&&ids.length))throw Error('Invalid sourceSeeds: '+c.id);
 return [...ids];
}
function derivedEpisodes(seedId,all){return all.filter(c=>c.type==='episode'&&sourceIds(c).includes(seedId))}
function validateSourceReferences(c,all){
 for(const id of sourceIds(c))if(!all.some(x=>x.id===id&&isSeed(x)))throw Error('Missing or non-Seed source '+id+' for '+c.title);
}
function legacySourceCandidates(c,all){
 if(c.type!=='episode'||sourceIds(c).length)return [];
 const section=c.notes.match(/^## Source Seeds \/ 근원 시드\r?\n([\s\S]*)/m);
 if(section){const block=section[1].split(/\r?\n\s*\r?\n|\r?\n## /)[0];const ids=[...block.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map(m=>m[0]);return [...new Set(ids)].filter(id=>all.some(x=>isSeed(x)&&x.id===id))}
 const title=c.notes.match(/^## Source Seed\r?\n([^\r\n]+)(?:\r?\n|$)/m)?.[1]?.trim();
 const matches=title?all.filter(x=>isSeed(x)&&x.title===title):[];
 return matches.length===1?[matches[0].id]:[];
}
const tagField=$('storyTags'),tagLabel=tagField.closest('label');
tagLabel.hidden=true;
const tagPicker=document.createElement('fieldset');
const tagLegend=document.createElement('legend');tagLegend.textContent='Characters / tags';
const tagSelected=document.createElement('div');tagSelected.className='tag-list';
const tagSearch=document.createElement('input');tagSearch.type='search';tagSearch.placeholder='Search existing tags';tagSearch.autocomplete='off';tagSearch.setAttribute('aria-label','Search existing tags');
const tagSuggestions=document.createElement('select');tagSuggestions.setAttribute('aria-label','Similar existing tags');tagSuggestions.hidden=true;
const tagAvailable=document.createElement('div');tagAvailable.className='tag-list';
const tagCreate=document.createElement('button');tagCreate.type='button';tagCreate.hidden=true;
const tagHint=document.createElement('p');tagHint.setAttribute('role','status');
const tagManager=document.createElement('div');tagManager.className='bar';
const tagManageSelect=document.createElement('select');tagManageSelect.setAttribute('aria-label','Existing tag to rename');
const tagRename=document.createElement('button');tagRename.type='button';tagRename.textContent='Rename / merge tag across cards';
tagManager.append(tagManageSelect,tagRename);
tagPicker.append(tagLegend,tagSelected,tagSearch,tagSuggestions,tagAvailable,tagCreate,tagHint,tagManager);tagLabel.after(tagPicker);
const tagKey=t=>t.normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase();
function tagParts(value){return value.split(',').map(t=>t.trim()).filter(Boolean)}
function uniqueStoryTags(values){const found=new Map();for(const t of values){const k=tagKey(t);if(k&&!found.has(k))found.set(k,t.trim())}return [...found.values()]}
function isAggregate(c){return c?.type==='chapter'||c?.type==='sequence'}
function effectiveCards(){if(!current)return cards;const live=formCard();return [...cards.filter(c=>c.id!==live.id),live]}
function orderedChildren(c,all){return all.filter(x=>x.parent===c.id&&x.story===c.story&&(c.type==='chapter'?['sequence','episode'].includes(x.type):x.type==='episode')).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id))}
function episodeChildren(c,all=effectiveCards()){return orderedChildren(c,all).flatMap(x=>x.type==='episode'?[x]:episodeChildren(x,all))}

// Narrative navigation uses the same ordering and hierarchy as the Chapter preview.
function narrativeEpisodes(story,all){
 const chapters=all.filter(c=>c.type==='chapter'&&c.story===story&&!c.parent).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
 return chapters.flatMap(chapter=>episodeChildren(chapter,all));
}
function episodeNeighbors(c,all){
 if(c?.type!=='episode')return {prev:null,next:null};
 const episodes=narrativeEpisodes(c.story,all),i=episodes.findIndex(ep=>ep.id===c.id);
 if(i>=0)return {prev:episodes[i-1]||null,next:episodes[i+1]||null};
 const parent=narrativeParent(c,all),siblings=parent?orderedChildren(parent,all).filter(x=>x.type==='episode'):[],j=siblings.findIndex(x=>x.id===c.id);
 return j<0?{prev:null,next:null}:{prev:siblings[j-1]||null,next:siblings[j+1]||null};
}
// Up navigation follows the current form's immediate, valid narrative parent.
function narrativeParent(c,all){
 if(!c?.parent||!['episode','sequence'].includes(c.type))return null;
 const p=all.find(x=>x.id===c.parent&&x.id!==c.id&&x.story===c.story);
 return p&&(p.type==='chapter'||(c.type==='episode'&&p.type==='sequence'))?p:null;
}
// Preserve narrative order, searching the smallest contiguous affected range.
function planEpisodeInsertion(siblings,anchorId,direction,newId){
 const at=siblings.findIndex(c=>c.id===anchorId);
 if(at<0||!['before','after'].includes(direction)||siblings.some(c=>c.id===newId))throw Error('Invalid insertion position');
 const index=at+(direction==='after'?1:0),items=siblings.slice();
 items.splice(index,0,{id:newId,order:null});
 const desiredNew=siblings[at].order+(direction==='after'?1:-1);
 for(let width=0;width<items.length;width++){
   let best=null;
   for(let left=Math.max(0,index-width);left<=Math.min(index,items.length-1-width);left++){
     const right=left+width,lo=left?items[left-1].order+1:0,hi=right+1<items.length?items[right+1].order-1:100000;
     if(hi-lo<width)continue;
     let previous=lo-1,order=null,distance=0;const changes=[];
     for(let j=left;j<=right;j++){
       const item=items[j],desired=item.id===newId?desiredNew:item.order;
       const value=Math.max(previous+1,Math.min(hi-(right-j),desired));
       previous=value;
       if(item.id===newId)order=value;
       else if(value!==item.order){changes.push({...item,order:value});distance+=Math.abs(value-item.order)}
     }
     if(!best||changes.length<best.changes.length||(changes.length===best.changes.length&&distance<best.distance))best={order,changes,distance};
   }
   if(best)return best;
 }
 throw Error('No available integer Order in this parent');
}
function deletionBlockers(id,all){
 return all.filter(c=>c.id!==id&&(c.parent===id||sourceIds(c).includes(id)));
}
function assertCardGraph(all){
 const byId=new Map(all.map(c=>[c.id,c]));
 if(byId.size!==all.length)throw Error('Duplicate card ID');
 for(const c of all){
   if(c.parent){
     const p=byId.get(c.parent);
     if(!p||p.id===c.id||p.story!==c.story||!((c.type==='sequence'&&p.type==='chapter')||(c.type==='episode'&&['chapter','sequence'].includes(p.type))))throw Error('Invalid parent for '+c.title);
   }
   validateSourceReferences(c,all);
 }
}
function assertStructuralSnapshot(snapshot,listing){
 if(!snapshot||!Array.isArray(listing)||listing.length>=1000)throw Error('Cannot verify complete remote Story Card directory; drafts retained.');
 const actual=new Map();
 for(const f of listing.filter(f=>f.type==='file'&&f.name.endsWith('.json'))){
   const id=f.name.slice(0,-5);
   if(!idPattern.test(id)||typeof f.sha!=='string'||actual.has(id))throw Error('Invalid remote Story Card listing; drafts retained.');
   actual.set(id,f.sha);
 }
 if(actual.size!==snapshot.size||[...snapshot].some(([id,sha])=>actual.get(id)!==sha))throw Error('Remote Story Cards changed since structural staging. Drafts retained; copy your edits before refreshing. No commit made.');
}
function displayedTags(c,all=effectiveCards()){return isAggregate(c)?uniqueStoryTags(episodeChildren(c,all).flatMap(x=>tagParts(x.tags))):uniqueStoryTags(tagParts(c.tags))}
function parseManuscriptAnnotations(raw){
 const marker=/<!-- @note(?=\s|-->|$)/g,ranges=[];let clean='',cursor=0,match;
 while((match=marker.exec(raw))){
  const start=match.index,bodyStart=marker.lastIndex,close=raw.indexOf('-->',bodyStart);
  const nested=marker.exec(raw);
  if(close<0||(nested&&nested.index<close))return {clean:clean+raw.slice(cursor),ranges,error:{start,message:close<0?'Unclosed annotation':'Nested annotation'}};
  const end=close+3;clean+=raw.slice(cursor,start);ranges.push({start,end,bodyStart,bodyEnd:close});cursor=end;marker.lastIndex=end;
 }
 return {clean:clean+raw.slice(cursor),ranges,error:null};
}
function cleanManuscript(raw){return parseManuscriptAnnotations(raw).clean}
function countManuscriptChars(raw){return Array.from(cleanManuscript(raw)).length}
function assertAnnotationSyntax(raw){const issue=parseManuscriptAnnotations(raw).error;if(issue)throw Error(issue.message+' at character '+(issue.start+1)+'. Repair the annotation before staging or committing.')}
function displayedManuscript(c,all=effectiveCards()){return isAggregate(c)?episodeChildren(c,all).map(x=>cleanManuscript(x.manuscript)).join(''):cleanManuscript(c.manuscript)}
function tagCatalog(seedScope=isSeed(current?formCard():null)){const map=new Map();for(const c of effectiveCards().filter(c=>!isAggregate(c)&&sameTagScope(c,seedScope)))for(const t of uniqueStoryTags(tagParts(c.tags))){const k=tagKey(t);if(!map.has(k))map.set(k,{tag:t,count:0});map.get(k).count++}if(current&&!isAggregate(formCard())&&sameTagScope(formCard(),seedScope))for(const t of tagParts(tagField.value)){const k=tagKey(t);if(!map.has(k))map.set(k,{tag:t,count:0})}return map}
function tagDistance(a,b){const x=Array.from(a),y=Array.from(b);let prev=Array.from({length:y.length+1},(_,i)=>i);for(let i=0;i<x.length;i++){const row=[i+1];for(let j=0;j<y.length;j++)row.push(Math.min(row[j]+1,prev[j+1]+1,prev[j]+(x[i]===y[j]?0:1)));prev=row}return prev[y.length]}
function tagMatches(a,b){const x=tagKey(a).replace(/[\s_\-]/gu,''),y=tagKey(b).replace(/[\s_\-]/gu,'');return !!x&&!!y&&(x.includes(y)||y.includes(x)||tagDistance(x,y)<=(Math.max(x.length,y.length)>=5?2:1))}
const tagSizeKey='story-card-tag-size-v1';
const defaultTagSize={font:16,x:14,y:9};
const tagSizeLimits={font:[10,22],x:[2,24],y:[1,16]};
function sanitizeTagSize(value){const result={...defaultTagSize};for(const [key,[min,max]] of Object.entries(tagSizeLimits)){const n=value?.[key];if(typeof n==='number'&&Number.isFinite(n))result[key]=Math.max(min,Math.min(max,Math.round(n)))}return result}
function loadTagSize(){try{return sanitizeTagSize(JSON.parse(localStorage.getItem(tagSizeKey)))}catch{return {...defaultTagSize}}}
let tagSize=loadTagSize();
const tagSizeOpen=document.createElement('button');tagSizeOpen.type='button';tagSizeOpen.textContent='Tag size ⚙';tagSizeOpen.setAttribute('aria-haspopup','dialog');tagLegend.append(' ',tagSizeOpen);
const tagSizeDialog=document.createElement('dialog');tagSizeDialog.setAttribute('aria-label','Tag button size settings');tagPicker.append(tagSizeDialog);
const tagSizeHeading=document.createElement('h3');tagSizeHeading.textContent='Tag button size';tagSizeDialog.append(tagSizeHeading);
const tagSizeControls={};
for(const [key,title] of Object.entries({font:'Font size',x:'Horizontal padding',y:'Vertical padding'})){
 const label=document.createElement('label'),readout=document.createElement('span'),input=document.createElement('input');
 input.type='range';input.min=tagSizeLimits[key][0];input.max=tagSizeLimits[key][1];input.step='1';input.setAttribute('aria-label',title);
 label.append(title+' — ',readout,input);tagSizeDialog.append(label);tagSizeControls[key]={input,readout};
 input.addEventListener('input',()=>{tagSize={...tagSize,[key]:Number(input.value)};applyTagSize()});
}
const tagSizePreview=document.createElement('div');tagSizePreview.className='tag-list';
for(const title of ['Example tag ×','+ Another tag (3)']){const b=document.createElement('button');b.type='button';b.textContent=title;b.tabIndex=-1;tagSizePreview.append(b)}
const tagSizeStatus=document.createElement('p');tagSizeStatus.setAttribute('role','status');
const tagSizeReset=document.createElement('button');tagSizeReset.type='button';tagSizeReset.textContent='Reset to default';
const tagSizeClose=document.createElement('button');tagSizeClose.type='button';tagSizeClose.textContent='Done';
tagSizeDialog.append(tagSizePreview,tagSizeStatus,tagSizeReset,tagSizeClose);
function styleTagButton(b){b.style.fontSize=tagSize.font+'px';b.style.padding=tagSize.y+'px '+tagSize.x+'px';return b}
function applyTagSize(save=true){
 for(const [key,{input,readout}] of Object.entries(tagSizeControls)){input.value=String(tagSize[key]);readout.textContent=tagSize[key]+' px'}
 for(const root of [tagSelected,tagAvailable,tagSizePreview])for(const b of root.querySelectorAll('button'))styleTagButton(b);
 if(save){try{localStorage.setItem(tagSizeKey,JSON.stringify(tagSize));tagSizeStatus.textContent='Saved in this browser.'}catch{tagSizeStatus.textContent='Browser storage unavailable. Settings apply for this session only.'}}
}
tagSizeOpen.onclick=()=>{if(busy)return;applyTagSize(false);tagSizeDialog.showModal()};
tagSizeReset.onclick=()=>{tagSize={...defaultTagSize};applyTagSize()};
tagSizeClose.onclick=()=>tagSizeDialog.close();
applyTagSize(false);
function tagButton(label,action){const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=busy;b.onclick=()=>{if(!busy)action()};return styleTagButton(b)}
function setTags(values){tagField.value=uniqueStoryTags(values).join(', ');renderTags();updateBatch()}
function addTag(t){const known=tagCatalog().get(tagKey(t));if(!known)return;tagSearch.value='';setTags([...tagParts(tagField.value),known.tag])}
function renderTags(){const aggregate=current&&isAggregate(formCard());for(const el of [tagSearch,tagAvailable,tagManager])el.hidden=!!aggregate;tagLegend.firstChild.textContent=aggregate?'Episode tags (read only)':isSeed(current?formCard():null)?'Seed tags':'Characters / tags';tagRename.textContent=isSeed(current?formCard():null)?'Rename / merge tag across seeds':'Rename / merge tag across story cards';if(aggregate){tagSelected.replaceChildren(...displayedTags(formCard()).map(t=>{const b=tagButton(t,()=>{});b.disabled=true;return b}));tagSuggestions.hidden=true;tagCreate.hidden=true;tagHint.textContent='Derived from descendant Episodes; edit tags on an Episode.';return}const catalog=tagCatalog(),selected=uniqueStoryTags(tagParts(tagField.value)),keys=new Set(selected.map(tagKey)),q=tagSearch.value.trim();tagSelected.replaceChildren(...selected.map(t=>tagButton(t+' ×',()=>setTags(tagParts(tagField.value).filter(x=>tagKey(x)!==tagKey(t))))));const all=[...catalog.values()].sort((a,b)=>a.tag.localeCompare(b.tag));const available=all.filter(x=>!keys.has(tagKey(x.tag)));const matches=available.filter(x=>!q||tagMatches(q,x.tag));tagAvailable.replaceChildren(...matches.map(x=>tagButton('+ '+x.tag+' ('+x.count+')',()=>addTag(x.tag))));tagSuggestions.replaceChildren(new Option('Select similar existing tag…',''),...matches.map(x=>new Option(x.tag,x.tag)));tagSuggestions.hidden=!q||!matches.length;tagCreate.hidden=!q||catalog.has(tagKey(q))||q.includes(',');tagCreate.textContent='Force create new tag: '+q;tagCreate.disabled=busy;tagHint.textContent=q?(catalog.has(tagKey(q))?'Exact tag already exists. Select it instead.':matches.length?'Similar tags exist; prefer an existing tag.':'No similar tags found.'):'Select existing tags or search to explicitly create a new tag.';const old=tagManageSelect.value;tagManageSelect.replaceChildren(new Option('Select tag to rename…',''),...all.map(x=>new Option(x.tag+' ('+x.count+' cards)',x.tag)));tagManageSelect.value=all.some(x=>x.tag===old)?old:'';tagRename.disabled=busy||!tagManageSelect.value;tagSearch.disabled=busy;tagSuggestions.disabled=busy;tagManageSelect.disabled=busy}
tagSearch.oninput=renderTags;tagSearch.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const known=tagCatalog().get(tagKey(tagSearch.value));if(known)addTag(known.tag);else if(tagSuggestions.value)addTag(tagSuggestions.value)}};
tagSuggestions.onchange=()=>{if(tagSuggestions.value)addTag(tagSuggestions.value)};
tagManageSelect.onchange=()=>{tagRename.disabled=busy||!tagManageSelect.value};
tagCreate.onclick=()=>{if(busy)return;const t=tagSearch.value.trim().replace(/\s+/gu,' ');if(!t||t.includes(','))return;const catalog=tagCatalog();if(catalog.has(tagKey(t)))return addTag(t);const similar=[...catalog.values()].filter(x=>tagMatches(t,x.tag)).map(x=>x.tag);if(!window.confirm('Create new tag "'+t+'"?'+(similar.length?'\nSimilar existing tags: '+similar.join(', '):'')))return;tagSearch.value='';setTags([...tagParts(tagField.value),t])};
function renameTagValue(value,oldKey,target){return uniqueStoryTags(tagParts(value).map(t=>tagKey(t)===oldKey?t===target?t:target:t)).join(', ')}
tagRename.onclick=()=>{if(busy||!current)return;try{const seedScope=isSeed(formCard()),scopeName=seedScope?'seed cards':'non-seed story cards';const old=tagManageSelect.value;if(!old)return;const input=window.prompt('Rename "'+old+'" across '+scopeName+'. Enter an existing tag to merge.',old);if(input===null)return;const proposed=input.trim().replace(/\s+/gu,' ');if(!proposed||proposed.includes(','))throw Error('Enter one nonempty tag without commas');const key=tagKey(old),catalog=tagCatalog(),existing=catalog.get(tagKey(proposed));const target=existing&&tagKey(proposed)!==key?existing.tag:proposed;const affected=cards.filter(c=>!isAggregate(c)&&sameTagScope(c,seedScope)&&tagParts(c.tags).some(t=>tagKey(t)===key));const formAffected=tagParts(tagField.value).some(t=>tagKey(t)===key);if(!affected.length&&!formAffected)return;if(!window.confirm((existing&&tagKey(proposed)!==key?'Merge':'Rename')+' "'+old+'" → "'+target+'" across '+new Set([...affected.map(c=>c.id),...(formAffected?[current.id]:[])]).size+' card(s)? All changes will be staged.'))return;
if(dirtyCard())stage();
const changes=cards.filter(c=>!isAggregate(c)&&sameTagScope(c,seedScope)&&tagParts(c.tags).some(t=>tagKey(t)===key)).map(c=>({...c,tags:renameTagValue(c.tags,key,target)})).filter(c=>c.tags!==cards.find(x=>x.id===c.id).tags);
for(const c of changes){const p=pending.get(c.id),original=originals.get(c.id);if(!p&&!original)throw Error('Missing original card metadata; refresh required')}
for(const c of changes){const p=pending.get(c.id),original=originals.get(c.id);if(original&&sameCard(c,original.card))pending.delete(c.id);else pending.set(c.id,{card:c,sha:p?p.sha:original.sha});cards=cards.map(x=>x.id===c.id?c:x);if(current.id===c.id){tagField.value=c.tags;baseline=JSON.stringify(formCard())}}
render();renderTags();updateBatch();status(changes.length+' card(s) updated and staged locally; '+pending.size+' total staged')
}catch(err){status(err.message)}};
function sameCard(a,b){return Object.keys(fields).every(k=>a[k]===b[k])&&a.id===b.id&&a.version===b.version&&JSON.stringify(sourceIds(a))===JSON.stringify(sourceIds(b))}

const manuscriptCount=document.createElement('span');manuscriptCount.className='editor-char-count';manuscriptCount.setAttribute('aria-live','polite');
const manuscriptField=$('storyManuscript'),manuscriptLabel=manuscriptField.closest('label');
const notesField=$('storyNotes'),notesLabel=notesField.closest('label'),notesDefaultRows=notesField.rows;
const notesHeading=document.createElement('span');notesHeading.className='editor-body-heading';
const notesTitle=document.createElement('span');notesTitle.textContent='Notes / key visual / foreshadowing';
for(const node of [...notesLabel.childNodes])if(node.nodeType===3)node.remove();
notesHeading.append(notesTitle);notesLabel.insertBefore(notesHeading,notesField);
const seedFontButton=document.createElement('button');seedFontButton.type='button';seedFontButton.textContent='Font ⚙';seedFontButton.setAttribute('aria-haspopup','dialog');seedFontButton.hidden=true;notesHeading.append(seedFontButton);
const createEpisodeButton=document.createElement('button');createEpisodeButton.type='button';createEpisodeButton.textContent='Create Episode from Seed';createEpisodeButton.hidden=true;$('storySave').before(createEpisodeButton);
const provenance=document.createElement('fieldset');provenance.hidden=true;
const provenanceTitle=document.createElement('legend');
const provenanceLinks=document.createElement('div');
const sourceSearch=document.createElement('input');sourceSearch.type='search';sourceSearch.placeholder='Search Seeds by title or ID';sourceSearch.setAttribute('aria-label','Search source Seeds');sourceSearch.autocomplete='off';
const sourceSelect=document.createElement('select');sourceSelect.setAttribute('aria-label','Select source Seed');
const addSource=document.createElement('button');addSource.type='button';addSource.textContent='Link Seed';
const appendSource=document.createElement('button');appendSource.type='button';appendSource.textContent='Link & append Seed Notes';
const legacySource=document.createElement('button');legacySource.type='button';legacySource.textContent='Link sources from legacy Notes';legacySource.hidden=true;
const provenanceHint=document.createElement('p');
provenance.append(provenanceTitle,provenanceLinks,sourceSearch,sourceSelect,addSource,appendSource,legacySource,provenanceHint);tagPicker.after(provenance);
const unlinkedLabel=document.createElement('label'),unlinkedOnly=document.createElement('input');unlinkedOnly.type='checkbox';unlinkedOnly.id='storyUnlinkedSeeds';unlinkedLabel.append(unlinkedOnly,' Seeds without derived Episodes');$('storyFilter').closest('label').after(unlinkedLabel);
const unassignedChapterLabel=document.createElement('label'),unassignedChapterOnly=document.createElement('input');
unassignedChapterOnly.type='checkbox';unassignedChapterOnly.id='storyUnassignedChapterEpisodes';
unassignedChapterLabel.append(unassignedChapterOnly,' Episodes without an assigned Chapter');unlinkedLabel.after(unassignedChapterLabel);
const emptyManuscriptLabel=document.createElement('label'),emptyManuscriptOnly=document.createElement('input');
emptyManuscriptOnly.type='checkbox';emptyManuscriptOnly.id='storyEmptyManuscriptSeeds';emptyManuscriptLabel.append(emptyManuscriptOnly,' Seeds without Manuscript');unlinkedLabel.after(emptyManuscriptLabel);
const filledManuscriptLabel=document.createElement('label'),filledManuscriptOnly=document.createElement('input');
filledManuscriptOnly.type='checkbox';filledManuscriptOnly.id='storyFilledManuscriptSeeds';filledManuscriptLabel.append(filledManuscriptOnly,' Seeds with Manuscript');emptyManuscriptLabel.after(filledManuscriptLabel);
const aiDraftedLabel=document.createElement('label'),aiDraftedOnly=document.createElement('input');
aiDraftedOnly.type='checkbox';aiDraftedOnly.id='storyAiDraftedSeeds';aiDraftedLabel.append(aiDraftedOnly,' Seeds drafted with AI');filledManuscriptLabel.after(aiDraftedLabel);
function hasAiDraftTag(c){return tagParts(c.tags).some(t=>tagKey(t)===tagKey('AI 제안'))}
function isAiDraftedSeed(c){return isSeed(c)&&hasAiDraftTag(c)}
function isAiDraftedEpisode(c){return c?.type==='episode'&&hasAiDraftTag(c)}
// Only the existing Episode -> Chapter or Episode -> Sequence -> Chapter hierarchy is valid.
function hasAssignedChapter(episode,byId){
 if(episode?.type!=='episode'||!episode.parent)return false;
 const parent=byId.get(episode.parent);
 if(!parent||parent.story!==episode.story)return false;
 if(parent.type==='chapter')return true;
 if(parent.type!=='sequence'||!parent.parent)return false;
 const chapter=byId.get(parent.parent);
 return chapter?.type==='chapter'&&chapter.story===episode.story;
}
unlinkedOnly.onchange=()=>{if(unlinkedOnly.checked){$('storyFilter').value='seed';unassignedChapterOnly.checked=false;selected=null}render()};
unassignedChapterOnly.onchange=()=>{if(unassignedChapterOnly.checked){$('storyFilter').value='episode';unlinkedOnly.checked=false;emptyManuscriptOnly.checked=false;filledManuscriptOnly.checked=false;aiDraftedOnly.checked=false;selected=null}render()};
emptyManuscriptOnly.onchange=()=>{if(emptyManuscriptOnly.checked){$('storyFilter').value='seed';unassignedChapterOnly.checked=false;filledManuscriptOnly.checked=false;selected=null}render()};
filledManuscriptOnly.onchange=()=>{if(filledManuscriptOnly.checked){$('storyFilter').value='seed';unassignedChapterOnly.checked=false;emptyManuscriptOnly.checked=false;selected=null}render()};
aiDraftedOnly.onchange=()=>{if(aiDraftedOnly.checked){$('storyFilter').value='seed';unassignedChapterOnly.checked=false;selected=null}render()};
function sourceButton(label,action){const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=busy;b.onclick=()=>{if(!busy)action()};return b}
function renderProvenance(){
 const c=current?formCard():null,episode=c?.type==='episode',seed=isSeed(c);
 provenance.hidden=!episode&&!seed;provenanceLinks.replaceChildren();provenanceHint.textContent='';
 if(!episode&&!seed){sourceSearch.value='';sourceSelect.replaceChildren();legacySource.hidden=true;return}
 provenanceTitle.textContent=episode?'Source Seeds':'Derived Episodes';
 for(const el of [sourceSearch,sourceSelect,addSource,appendSource])el.hidden=!episode;
 const all=effectiveCards();
 if(seed){
   const children=derivedEpisodes(c.id,all);
   for(const child of children){const row=document.createElement('div');row.append(sourceButton(child.title+' — '+child.story,()=>editCard(child.id)));provenanceLinks.append(row)}
   provenanceHint.textContent=children.length?children.length+' derived Episode(s).':'No linked Episodes yet.';
   sourceSearch.value='';sourceSelect.replaceChildren();legacySource.hidden=true;return;
 }
 for(const id of sourceIds(c)){
   const source=all.find(x=>x.id===id&&isSeed(x)),row=document.createElement('div');
   const open=sourceButton(source?.title||'Missing Seed: '+id,()=>editCard(id));open.disabled=busy||!source;open.title=id;
   const remove=sourceButton('Unlink',()=>{current.sourceSeeds=current.sourceSeeds.filter(x=>x!==id);updateBatch()});remove.setAttribute('aria-label','Unlink '+(source?.title||id));
   row.append(open,' ',remove);provenanceLinks.append(row);
 }
 const old=sourceSelect.value,q=sourceSearch.value.trim().toLocaleLowerCase(),linked=new Set(sourceIds(c));
 const options=all.filter(x=>isSeed(x)&&!linked.has(x.id)&&(!q||(x.title+' '+x.id+' '+x.tags).toLocaleLowerCase().includes(q))).sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
 sourceSelect.replaceChildren(new Option('Choose a Seed…',''),...options.map(x=>new Option(x.title+' · '+x.id.slice(-8),x.id)));
 if(options.some(x=>x.id===old))sourceSelect.value=old;
 sourceSearch.disabled=busy;sourceSelect.disabled=busy;addSource.disabled=appendSource.disabled=busy||!sourceSelect.value;
 const legacy=legacySourceCandidates(c,all);legacySource.hidden=!legacy.length;legacySource.disabled=busy;
 provenanceHint.textContent=sourceIds(c).length?sourceIds(c).length+' linked Seed(s). Unlinking does not remove manuscript or Notes.':'No linked Seeds. Add one or more to track provenance.';
}
function linkSelectedSource(copyNotes=false){
 if(busy||!current||formCard().type!=='episode')return;
 const seed=cards.find(x=>isSeed(x)&&x.id===sourceSelect.value);
 if(!seed||current.sourceSeeds.includes(seed.id))return;
 current.sourceSeeds=[...current.sourceSeeds,seed.id];
 if(copyNotes)notesField.value=[notesField.value,'## Source Seed: '+seed.title+' ('+seed.id+')\n'+seed.notes].filter(Boolean).join('\n\n');
 sourceSearch.value='';sourceSelect.value='';updateBatch();
}
sourceSearch.oninput=renderProvenance;
sourceSelect.onchange=()=>{addSource.disabled=appendSource.disabled=busy||!sourceSelect.value};
addSource.onclick=()=>linkSelectedSource();appendSource.onclick=()=>linkSelectedSource(true);
legacySource.onclick=()=>{if(busy||!current)return;current.sourceSeeds=legacySourceCandidates(formCard(),effectiveCards());updateBatch()};
function updateSeedEditor(){
 const seed=isSeed(current?formCard():null);
 $('storyEdit').classList.toggle('seed-editor',seed);
 for(const id of ['storyProject','storyParent','storyOrder','storyPhase','storyTarget'])$(id).closest('label').hidden=seed;
 $('storyPhase').closest('.story-fields-status').hidden=seed;
 manuscriptLabel.hidden=false;notesField.rows=notesDefaultRows;notesTitle.textContent=seed?'Notes (Markdown)':'Notes / key visual / foreshadowing';
 seedFontButton.hidden=!seed;createEpisodeButton.hidden=!seed;createEpisodeButton.disabled=busy||!seed;
 applySeedFont(seed);
}
function applySeedFont(seed=isSeed(current?formCard():null)){notesField.style.fontFamily=seed?manuscriptField.style.fontFamily:'';notesField.style.fontSize=seed?manuscriptField.style.fontSize:'';}
const manuscriptHeading=document.createElement('span');manuscriptHeading.className='editor-body-heading';
const manuscriptTitle=document.createElement('span');manuscriptTitle.textContent='Manuscript (Markdown)';
for(const node of [...manuscriptLabel.childNodes])if(node.nodeType===3)node.remove();
manuscriptHeading.append(manuscriptTitle,manuscriptCount);manuscriptLabel.insertBefore(manuscriptHeading,manuscriptField);
const manuscriptReader=document.createElement('div');manuscriptReader.className='story-manuscript-reader';manuscriptReader.hidden=true;manuscriptField.after(manuscriptReader);
// Inline annotations stay in the existing Markdown textarea; preview is plain text.
let manuscriptCleanPreview=false;
const annotationToolbar=document.createElement('span');annotationToolbar.className='story-annotation-toolbar';
const annotationInfo=document.createElement('span');annotationInfo.className='story-annotation-info';annotationInfo.setAttribute('aria-live','polite');
function annotationButton(label,action){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=e=>{e.preventDefault();if(!busy&&current)action()};return b}
const annotationAdd=annotationButton('+ Annotation',()=>{
 const raw=manuscriptField.value,p=parseManuscriptAnnotations(raw),at=manuscriptField.selectionEnd;
 if(p.error||p.ranges.some(r=>at>r.start&&at<r.end))return status('Repair or leave the current annotation before inserting another.');
 const prefix='<!-- @note ',token=prefix+' -->';
 manuscriptField.focus({preventScroll:true});
 manuscriptField.setRangeText(token,at,at,'end');
 manuscriptField.setSelectionRange(at+prefix.length,at+prefix.length);
 manuscriptField.dispatchEvent(new Event('input',{bubbles:true}));
});
function revealAnnotation(direction){
 const raw=manuscriptField.value,ranges=parseManuscriptAnnotations(raw).ranges;if(!ranges.length)return;
 const pos=direction>0?manuscriptField.selectionEnd:manuscriptField.selectionStart;
 const r=direction>0?(ranges.find(x=>x.start>=pos)||ranges[0]):([...ranges].reverse().find(x=>x.end<=pos)||ranges[ranges.length-1]);
 manuscriptField.focus({preventScroll:true});manuscriptField.setSelectionRange(r.start,r.end);
 const style=getComputedStyle(manuscriptField),mirror=document.createElement('div');
 mirror.style.cssText='position:fixed;visibility:hidden;pointer-events:none;left:0;top:0;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;';
 for(const key of ['fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','wordSpacing','tabSize','paddingTop','paddingRight','paddingBottom','paddingLeft','wordBreak','overflowWrap'])mirror.style[key]=style[key];
 mirror.style.width=manuscriptField.clientWidth+'px';
 mirror.append(document.createTextNode(raw.slice(0,r.start)));const mark=document.createElement('span');mark.textContent='\u200b';mirror.append(mark,document.createTextNode(raw.slice(r.start)));document.body.append(mirror);
 try{manuscriptField.scrollTop=Math.max(0,mark.offsetTop-manuscriptField.clientHeight/3)}finally{mirror.remove()}
}
const annotationPrev=annotationButton('Prev annotation',()=>revealAnnotation(-1));
const annotationNext=annotationButton('Next annotation',()=>revealAnnotation(1));
const annotationPreview=annotationButton('Clean Preview',()=>{
 manuscriptCleanPreview=!manuscriptCleanPreview;updateManuscriptReader();
 if(manuscriptCleanPreview){manuscriptReader.tabIndex=0;manuscriptReader.focus({preventScroll:true})}
 else manuscriptField.focus({preventScroll:true});
});
const annotationCopy=annotationButton('Copy clean',async()=>{
 const c=formCard(),all=effectiveCards(),parts=isAggregate(c)?episodeChildren(c,all):[c];
 if(parts.some(x=>parseManuscriptAnnotations(x.manuscript).error))return status('Repair malformed annotations before copying clean manuscript.');
 const value=displayedManuscript(c,all);
 try{await navigator.clipboard.writeText(value);if(current?.id===c.id)status('Clean manuscript copied (annotations excluded).')}
 catch{if(current?.id===c.id)status('Clipboard unavailable. Select and copy the Clean Preview manually.')}
});
annotationToolbar.append(annotationAdd,annotationPrev,annotationNext,annotationPreview,annotationCopy,annotationInfo);manuscriptHeading.after(annotationToolbar);
function updateManuscriptReader(){
 const c=current?formCard():null,aggregate=isAggregate(c),preview=!!c&&!aggregate&&manuscriptCleanPreview;
 manuscriptField.hidden=!!aggregate||preview;manuscriptReader.hidden=!aggregate&&!preview;
 manuscriptTitle.textContent=aggregate?'Manuscript (read only)':isSeed(c)?'Original Text (Markdown)':'Manuscript (Markdown)';
 annotationToolbar.hidden=!c;
 const parts=c?(aggregate?episodeChildren(c):[c]):[],parsed=parts.map(x=>parseManuscriptAnnotations(x.manuscript));
 const count=parsed.reduce((n,p)=>n+p.ranges.length,0),invalid=parsed.some(p=>p.error);
 const local=parsed[0],inside=!!local?.ranges.some(r=>manuscriptField.selectionEnd>r.start&&manuscriptField.selectionEnd<r.end);
 annotationAdd.hidden=annotationPrev.hidden=annotationNext.hidden=annotationPreview.hidden=!!aggregate;
 annotationAdd.disabled=busy||preview||invalid||inside;
 annotationPrev.disabled=annotationNext.disabled=busy||preview||!count;
 annotationPreview.disabled=busy;annotationPreview.textContent=preview?'Edit':'Clean Preview';annotationPreview.setAttribute('aria-pressed',String(preview));
 annotationCopy.disabled=busy||invalid;
 annotationInfo.textContent=count+' annotation'+(count===1?'':'s')+(invalid?' · Malformed annotation — counts provisional; repair before committing':'');
 annotationInfo.classList.toggle('story-annotation-invalid',invalid);
 manuscriptReader.replaceChildren();if(!c)return;
 if(preview){manuscriptReader.textContent=local.error?'Malformed annotation: '+local.error.message+'. Return to Edit to repair.':local.clean;return}
 if(!aggregate)return;
 const episodes=parts,legacy=cleanManuscript(c.manuscript);
 if(c.manuscript){const warning=document.createElement('p');warning.textContent='Legacy manuscript is retained on this card. Migrate it before editing.';manuscriptReader.append(warning,document.createTextNode(legacy))}
 if(!episodes.length&&!c.manuscript){manuscriptReader.textContent='No Episodes yet.';return}
 for(const [i,ep] of episodes.entries()){
  const p=parsed[i],clean=p.clean,el=document.createElement('span');
  el.className='story-episode-segment'+(clean?'':' story-episode-empty');el.tabIndex=0;el.setAttribute('role','link');el.setAttribute('aria-label','Edit Episode: '+ep.title);el.dataset.title=ep.title;
  if(isAiDraftedEpisode(ep)){el.classList.add('story-episode-ai');el.setAttribute('aria-label','AI drafted Episode: '+ep.title+' — edit');const marker=document.createElement('span');marker.className='story-ai-marker';marker.textContent='AI 작성 · '+ep.title;el.append(marker)}
  el.append(document.createTextNode(p.error?'[Malformed annotation: '+ep.title+']':clean||'[Unwritten: '+ep.title+']'));
  el.onclick=()=>editCard(ep.id);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();editCard(ep.id)}};manuscriptReader.append(el);
  if(i<episodes.length-1&&!/\n\s*$/.test(clean))manuscriptReader.append(document.createTextNode('\n\n'));
 }
}
function syncAnnotationCursor(){
 if(!current||isAggregate(formCard())||manuscriptCleanPreview)return;
 const p=parseManuscriptAnnotations(manuscriptField.value),at=manuscriptField.selectionEnd;
 annotationAdd.disabled=busy||!!p.error||p.ranges.some(r=>at>r.start&&at<r.end);
}
for(const event of ['select','click','keyup','pointerup'])manuscriptField.addEventListener(event,syncAnnotationCursor);
const manuscriptFontKey='story-card-manuscript-font-v1';
const manuscriptFonts=new Map([
 ['monospace','monospace'],
 ['sans-serif','system-ui, sans-serif'],
 ['serif','serif'],
 ['malgun','"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif'],
 ['noto-sans','"Noto Sans KR", "Noto Sans CJK KR", "Malgun Gothic", sans-serif'],
 ['noto-serif','"Noto Serif KR", "Noto Serif CJK KR", "Batang", serif'],
 ['batang','"Batang", "AppleMyungjo", "Noto Serif CJK KR", serif'],
 ['georgia','Georgia, "Batang", serif'],
 ['arial','Arial, "Malgun Gothic", sans-serif'],
 ['courier','"Courier New", monospace'],
 ['custom','']
]);
const manuscriptFontNames={monospace:'Monospace (default)','sans-serif':'System sans-serif',serif:'System serif',malgun:'Malgun Gothic / 맑은 고딕','noto-sans':'Noto Sans KR','noto-serif':'Noto Serif KR',batang:'Batang / 바탕',georgia:'Georgia',arial:'Arial',courier:'Courier New',custom:'Custom installed font'};
const defaultManuscriptFont={face:'monospace',size:16,custom:''};
function sanitizeManuscriptFont(value){
 const face=manuscriptFonts.has(value?.face)?value.face:defaultManuscriptFont.face;
 const size=typeof value?.size==='number'&&Number.isFinite(value.size)?Math.max(10,Math.min(32,Math.round(value.size))):16;
 const custom=typeof value?.custom==='string'?value.custom.trim().slice(0,120).replace(/["\\;{}\r\n]/g,''):'';
 return {face,size,custom};
}
function loadManuscriptFont(){try{return sanitizeManuscriptFont(JSON.parse(localStorage.getItem(manuscriptFontKey)))}catch{return {...defaultManuscriptFont}}}
let manuscriptFont=loadManuscriptFont();
const manuscriptFontButton=document.createElement('button');manuscriptFontButton.type='button';manuscriptFontButton.textContent='Font ⚙';manuscriptFontButton.setAttribute('aria-haspopup','dialog');manuscriptHeading.append(manuscriptFontButton);
const manuscriptFontDialog=document.createElement('dialog');manuscriptFontDialog.setAttribute('aria-label','Manuscript font settings');$('storyEdit').append(manuscriptFontDialog);
const fontTitle=document.createElement('h3');fontTitle.textContent='Manuscript font';
const fontLabel=document.createElement('label');fontLabel.textContent='Font face';
const fontSelect=document.createElement('select');for(const [key,title] of Object.entries(manuscriptFontNames))fontSelect.add(new Option(title,key));fontLabel.append(fontSelect);
const customLabel=document.createElement('label');customLabel.textContent='Installed font name';const customInput=document.createElement('input');customInput.type='text';customInput.maxLength=120;customInput.placeholder='e.g. Nanum Myeongjo';customLabel.append(customInput);
const fontSizeLabel=document.createElement('label');const fontSizeValue=document.createElement('span');const fontSizeSlider=document.createElement('input');fontSizeSlider.type='range';fontSizeSlider.min='10';fontSizeSlider.max='32';fontSizeSlider.step='1';fontSizeLabel.append('Font size — ',fontSizeValue,fontSizeSlider);
const fontPreview=document.createElement('div');fontPreview.textContent='모래바람이 쇳가루처럼 뺨을 때렸다.\nThe wind swept across the desert.';fontPreview.style.whiteSpace='pre-wrap';fontPreview.style.padding='12px';fontPreview.style.border='1px solid #aab2bf';fontPreview.style.borderRadius='6px';
const fontHint=document.createElement('p');fontHint.textContent='Uses fonts available on this device. No external font downloads.';
const fontStatus=document.createElement('p');fontStatus.setAttribute('role','status');
const fontReset=document.createElement('button');fontReset.type='button';fontReset.textContent='Reset to default';
const fontDone=document.createElement('button');fontDone.type='button';fontDone.textContent='Done';
manuscriptFontDialog.append(fontTitle,fontLabel,customLabel,fontSizeLabel,fontPreview,fontHint,fontStatus,fontReset,fontDone);
manuscriptFontDialog.addEventListener('input',e=>e.stopPropagation());manuscriptFontDialog.addEventListener('change',e=>e.stopPropagation());
function applyManuscriptFont(save=true){
 manuscriptFont=sanitizeManuscriptFont(manuscriptFont);
 const {face,size,custom}=manuscriptFont;
 const family=face==='custom'?(custom?'"'+custom+'", monospace':'monospace'):manuscriptFonts.get(face);
 for(const el of [manuscriptField,manuscriptReader,fontPreview]){el.style.fontFamily=family;el.style.fontSize=size+'px'}
 applySeedFont();
 fontSelect.value=face;customLabel.hidden=face!=='custom';if(document.activeElement!==customInput)customInput.value=custom;fontSizeSlider.value=String(size);fontSizeValue.textContent=size+' px';
 if(save){try{localStorage.setItem(manuscriptFontKey,JSON.stringify(manuscriptFont));fontStatus.textContent='Saved in this browser.'}catch{fontStatus.textContent='Browser storage unavailable. Settings apply for this session only.'}}
}
fontSelect.onchange=()=>{manuscriptFont.face=fontSelect.value;applyManuscriptFont()};
customInput.oninput=()=>{manuscriptFont.custom=customInput.value;applyManuscriptFont()};
fontSizeSlider.oninput=()=>{manuscriptFont.size=Number(fontSizeSlider.value);applyManuscriptFont()};
fontReset.onclick=()=>{manuscriptFont={...defaultManuscriptFont};applyManuscriptFont()};
fontDone.onclick=()=>manuscriptFontDialog.close();
manuscriptFontDialog.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target!==fontReset&&e.target!==fontDone){e.preventDefault()}});
manuscriptFontButton.onclick=()=>{if(busy)return;applyManuscriptFont(false);fontTitle.textContent='Manuscript font';manuscriptFontDialog.showModal()};
seedFontButton.onclick=()=>{if(busy)return;applyManuscriptFont(false);fontTitle.textContent='Seed notes font';manuscriptFontDialog.showModal()};
applyManuscriptFont(false);
const countChars=value=>Array.from(value).length;
const charText=value=>countChars(value).toLocaleString()+' chars';
const manuscriptGoal=1000000, dailyGoal=5000;
const bufferStartDate='2026-12-10';
const bufferTimeZone='America/Los_Angeles';
// Exclusive cutoff: 2026-12-10 00:00 PST. Keep the original baseline when travelling.
const bufferBaselineUntil='2026-12-10T07:59:59.999Z';
const bufferDateFormat=new Intl.DateTimeFormat('en-US',{timeZone:bufferTimeZone,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit'});
function bufferDayKey(day=new Date()){
  const parts=Object.fromEntries(bufferDateFormat.formatToParts(day).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
function bufferDays(day){return Math.max(0,(Date.parse(bufferDayKey(day)+'T00:00:00Z')-Date.parse(bufferStartDate+'T00:00:00Z'))/86400000)}
function nextBufferMidnight(now=new Date()){
  // Find the first instant of the next Pacific calendar day (including 23/25-hour DST days).
  const day=bufferDayKey(now);let lo=now.getTime(),hi=lo+26*3600000;
  while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(bufferDayKey(new Date(mid))===day)lo=mid;else hi=mid}
  return hi;
}
function writingBuffer(total,baseline,day){return total-baseline-dailyGoal*bufferDays(day)}
// The range is symmetric around zero, so equal deficits and surpluses have equal lengths.
function bufferScale(value){return Math.max(dailyGoal*2,Math.ceil(Math.abs(value)/dailyGoal)*dailyGoal)}
function renderWritingBuffer(story,delta,detail,row){
  const range=bufferScale(delta);
  const percent=100*delta/dailyGoal;
  const targetPosition=50+50*dailyGoal/range;
  const fillWidth=50*Math.abs(delta)/range;
  const signed=(value,formatted)=>(value>0?'+':value<0?'−':'')+formatted;
  const deficit=delta<0;
  detail.textContent=signed(delta,Math.abs(delta).toLocaleString())+' chars · '+signed(percent,Math.abs(percent).toFixed(2))+'%';
  detail.classList.add(deficit?'writing-buffer-deficit':delta>0?'writing-buffer-surplus':'writing-buffer-neutral');
  const remaining=dailyGoal-delta;
  const status=remaining>0
    ?(deficit?'Behind by '+Math.abs(delta).toLocaleString()+' chars · ':'')+remaining.toLocaleString()+" chars to today's target"
    :"Today's target met"+(remaining<0?' · '+Math.abs(remaining).toLocaleString()+' chars ahead':'');
  const gauge=document.createElement('div');gauge.className='writing-buffer-gauge';
  const track=document.createElement('div');track.className='writing-buffer-track';
  track.setAttribute('role','meter');track.setAttribute('aria-label',story+' writing buffer');
  track.setAttribute('aria-valuemin',String(-range));track.setAttribute('aria-valuemax',String(range));track.setAttribute('aria-valuenow',String(delta));
  track.setAttribute('aria-valuetext',detail.textContent+' · '+status);
  track.title="Center: 0% (caught up). Dashed marker: today's target (+100%).";
  const fill=document.createElement('span');fill.className='writing-buffer-fill '+(deficit?'writing-buffer-deficit':'writing-buffer-surplus');
  fill.style.left=(deficit?50-fillWidth:50)+'%';fill.style.width=fillWidth+'%';fill.setAttribute('aria-hidden','true');track.append(fill);
  const zeroMarker=document.createElement('span');zeroMarker.className='writing-buffer-zero-marker';zeroMarker.setAttribute('aria-hidden','true');track.append(zeroMarker);
  const targetMarker=document.createElement('span');targetMarker.className='writing-buffer-target-marker';targetMarker.style.left=targetPosition+'%';targetMarker.setAttribute('aria-hidden','true');track.append(targetMarker);
  gauge.append(track);
  const axis=document.createElement('div');axis.className='writing-buffer-axis';axis.setAttribute('aria-hidden','true');
  const ticks=[['min','−'+(100*range/dailyGoal)+'%'],['zero','0%'],['max','+'+(100*range/dailyGoal)+'%']];
  // Label the +100% marker when enough room is available; the dashed marker itself is always shown.
  if(range===dailyGoal*2)ticks.push(['target','+100%']);
  for(const [position,text] of ticks){const tick=document.createElement('span');tick.className='writing-buffer-tick-'+position;tick.textContent=text;axis.append(tick)}
  gauge.append(axis);
  const caption=document.createElement('div');caption.className='writing-buffer-caption';caption.textContent=status;
  row.append(gauge,caption);
}
let dailyBaseline=null,dailyDay='',dailyLoading=false,dailyError=false,dailyTimer=null;
function storyTotals(all){const totals=new Map();for(const c of all){if(isSeed(c))continue;const story=c.story.trim()||'Unassigned';totals.set(story,(totals.get(story)||0)+(c.type==='episode'&&!isAiDraftedEpisode(c)?countManuscriptChars(c.manuscript):0))}return totals}
function resetDaily(){clearTimeout(dailyTimer);dailyTimer=null;dailyBaseline=null;dailyDay='';dailyLoading=false;dailyError=false}
function scheduleDaily(){clearTimeout(dailyTimer);dailyTimer=setTimeout(()=>{if(active()&&!$('storyWorkspace').hidden)ensureDaily(true)},Math.max(1000,nextBufferMidnight()-Date.now()+100))}
async function ensureDaily(force=false){
  if(!active()||$('storyWorkspace').hidden||dailyLoading)return;
  const day=bufferDayKey();
  if(!force&&dailyDay===day)return;
  const e=epoch;dailyDay=day;dailyBaseline=null;dailyError=false;dailyLoading=true;updateStoryProgress(effectiveCards());
  try{
    await verify();
    const commits=await request('/commits?sha='+encodeURIComponent(branch)+'&until='+encodeURIComponent(bufferBaselineUntil)+'&per_page=1');
    if(!Array.isArray(commits)||!commits[0]?.sha)throw Error('Writing Buffer baseline commit unavailable');
    const query='?ref='+encodeURIComponent(commits[0].sha);
    const root=await request('/contents'+query);
    if(!Array.isArray(root)||!root.some(f=>f.name==='story-cards'&&f.type==='dir'))throw Error('Historical Story Card directory unavailable');
    const files=await request('/contents/story-cards'+query);
    if(!Array.isArray(files)||files.length>=1000)throw Error('Historical card listing incomplete');
    const entries=files.filter(f=>f.type==='file'&&f.name.endsWith('.json'));
    if(!entries.length)throw Error('Historical Story Cards unavailable');
    const totals=new Map();
    const bySha=new Map([...originals.values()].map(o=>[o.sha,o.card]));
    for(let i=0;i<entries.length;i+=6){
      const batch=await Promise.all(entries.slice(i,i+6).map(async f=>{const id=f.name.slice(0,-5);const cached=bySha.get(f.sha);if(cached?.id===id)return cached;const data=await request(path(id)+query);return validate(JSON.parse(decode(data)),id)}));
      for(const c of batch)if(c.type==='episode'&&!isAiDraftedEpisode(c))assertAnnotationSyntax(c.manuscript);
      for(const [story,n] of storyTotals(batch))totals.set(story,(totals.get(story)||0)+n);
    }
    if(e===epoch)dailyBaseline=totals;
  }catch(err){if(e===epoch)dailyError=true}
  finally{if(e===epoch){dailyLoading=false;if(bufferDayKey()!==day){ensureDaily(true)}else{updateStoryProgress(effectiveCards());scheduleDaily()}}}
}
const storyProgress=document.createElement('section');
storyProgress.id='storyManuscriptProgress';
storyProgress.setAttribute('aria-label','Manuscript progress by story');
storyProgress.style.margin='12px 0';
$('story-graph-ui').after(storyProgress);
const storyProgressHome=document.createComment('original manuscript progress position');storyProgress.before(storyProgressHome);
function updateStoryProgress(all){
  const now=new Date(),day=bufferDayKey(now);
  const totals=storyTotals(all);
  const invalidStories=new Set(all.filter(c=>c.type==='episode'&&!isAiDraftedEpisode(c)&&parseManuscriptAnnotations(c.manuscript).error).map(c=>c.story.trim()||'Unassigned'));
  for(const story of dailyBaseline?.keys()||[])if(!totals.has(story))totals.set(story,0);
  for(const {card} of originals.values())if(!isSeed(card)&&!totals.has(card.story.trim()||'Unassigned'))totals.set(card.story.trim()||'Unassigned',0);
  storyProgress.replaceChildren();
  storyProgress.hidden=!totals.size;
  for(const [story,total] of [...totals].sort((a,b)=>a[0].localeCompare(b[0]))){
    const row=document.createElement('div');row.style.margin='8px 0';
    const label=document.createElement('div');
    label.style.display='flex';label.style.justifyContent='space-between';label.style.flexWrap='wrap';label.style.gap='4px';
    const name=document.createElement('strong');name.textContent=story;
    const detail=document.createElement('span');
    detail.textContent=total.toLocaleString()+' / '+manuscriptGoal.toLocaleString()+' chars · '+(100*total/manuscriptGoal).toFixed(2)+'%'+(invalidStories.has(story)?' · Provisional: malformed annotation':'');
    const bar=document.createElement('progress');
    bar.max=manuscriptGoal;bar.value=Math.min(total,manuscriptGoal);
    bar.style.width='100%';bar.style.height='12px';bar.style.display='block';
    bar.setAttribute('aria-label',story+' manuscript progress');
    bar.setAttribute('aria-valuetext',detail.textContent);
    label.append(name,detail);row.append(label,bar);
    const dailyLabel=document.createElement('div');dailyLabel.style.display='flex';dailyLabel.style.justifyContent='space-between';dailyLabel.style.flexWrap='wrap';dailyLabel.style.gap='4px';dailyLabel.style.marginTop='5px';dailyLabel.style.fontSize='0.9em';
    const dailyName=document.createElement('span');dailyName.textContent='Writing Buffer';dailyName.title='Daily target resets at midnight Pacific time (America/Los_Angeles).';
    const dailyDetail=document.createElement('span');dailyLabel.append(dailyName,dailyDetail);row.append(dailyLabel);
    if(invalidStories.has(story)){dailyDetail.textContent='Repair malformed annotations for an accurate Writing Buffer.';}else if(dailyBaseline!==null&&dailyDay===day){
      const delta=writingBuffer(total,dailyBaseline.get(story)||0,now);
      renderWritingBuffer(story,delta,dailyDetail,row);
    }else{dailyDetail.textContent=dailyError?'Baseline unavailable — refresh to retry':'Loading writing buffer baseline…'}
    storyProgress.append(row);
  }
}
function cardLengthText(c,all=effectiveCards()){return isSeed(c)?'Original: '+charText(cleanManuscript(c.manuscript))+' · Notes: '+charText(c.notes):charText(displayedManuscript(c,all))}
function updateManuscriptCount(){const all=effectiveCards();updateStoryProgress(all);manuscriptCount.textContent=charText(current?displayedManuscript(formCard(),all):'');const byId=new Map(all.map(c=>[c.id,c]));for(const label of $('storyList').querySelectorAll('[data-card-id]')){const c=byId.get(label.dataset.cardId);if(c)label.textContent=cardLengthText(c,all)}}
const batchBar=$('storyCardActions');
const batchCount=$('storyStagedCount'),loadedCount=$('storyLoadedCount');
const batchCommit=document.createElement('button');batchCommit.type='button';batchCommit.textContent='Review & commit all';
const batchDiscard=document.createElement('button');batchDiscard.type='button';batchDiscard.textContent='Discard all drafts';
const undoDeletion=document.createElement('button');undoDeletion.type='button';undoDeletion.textContent='Undo deletion';undoDeletion.hidden=true;undoDeletion.onclick=()=>void showDeletedCards();
batchBar.append(batchCommit,batchDiscard,undoDeletion);
const batchCommitHome=document.createComment('original batch commit position');batchCommit.before(batchCommitHome);
const undoDeletionHome=document.createComment('original undo deletion position');undoDeletion.before(undoDeletionHome);
$('storySave').textContent='Stage card changes';
const status=s=>{$('storyStatus').textContent=s};
const path=id=>{if(!idPattern.test(id))throw Error('Invalid card ID');return '/contents/story-cards/'+id+'.json'};
function active(){return Boolean(adminApi&&base)}

// Committed card history only. Private snapshots stay in session memory.
const historyCache=new Map(),historyDepth=3,historyCacheLimit=8;
let historyRun=0,historyEntries=[],historySelected=0,historyMode='diff';
function historyElement(tag,content='',className=''){
  const el=document.createElement(tag);el.textContent=content;if(className)el.className=className;return el;
}
function historyButton(label,action){
  const b=historyElement('button',label);b.type='button';b.onclick=action;return b;
}
const historyTrigger=historyButton('↶ History',()=>void openHistory());
historyTrigger.className='story-history-trigger';historyTrigger.title='Last 3 committed card changes';historyTrigger.disabled=true;
$('storyId').after(historyTrigger);
const historyDialog=historyElement('dialog','','story-history-dialog');
historyDialog.setAttribute('aria-labelledby','storyHistoryTitle');
const historyTitle=historyElement('h3','Card history');historyTitle.id='storyHistoryTitle';
const historyHeader=historyElement('div','','story-history-header');
const historyReload=historyButton('Refresh',()=>void openHistory(true));
const historyClose=historyButton('Close',()=>historyDialog.close());
historyHeader.append(historyTitle,historyReload,historyClose);
const historyHint=historyElement('p','Last 3 committed changes to this card. Staged and unsaved edits are excluded. Chapter/Sequence history covers the card itself, not descendant Episodes.','story-history-hint');
const historyStatus=historyElement('p','','story-history-hint');historyStatus.setAttribute('role','status');
const historyList=historyElement('div','','story-history-list');
const historyControls=historyElement('div','','story-history-controls');
const historyBody=historyElement('div','','story-history-body');
historyDialog.append(historyHeader,historyHint,historyStatus,historyList,historyControls,historyBody);document.body.append(historyDialog);
function clearHistoryView(){
  historyRun++;historyEntries=[];historySelected=0;historyMode='diff';
  historyTitle.textContent='Card history';historyStatus.textContent='';historyList.replaceChildren();historyControls.replaceChildren();historyBody.replaceChildren();historyReload.disabled=false;
}
historyDialog.addEventListener('close',()=>{if(!historyDialog.open)clearHistoryView()});
function resetHistory(){historyCache.clear();if(historyDialog.open)historyDialog.close();clearHistoryView()}
function invalidateHistory(id){historyCache.delete(id)}
function historyCacheSet(id,value){
  historyCache.delete(id);historyCache.set(id,value);
  while(historyCache.size>historyCacheLimit)historyCache.delete(historyCache.keys().next().value);
}
async function historySnapshot(id,sha,allowMissing=false){
  if(!sha)return null;
  if(!/^[0-9a-f]{40}$/i.test(sha))throw Error('Invalid history commit SHA');
  const file=await request(path(id)+'?ref='+encodeURIComponent(sha),'GET',undefined,allowMissing);
  if(!file)return null;
  const raw=decode(file),card=JSON.parse(raw);
  // Historical data can predate the current schema; never normalize or mutate it.
  if(!card||typeof card!=='object'||Array.isArray(card)||card.id!==id)throw Error('Historical card identity mismatch');
  return {raw,card};
}
async function loadCardHistory(id){
  const commits=await request('/commits?sha='+encodeURIComponent(branch)+'&path='+encodeURIComponent('story-cards/'+id+'.json')+'&per_page='+historyDepth);
  if(!Array.isArray(commits))throw Error('Invalid card history response');
  const snapshots=new Map();
  const get=(sha,missing=false)=>{
    if(!sha)return Promise.resolve(null);
    if(!snapshots.has(sha))snapshots.set(sha,historySnapshot(id,sha,missing));
    return snapshots.get(sha);
  };
  const result=[];
  for(const commit of commits.slice(0,historyDepth)){
    if(!commit||!Array.isArray(commit.parents))throw Error('Invalid card history commit');
    const after=await get(commit.sha);
    if(!after)throw Error('Historical version unavailable: '+commit.sha);
    const parent=commit.parents[0]?.sha||null;
    const before=await get(parent,true);
    result.push({sha:commit.sha,date:commit.commit?.committer?.date||commit.commit?.author?.date||'',message:commit.commit?.message||'(No commit message)',before,after,merge:commit.parents.length>1});
  }
  return result;
}
async function openHistory(force=false){
  if(!active()||busy||!current?.sha)return;
  const id=current.id,blob=current.sha,e=epoch,title=$('storyTitle').value;
  clearHistoryView();const runId=historyRun;
  const live=()=>historyDialog.open&&epoch===e&&historyRun===runId&&current?.id===id;
  historyTitle.textContent='Card history — '+title;
  historyStatus.textContent='Loading committed history…';historyReload.disabled=true;
  if(!historyDialog.open)historyDialog.showModal();
  try{
    await verify();if(!live())return;
    const cached=historyCache.get(id);
    let entries;
    if(!force&&cached?.blob===blob){entries=cached.entries;historyCacheSet(id,cached)}
    else{entries=await loadCardHistory(id);if(!live())return;historyCacheSet(id,{blob,entries})}
    if(!live())return;
    historyEntries=entries;
    historyStatus.textContent=entries.length?entries.length+' committed change(s) · newest first':'No committed changes found for this file path.';
    renderHistory();
  }catch(err){if(live())historyStatus.textContent='History unavailable: '+err.message}
  finally{if(live())historyReload.disabled=false}
}
// Bounded token-level LCS. Preserve exact whitespace and fall back to a
// changed middle block for unusually large edits rather than freezing the UI.
function historyDiff(before,after){
  const tokens=s=>s.match(/[^\S\r\n]+|\r\n|[\r\n]|[^\s]+/gu)||[];
  const a=tokens(before),b=tokens(after),out=[];
  const add=(kind,value)=>{if(!value)return;const last=out[out.length-1];if(last?.kind===kind)last.text+=value;else out.push({kind,text:value})};
  let start=0,end=0;
  while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;
  add('same',a.slice(0,start).join(''));
  const x=a.slice(start,a.length-end),y=b.slice(start,b.length-end);
  if(!x.length||!y.length||x.length*y.length>200000){
    add('remove',x.join(''));add('add',y.join(''));
  }else{
    const w=y.length+1,dp=new Uint32Array((x.length+1)*w);
    for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)dp[i*w+j]=x[i]===y[j]?1+dp[(i+1)*w+j+1]:Math.max(dp[(i+1)*w+j],dp[i*w+j+1]);
    let i=0,j=0;
    while(i<x.length||j<y.length){
      if(i<x.length&&j<y.length&&x[i]===y[j]){add('same',x[i]);i++;j++}
      else if(i<x.length&&(j===y.length||dp[(i+1)*w+j]>=dp[i*w+j+1]))add('remove',x[i++]);
      else add('add',y[j++]);
    }
  }
  if(end)add('same',a.slice(a.length-end).join(''));
  return out;
}
const historyLabels={manuscript:'Manuscript / Original Text',notes:'Notes',title:'Title',story:'Story',type:'Type',status:'Status',parent:'Parent',order:'Order',tags:'Tags',targetEpisodes:'Target Episodes',sourceSeeds:'Source Seeds',version:'Schema version',id:'Card ID'};
function historyValue(value){
  if(value===undefined)return '(not present)';
  if(typeof value==='string')return value;
  return JSON.stringify(value,null,2);
}
function historyFields(before,after){
  const a=before?.card||{},b=after?.card||{};
  const keys=[...new Set([...Object.keys(historyLabels),...Object.keys(a),...Object.keys(b)])];
  return keys.filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k])).map(k=>({key:k,label:historyLabels[k]||k,before:historyValue(a[k]),after:historyValue(b[k])}));
}
function historyDiffPane(title,parts,side){
  const wrapper=historyElement('div','','story-history-pane');wrapper.append(historyElement('strong',title));
  const pre=historyElement('pre');
  for(const p of parts){
    if(p.kind==='same')pre.append(document.createTextNode(p.text));
    else if(p.kind===side){const mark=historyElement('mark',p.text,'story-history-'+side);pre.append(mark)}
  }
  if(!pre.textContent)pre.textContent='(empty)';
  wrapper.append(pre);return wrapper;
}
function historyCopyButton(label,value){
  return historyButton(label,async()=>{
    const runId=historyRun;
    try{await navigator.clipboard.writeText(value);if(historyDialog.open&&runId===historyRun)historyStatus.textContent='Copied to clipboard.'}
    catch{if(historyDialog.open&&runId===historyRun)historyStatus.textContent='Clipboard unavailable. Select and copy the displayed text manually.'}
  });
}
function renderHistory(){
  historyList.replaceChildren();historyControls.replaceChildren();historyBody.replaceChildren();
  for(const [i,entry] of historyEntries.entries()){
    const b=historyButton('',()=>{historySelected=i;historyMode='diff';renderHistory()});
    b.className='story-history-entry';b.setAttribute('aria-pressed',String(i===historySelected));
    const date=new Date(entry.date),when=Number.isNaN(date.getTime())?'Unknown date':date.toLocaleString();
    const changed=historyFields(entry.before,entry.after).map(f=>f.label).join(', ');
    b.append(historyElement('strong','#'+(i+1)+' · '+when),historyElement('span',entry.message.split('\n')[0]),historyElement('small',entry.sha.slice(0,8)+' · '+(!entry.before?'Created':changed||'No field changes')));
    historyList.append(b);
  }
  const entry=historyEntries[historySelected];if(!entry)return;
  for(const [value,label] of [['diff','Changes'],['before','Before'],['after','After']]){
    const b=historyButton(label,()=>{historyMode=value;renderHistory()});b.setAttribute('aria-pressed',String(historyMode===value));historyControls.append(b);
  }
  if(entry.merge)historyBody.append(historyElement('p','Merge commit: compared against its first parent.','story-history-hint'));
  if(historyMode==='diff'){
    if(!entry.before)historyBody.append(historyElement('p','Card did not exist before this commit.','story-history-hint'));
    const fields=historyFields(entry.before,entry.after);
    if(!fields.length)historyBody.append(historyElement('p','No field changes (possibly formatting only).'));
    for(const f of fields){
      const section=historyElement('div','','story-history-field');
      section.append(historyElement('h4',f.label));
      const panes=historyElement('div','','story-history-panes'),parts=historyDiff(f.before,f.after);
      panes.append(historyDiffPane('Before',parts,'remove'),historyDiffPane('After',parts,'add'));section.append(panes);historyBody.append(section);
    }
  }else{
    const snapshot=entry[historyMode];
    if(!snapshot){historyBody.append(historyElement('p','Card did not exist at this revision.'));return}
    for(const [key,label] of [['manuscript','Manuscript / Original Text'],['notes','Notes']]){
      const value=snapshot.card[key];if(typeof value!=='string')continue;
      const section=historyElement('div','','story-history-field');
      section.append(historyElement('h4',label),historyCopyButton('Copy '+label,value),historyElement('pre',value||'(empty)'));historyBody.append(section);
    }
    const raw=historyElement('details');raw.append(historyElement('summary','Full original card JSON'),historyCopyButton('Copy original JSON',snapshot.raw),historyElement('pre',snapshot.raw));historyBody.append(raw);
  }
}

export function clearStories(message=''){
  if(storyCommitDialog?.open)storyCommitDialog.close('cancel');
  exitStoryFullscreen(false);resetHistory();resetDaily();if(manuscriptFontDialog.open)manuscriptFontDialog.close();if(tagSizeDialog.open)tagSizeDialog.close();clearGraph();pending.clear();originals.clear();clearStructuralDrafts();manuscriptCleanPreview=false;epoch++;adminApi=null;base=null;branch=null;repoId=null;busy=false;cards=[];current=null;baseline=null;
  $('storyWorkspace').hidden=true;$('storyEdit').reset();$('storyEdit').hidden=true;$('storyParent').replaceChildren();$('storyId').textContent='';$('storySearch').value='';$('storyFilter').value='';unlinkedOnly.checked=false;unassignedChapterOnly.checked=false;emptyManuscriptOnly.checked=false;filledManuscriptOnly.checked=false;aiDraftedOnly.checked=false;$('storyList').replaceChildren();$('storyMetrics').textContent='';setBusy(false);status(message);
}
function setBusy(value){busy=value;for(const el of $('storyPanel').querySelectorAll('input,textarea,select,button'))el.disabled=value;floatToggle.disabled=value||reducedMotion.matches;renderTags();updateBatch();floatSync()}
async function run(fn){if(busy)return;const e=epoch;setBusy(true);try{await fn()}catch(err){if(e===epoch)status(err.message)}finally{if(e===epoch)setBusy(false)}}
async function request(suffix='',method='GET',body,allowMissing=false){
  if(!active())throw Error('Admin login required');const e=epoch;
  let data;try{data=await adminApi(base+suffix,method,body,allowMissing)}catch(err){throw Error((suffix||'/repository')+': '+err.message)}
  if(e!==epoch||!active())throw Error('Session ended');return data;
}
async function verify(){const r=await request();if(r.private!==true||r.visibility!=='private'||r.full_name.toLowerCase()!==('lazyjobseeker/'+decodeURIComponent(base.slice(API.length))).toLowerCase()||(repoId!==null&&r.id!==repoId)){const api=adminApi;clearStories('Connection refused: repository must remain private and unchanged.');adminApi=api;throw Error('Private repository required')}repoId=r.id;if(!branch)branch=r.default_branch;if(typeof branch!=='string'||!branch)throw Error('Initialize the repository first')}
const ref=()=>'?ref='+encodeURIComponent(branch);
function decode(f){if(f.encoding!=='base64')throw Error('Unsupported file encoding');return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)))}
function encode(s){const bytes=new TextEncoder().encode(s);if(bytes.length>700000)throw Error('Card too large (700 KB limit)');let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary)}
function normalizeLegacyCard(c){const parts=['initial','event','final'].map(k=>typeof c[k]==='string'?c[k].trim():'').filter(Boolean);if(parts.length)c.notes=[c.notes,...parts].filter(Boolean).join('\n\n');for(const k of ['initial','event','final'])delete c[k];return c}
function validate(c,id){
  if(!c||c.version!==1||c.id!==id||!idPattern.test(id)||!TYPES.includes(c.type)||!PHASES.includes(c.status))throw Error('Invalid story card: '+id);
  for(const k of ['story','title','parent','tags','notes','manuscript'])if(typeof c[k]!=='string')throw Error('Invalid field '+k);
  if(!c.story.trim()||!c.title.trim()||c.story.length>120||c.title.length>200||!Number.isSafeInteger(c.order)||c.order<0||c.order>100000||!Number.isSafeInteger(c.targetEpisodes)||c.targetEpisodes<0||c.targetEpisodes>10000||c.parent&&!idPattern.test(c.parent))throw Error('Invalid card metadata');
  if(isSeed(c)){if(c.story!==SEED_STORY||c.parent!==''||c.order!==0||c.status!=='brainstorming'||c.targetEpisodes!==0)throw Error('Invalid Seed metadata: '+id)}
  else if(c.story.trim().toLowerCase()===SEED_STORY.toLowerCase())throw Error('Seed is reserved for seed cards');
  c.sourceSeeds=validateSourceIds(c);
  return normalizeLegacyCard(c);
}
function formCard(){const c={version:1,id:current.id};for(const [key,id] of Object.entries(fields))c[key]=['order','targetEpisodes'].includes(key)?Number($(id).value):$(id).value;c.sourceSeeds=[...current.sourceSeeds];return c}
function dirtyCard(){return !!current&&JSON.stringify(formCard())!==baseline}
function updateBatch(){historyTrigger.disabled=busy||!current?.sha;updateSeedEditor();renderProvenance();updateManuscriptReader();updateManuscriptCount();loadedCount.textContent='Loaded '+cards.length+' cards';batchCount.textContent='Staged '+pending.size+' cards · '+deletedCards.size+' deletion(s)'+(dirtyCard()?' · current card has unstaged edits':'');batchCommit.disabled=busy||(!stagedCount()&&!dirtyCard());batchDiscard.disabled=busy||(!stagedCount()&&!dirtyCard());undoDeletion.hidden=!deletedCards.size;undoDeletion.disabled=busy;$('storySave').disabled=busy||!current||(!dirtyCard()&&!!current.sha);syncStoryFullscreen()}
function stage(){if(!current)return;if(!$('storyEdit').reportValidity())throw Error('Complete required card fields');const c=validate(formCard(),current.id);assertAnnotationSyntax(c.manuscript);validateSourceReferences(c,effectiveCards());if(isAggregate(c)&&(c.manuscript||c.tags))throw Error('Move existing manuscript and tags to Episodes before staging a Chapter or Sequence');const original=originals.get(c.id);if(original&&sameCard(c,original.card)){pending.delete(c.id)}else{pending.set(c.id,{card:c,sha:current.sha})}baseline=JSON.stringify(c);cards=cards.filter(x=>x.id!==c.id);cards.push(c);render();renderTags();updateBatch();status(pending.size+' card(s) staged locally; not committed')}
function leaveCard(){if(dirtyCard())stage();return true}
function stageCardValue(c){
 const old=originals.get(c.id),draft=pending.get(c.id);
 if(old&&sameCard(c,old.card))pending.delete(c.id);
 else pending.set(c.id,{card:c,sha:draft?draft.sha:old?.sha??null});
 cards=cards.filter(x=>x.id!==c.id);cards.push(c);
}
function openLocalCard(c){
 openCard(c,pending.get(c.id)?.sha??originals.get(c.id)?.sha??null);
}
function hideCurrentCard(){
 current=null;baseline=null;manuscriptCleanPreview=false;$('storyEdit').reset();$('storyEdit').hidden=true;$('storyId').textContent='';
}
function focusStructuralDestination(id){
 if(current?.id!==id)return;
 if(storyFullscreenActive())focusStoryFullscreen();else $('storyTitle').focus({preventScroll:true});
 resetEpisodeScroll();
}
function sortedParentCards(all,type,project,selfId){
 const expected=type==='sequence'?['chapter']:type==='episode'?['chapter','sequence']:[];
 return all.filter(c=>expected.includes(c.type)&&c.story===project&&c.id!==selfId)
  .sort((a,b)=>expected.indexOf(a.type)-expected.indexOf(b.type)||a.order-b.order||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
}
function parentOptions(selected=''){const root=$('storyParent');root.replaceChildren(new Option('Unassigned / root',''));const type=$('storyType').value,project=$('storyProject').value;for(const c of sortedParentCards(cards,type,project,current?.id))root.add(new Option(c.title,c.id));if(selected&&!Array.from(root.options).some(o=>o.value===selected)){const opt=new Option('Invalid or missing parent',selected);root.add(opt)}root.value=selected}
function openCard(c,sha=null){manuscriptCleanPreview=false;if(historyDialog.open){historyDialog.close();clearHistoryView()}current={id:c.id,sha,type:c.type,sourceSeeds:[...sourceIds(c)]};sourceSearch.value='';sourceSelect.replaceChildren();$('storyEdit').hidden=false;$('storyId').textContent=c.id;for(const [key,id] of Object.entries(fields))if(key!=='parent')$(id).value=c[key];parentOptions(c.parent);baseline=JSON.stringify(formCard());tagSearch.value='';renderTags();updateBatch();}
function render(){syncGraph();const q=$('storySearch').value.trim().toLowerCase(),type=$('storyFilter').value,byId=new Map(cards.map(c=>[c.id,c]));const root=$('storyList');root.replaceChildren();$('storyMetrics').textContent= TYPES.map(t=>t+': '+cards.filter(c=>c.type===t).length).join(' · ')+' · '+cards.filter(c=>c.status==='complete').length+' complete';for(const c of [...cards].sort((a,b)=>a.story.localeCompare(b.story)||TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.order-b.order||a.title.localeCompare(b.title))){if(aiDraftedOnly.checked&&!isAiDraftedSeed(c)||filledManuscriptOnly.checked&&(!isSeed(c)||cleanManuscript(c.manuscript).trim()==='')||emptyManuscriptOnly.checked&&(!isSeed(c)||cleanManuscript(c.manuscript).trim()!=='')||unassignedChapterOnly.checked&&(c.type!=='episode'||hasAssignedChapter(c,byId))||unlinkedOnly.checked&&(!isSeed(c)||derivedEpisodes(c.id,cards).length)||type&&type!==c.type||q&&!Object.values(c).join(' ').toLowerCase().includes(q)||!graphAllows(c.id))continue;const b=document.createElement('button');b.type='button';b.className='search-result';const title=document.createElement('span');title.className='result-title';title.textContent=c.title;const meta=document.createElement('span');meta.className='result-meta';meta.textContent=c.story+' · '+c.type+' · '+c.order+' · '+c.status+(c.type==='episode'&&sourceIds(c).length?' · '+sourceIds(c).length+' sources':isSeed(c)?' · '+derivedEpisodes(c.id,cards).length+' derived':'')+(pending.has(c.id)?' · STAGED':'');const length=document.createElement('span');length.className='result-meta';length.dataset.cardId=c.id;length.textContent=cardLengthText(c);b.append(title,meta,length);b.onclick=()=>editCard(c.id);root.append(b)}}
async function refresh(){resetHistory();await verify();const head=(await request('/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/'))).object.sha;const query='?ref='+encodeURIComponent(head);const root=await request('/contents'+query);if(!Array.isArray(root))throw Error('Cannot verify Contents access');const listing=root.some(f=>f.name==='story-cards')?await request('/contents/story-cards'+query):null;if(listing!==null&&!Array.isArray(listing))throw Error('Invalid card directory');if(listing&&listing.length>=1000)throw Error('Card directory limit reached; refusing partial index');const files=(listing||[]).filter(f=>f.type==='file'&&f.name.endsWith('.json'));const next=[],nextOriginals=new Map();for(let i=0;i<files.length;i+=6){const batch=await Promise.all(files.slice(i,i+6).map(async f=>{const id=f.name.slice(0,-5);const data=await request(path(id)+query);const card=validate(JSON.parse(decode(data)),id);nextOriginals.set(id,{card,sha:data.sha});return card}));next.push(...batch)}cards=next;originals.clear();for(const [id,original] of nextOriginals)originals.set(id,original);$('storyWorkspace').hidden=false;render();updateBatch();status('');void ensureDaily(true)}
async function loadRepository(api){
  if(busy||((stagedCount()||dirtyCard())&&!window.confirm('Discard all local Story Card drafts and reload repository?')))return;
  const name=$('storyRepo').value.trim();
  clearStories();adminApi=api;
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)||name.toLowerCase()==='lazyjobseeker.github.io'){status('Choose a separate private repository.');return}
  base=API+encodeURIComponent(name);
  await run(async()=>{try{await refresh();$('storyWorkspace').hidden=false}catch(err){clearStories('Card loading refused: '+err.message+' — check Admin PAT repository and Contents permissions.');adminApi=api}});
}
export function showStories(api){if(!adminApi){adminApi=api;loadRepository(api)}else{syncGraph();cy?.resize();void ensureDaily()}}
$('storyLoad').onclick=()=>{if(adminApi)loadRepository(adminApi)};
$('storyRefresh').onclick=()=>run(async()=>{if((stagedCount()||dirtyCard())&&!window.confirm('Discard all local Story Card drafts and refresh?'))return;pending.clear();clearStructuralDrafts();try{await refresh()}catch(err){const api=adminApi;clearStories('Card loading refused: '+err.message);adminApi=api;return}current=null;baseline=null;$('storyEdit').reset();$('storyEdit').hidden=true;$('storyId').textContent=''});
function newCard(type='episode'){
 if(!active()||busy)return;
 try{leaveCard()}catch(err){status(err.message);return}
 const c={version:1,id:crypto.randomUUID(),story:type==='seed'?SEED_STORY:'',title:'',type,parent:'',order:0,status:'brainstorming',tags:'',targetEpisodes:0,notes:'',manuscript:''};
 openCard(c);$('storyTitle').focus();
}
$('storyNew').onclick=()=>newCard('episode');
$('storyNewSeed').onclick=()=>newCard('seed');
$('storySearch').oninput=render;$('storyFilter').onchange=()=>{if($('storyFilter').value!=='seed'){unlinkedOnly.checked=false;emptyManuscriptOnly.checked=false;filledManuscriptOnly.checked=false;aiDraftedOnly.checked=false;}if($('storyFilter').value!=='episode')unassignedChapterOnly.checked=false;render()};
// Reclassification preserves card identity. Seed -> Episode remains derivation.
function reclassificationHistory(source){
 return '## Original Notes\n'+source.notes+'\n\n## Demotion History\n'+
 'Original type: '+source.type+'\nOriginal sourceSeeds: '+JSON.stringify(sourceIds(source))+'\nOriginal story: '+source.story+'\nOriginal status: '+source.status+'\nOriginal parent: '+(source.parent||'Unassigned')+'\nOriginal order: '+source.order+'\nOriginal targetEpisodes: '+source.targetEpisodes;
}
function planReclassification(source,type,story,all){
 if(!TYPES.includes(type)||type===source.type)throw Error('Invalid card type transition');
 if(isSeed(source)&&type==='episode')throw Error('Use Create Episode from Seed to preserve the original Seed.');
 if(isSeed(source)){
   const refs=derivedEpisodes(source.id,all);
   if(refs.length)throw Error('Cannot reclassify a linked Seed. Source Seed references: '+refs.map(c=>c.title).join(', '));
 }
 if((type==='chapter'||type==='sequence')&&(source.manuscript||source.tags))throw Error('Chapter / Sequence cannot hold their own manuscript or tags. Move them to Episodes before changing type; nothing was removed.');
 if(type!=='seed'&&type!=='episode'&&sourceIds(source).length)throw Error('Unlink Source Seeds before changing the Episode type, or change to Seed to preserve the references in Notes.');
 let next={...source,type,sourceSeeds:[...sourceIds(source)]};
 if(type==='seed'){
   next={...next,story:SEED_STORY,parent:'',order:0,status:'brainstorming',targetEpisodes:0,sourceSeeds:[],notes:reclassificationHistory(source)};
 }else if(isSeed(source)){
   if(!story?.trim()||story.trim().toLowerCase()===SEED_STORY.toLowerCase()||story.trim().length>120)throw Error('Enter a valid Story name (not Seed; maximum 120 characters).');
   next={...next,story:story.trim(),parent:'',order:0,status:'brainstorming',targetEpisodes:0,sourceSeeds:[]};
 }else if(source.parent){
   const p=all.find(c=>c.id===source.parent);
   if(!p||p.story!==source.story||!((type==='sequence'&&p.type==='chapter')||(type==='episode'&&['chapter','sequence'].includes(p.type)))){
     next.notes=source.notes+'\n\n## Type Change History\nOriginal type: '+source.type+'\nOriginal parent: '+source.parent+'\nOriginal order: '+source.order;
     next.parent='';next.order=0;
   }
 }
 assertCardGraph([...all.filter(c=>c.id!==source.id),next]);
 return next;
}
$('storyType').onchange=()=>{
 if(!current||busy)return;
 const type=$('storyType').value;
 // Keep the old form valid until the user accepts the transition.
 $('storyType').value=current.type;
 if(type===current.type)return;
 void run(async()=>{
   const raw=formCard(),existing=!!(current.sha||pending.has(current.id)||originals.has(current.id)),all=effectiveCards();
   const source=existing?validate(raw,raw.id):raw;
   // A completely new regular card can choose its initial non-Seed type
   // before it has a story or title; all other conversions use the same checks.
   if(!existing&&!isSeed(source)&&type!=='seed'){
     const next=planReclassification(source,type,source.story,all);
     openCard(next,null);baseline=null;renderTags();updateBatch();return;
   }
   // Check reference and content constraints before opening a dialog.
   const provisionalStory=isSeed(source)&&type!=='seed'?'Unassigned':source.story;
   planReclassification(source,type,provisionalStory,all);
   assertAnnotationSyntax(source.manuscript);
   const stories=[...new Set(all.filter(c=>!isSeed(c)&&c.story.trim()).map(c=>c.story))].sort((a,b)=>a.localeCompare(b));
   const needsStory=isSeed(source)&&type!=='seed';
   const message='Change "'+(source.title||'Untitled draft')+'" from '+source.type+' to '+type+'?\n\nThe same ID, raw manuscript, original Notes and tags are retained. '+(type==='seed'?'Story, hierarchy, status and Source Seed metadata will be recorded in Notes and reset.\n':'')+(source.parent&&type!=='seed'?'An incompatible parent and order will be recorded in Notes and reset.\n':'')+(source.type==='episode'&&!isAiDraftedEpisode(source)?charText(cleanManuscript(source.manuscript))+' will leave story progress and Writing Buffer if the new type is not Episode.\n':'')+(type==='episode'&&!isAiDraftedEpisode({...source,type})?'The manuscript will count toward story progress and Writing Buffer.\n':'')+(needsStory?'Enter the destination Story'+(stories.length?' (existing: '+stories.join(', ')+')':'')+'.\n':'')+'Changes are local until Review & commit all.';
   const answer=await structuralDialog({title:'Change card type',message,action:existing?'Stage type change':'Change type',initial:needsStory?(stories.length===1?stories[0]:''):null,inputLabel:'Destination Story',inputMaxLength:120});
   if(answer===null||current?.id!==source.id)return;
   let next=planReclassification(source,type,needsStory?answer:source.story,all);
   if(existing||next.title.trim()&&next.story.trim())next=validate(next,next.id);
   assertAnnotationSyntax(next.manuscript);encode(JSON.stringify(next,null,2)+'\n');
   const sha=current.sha;
   if(existing){
     captureStructuralBase();reclassificationPending=true;stageCardValue(next);
     openCard(next,sha);render();
   }else{openCard(next,null);baseline=null;}
   renderTags();updateBatch();status('Type changed to '+type+(existing?' — staged locally; use Review & commit all.':' — local draft; stage when ready.'));
 });
};
$('storyProject').oninput=()=>parentOptions($('storyParent').value);
createEpisodeButton.onclick=()=>{
 if(!current||busy||!isSeed(formCard()))return;
 try{
   const source=validate(formCard(),current.id);
   assertAnnotationSyntax(source.manuscript);
   if(dirtyCard()||(!current.sha&&!pending.has(current.id)))stage();
   const episode={version:1,id:crypto.randomUUID(),story:'',title:'',type:'episode',parent:'',order:0,status:'brainstorming',tags:'',targetEpisodes:0,notes:'## Source Seed\n'+source.title+'\n\n'+source.notes,manuscript:source.manuscript,sourceSeeds:[source.id]};
   openCard(episode);$('storyProject').focus();status('New Episode from Seed — add other source Seeds if needed, select a story and title; original Seed preserved. Not committed.');
 }catch(err){status(err.message)}
};
$('storyEdit').addEventListener('input',updateBatch);
$('storyEdit').addEventListener('change',updateBatch);
$('storyEdit').onsubmit=e=>{e.preventDefault();if(!busy)try{stage()}catch(err){status(err.message)}};
// Use editor-local dialogs in native fullscreen, and a body dialog when no card is open.
function structuralDialog({title,message,action,choices=null,initial=null,inputLabel='Episode title',inputMaxLength=200}){
 return new Promise((resolve,reject)=>{
  const dialog=document.createElement('dialog');dialog.setAttribute('aria-label',title);
  const heading=document.createElement('h3');heading.textContent=title;
  const desc=document.createElement('p');desc.style.whiteSpace='pre-wrap';desc.textContent=message;
  const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end';
  const cancel=document.createElement('button'),confirm=document.createElement('button');cancel.type=confirm.type='button';cancel.textContent='Cancel';confirm.textContent=action;
  let field=null;
  if(choices){field=document.createElement('select');field.setAttribute('aria-label','Deleted card');for(const item of choices)field.add(new Option(item.title,item.id))}
  else if(initial!==null){field=document.createElement('input');field.type='text';field.maxLength=inputMaxLength;field.value=initial;field.placeholder=inputLabel;field.setAttribute('aria-label',inputLabel);field.autocomplete='off'}
  dialog.append(heading,desc);
  if(field){dialog.append(field);field.addEventListener('input',()=>{confirm.disabled=!field.value.trim()});field.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!confirm.disabled)confirm.click()}});confirm.disabled=!field.value.trim()}
  actions.append(cancel,confirm);dialog.append(actions);
  let answer=null;cancel.onclick=()=>dialog.close('cancel');confirm.onclick=()=>{answer=field?field.value.trim():true;dialog.close('confirm')};
  (storyFullscreenActive()?storyEditorForm:document.body).append(dialog);storyCommitDialog=dialog;
  const cleanup=()=>{if(storyCommitDialog===dialog)storyCommitDialog=null;dialog.remove()};
  dialog.addEventListener('close',()=>{const result=dialog.returnValue==='confirm'?answer:null;cleanup();resolve(result)},{once:true});
  try{dialog.showModal();(field||cancel).focus()}catch(err){cleanup();reject(err)}
 });
}
async function insertEpisode(direction){
 let destination=null;
 await run(async()=>{
  if(!current||!storyFullscreenActive())return;
  const anchor=validate(formCard(),current.id),all=effectiveCards(),parent=narrativeParent(anchor,all);
  if(anchor.type!=='episode'||!parent)throw Error('Select an Episode with a valid parent before inserting.');
  const id=crypto.randomUUID(),siblings=orderedChildren(parent,all),plan=planEpisodeInsertion(siblings,anchor.id,direction,id);
  const title=await structuralDialog({title:'Insert Episode '+direction,message:'Parent: '+parent.title+'\nOrder: '+plan.order+'\n'+plan.changes.length+' existing sibling Order(s) will change. All insertion changes must be committed together.',action:'Create & edit',initial:''});
  if(title===null||current?.id!==anchor.id)return;
  const next=validate({version:1,id,story:anchor.story,title,type:'episode',parent:anchor.parent,order:plan.order,status:'brainstorming',tags:'',targetEpisodes:0,notes:'',manuscript:'',sourceSeeds:[]},id);
  const replacements=new Map(plan.changes.map(c=>[c.id,c]));
  assertCardGraph([...all.map(c=>replacements.get(c.id)||c),next]);
  for(const c of plan.changes){validate({...c},c.id);assertAnnotationSyntax(c.manuscript);if(c.id!==anchor.id&&!pending.has(c.id)&&!originals.has(c.id))throw Error('Missing original sibling metadata; refresh required.')}
  assertAnnotationSyntax(anchor.manuscript);
  if(dirtyCard()||(!current.sha&&!pending.has(anchor.id)))stage();
  captureStructuralBase();insertionPending=true;
  for(const c of plan.changes)stageCardValue(c);
  stageCardValue(next);openLocalCard(next);destination=next.id;
  render();renderTags();updateBatch();status('Episode inserted '+direction+' — '+plan.changes.length+' sibling Order(s) updated; staged as one batch, not committed.');
 });
 if(destination)focusStructuralDestination(destination);
}
async function deleteCurrentCard(){
 let destination=null;
 await run(async()=>{
  if(!current)return;
  const raw=formCard(),all=effectiveCards(),blockers=deletionBlockers(raw.id,all);
  if(blockers.length)throw Error('Cannot delete "'+raw.title+'": resolve child / Source Seed references first: '+blockers.map(c=>c.title).join(', '));
  let card=raw,draftOnly=false;
  try{card=validate({...raw},raw.id)}catch(err){
   if(current.sha||pending.has(raw.id)||originals.has(raw.id))throw err;
   draftOnly=true;
  }
  const neighbors=episodeNeighbors(raw,all),parent=narrativeParent(raw,all),original=originals.get(raw.id),sha=original?.sha??current.sha??null;
  const textual=all.filter(c=>c.id!==raw.id&&(c.notes.includes(raw.id)||c.manuscript.includes(raw.id)));
  const message='Delete "'+(raw.title||'Untitled draft')+'" ('+raw.type+')?\n\nManuscript: '+charText(cleanManuscript(raw.manuscript))+' · Notes: '+charText(raw.notes)+'\n'+(sourceIds(raw).length?'Outgoing Source Seed links will be removed with this Episode; the Seeds themselves will remain.\n':'')+(textual.length?'Textual ID references remain in: '+textual.map(c=>c.title).join(', ')+'. Review them manually.\n':'')+(sha?'This will remove the file from the private branch when committed; Git history is retained.':'This uncommitted draft will be removed locally.')+'\n\nDeletion is staged only. Undo is available until the deletion batch is finalized.';
  if(!await structuralDialog({title:'Stage card deletion',message,action:'Stage deletion'})||current?.id!==raw.id)return;
  captureStructuralBase();deletedCards.set(raw.id,{card,sha,draftOnly});pending.delete(raw.id);cards=cards.filter(c=>c.id!==raw.id);
  const target=[neighbors.next,neighbors.prev,parent,...cards].find(c=>c&&cards.some(x=>x.id===c.id));
  if(target){openLocalCard(cards.find(c=>c.id===target.id));destination=target.id}else hideCurrentCard();
  render();renderTags();updateBatch();status('Deletion staged: '+(raw.title||'Untitled draft')+' — Undo available; not committed.');
 });
 if(destination)focusStructuralDestination(destination);
}
async function showDeletedCards(){
 let destination=null;
 await run(async()=>{
  if(!deletedCards.size)return;
  const id=await structuralDialog({title:'Undo staged deletion',message:'Restore the selected card and its local edits. Restore any deleted parent or Source Seed first.',action:'Undo deletion',choices:[...deletedCards].map(([id,d])=>({id,title:(d.card.title||'Untitled draft')+' ('+d.card.type+')'}))});
  if(id===null)return;
  const d=deletedCards.get(id);if(!d)throw Error('Deletion no longer exists');
  if(!d.draftOnly)assertCardGraph([...effectiveCards(),d.card]);
  if(dirtyCard())stage();
  deletedCards.delete(id);
  if(d.draftOnly){openCard(d.card,null);baseline=null}else{stageCardValue(d.card);openLocalCard(d.card)}
  releaseStructuralBase();destination=id;render();renderTags();updateBatch();status('Restored: '+(d.card.title||'Untitled draft')+' — deletion undone.');
 });
 if(destination)focusStructuralDestination(destination);
}
async function validateSingleEpisodeParent(card,head){
  if(card.type!=='episode')throw Error('Single-card commit is available for Episodes only.');
  if(originals.has(card.id)&&originals.get(card.id).card.type!=='episode')throw Error('Commit card type conversions using Review & commit all.');
  if(!card.parent)return;
  const query='?ref='+encodeURIComponent(head);
  const load=async id=>{const f=await request(path(id)+query,'GET',undefined,true);return f?validate(JSON.parse(decode(f)),id):null};
  const parent=await load(card.parent);
  if(!parent||parent.story!==card.story||!['chapter','sequence'].includes(parent.type))throw Error('Parent is missing or incompatible in the committed repository. Commit the required parent changes together using Review & commit all.');
  if(parent.type==='sequence'&&parent.parent){
    const chapter=await load(parent.parent);
    if(!chapter||chapter.type!=='chapter'||chapter.story!==card.story)throw Error('Parent Sequence has an invalid committed Chapter. Commit the required hierarchy changes together.');
  }
}
async function commitStoryEntries(entries,{singleEpisode=false}={}){
  const structural=hasStructuralChanges(),deletions=structural?[...deletedCards.values()]:[];
  if(structural&&(singleEpisode||entries.length!==pending.size||entries.some(x=>pending.get(x.card.id)!==x)))throw Error('Commit all staged structural changes together.');
  for(const {card} of entries){validate({...card},card.id);assertAnnotationSyntax(card.manuscript)}
  await verify();
  const branchRef='/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/');
  const head=(await request(branchRef)).object.sha,query='?ref='+encodeURIComponent(head);
  const parent=await request('/git/commits/'+head),tree=[];
  if(structural){
    // Check the full card directory at the exact head used to build the commit.
    const listing=await request('/contents/story-cards'+query,'GET',undefined,true);
    assertStructuralSnapshot(structuralBase,listing===null&&structuralBase?.size===0?[]:listing);
    assertCardGraph(cards);
    for(const {card} of deletions)if(deletionBlockers(card.id,cards).length||cards.some(c=>c.id===card.id))throw Error('Deletion references changed: '+card.title);
  }
  if(singleEpisode)await validateSingleEpisodeParent(entries[0].card,head);
  const stagedById=new Map(entries.map(x=>[x.card.id,x.card])),removing=new Set(deletions.map(x=>x.card.id));
  const referenced=new Set(entries.flatMap(x=>sourceIds(x.card)));
  for(const id of referenced){
    if(removing.has(id))throw Error('Source Seed is staged for deletion: '+id);
    if(stagedById.has(id)){if(!isSeed(stagedById.get(id)))throw Error('Source is not a Seed: '+id);continue}
    const f=await request(path(id)+query,'GET',undefined,true);
    if(!f||!isSeed(validate(JSON.parse(decode(f)),id)))throw Error('Remote source Seed missing or changed: '+id);
  }
  const prepared=[];
  for(const {card,sha} of entries){
    if(removing.has(card.id))throw Error('Card cannot be updated and deleted together: '+card.title);
    const existing=await request(path(card.id)+query,'GET',undefined,true);
    if((existing?.sha||null)!==(sha||null))throw Error('Remote conflict: '+card.title+' — drafts retained; copy your edits before refreshing.');
    prepared.push({card,content:encode(JSON.stringify(card,null,2)+'\n')});
  }
  for(const {card,sha} of deletions){
    const existing=await request(path(card.id)+query,'GET',undefined,true);
    if((existing?.sha||null)!==(sha||null))throw Error('Remote deletion conflict: '+card.title+' — drafts retained.');
  }
  for(const {card,content} of prepared){
    const blob=await request('/git/blobs','POST',{content,encoding:'base64'});
    tree.push({path:'story-cards/'+card.id+'.json',mode:'100644',type:'blob',sha:blob.sha});
  }
  for(const {card,sha} of deletions)if(sha)tree.push({path:'story-cards/'+card.id+'.json',mode:'100644',type:'blob',sha:null});
  let commit=null;
  if(tree.length){
    const next=await request('/git/trees','POST',{base_tree:parent.tree.sha,tree});
    commit=await request('/git/commits','POST',{message:'Update '+entries.length+' story card(s)'+(deletions.some(d=>d.sha)?'; delete '+deletions.filter(d=>d.sha).length+' card(s)':''),tree:next.sha,parents:[head]});
    await verify();
    if((await request(branchRef)).object.sha!==head)throw Error('Remote branch advanced; drafts retained. Retry after reviewing conflicts.');
    await request('/git/refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'),'PATCH',{sha:commit.sha,force:false});
  }
  for(let i=0;i<entries.length;i++){const c=entries[i].card,sha=tree[i].sha;originals.set(c.id,{card:c,sha});invalidateHistory(c.id);if(current?.id===c.id)current.sha=sha}
  for(const {card} of entries)pending.delete(card.id);
  for(const {card} of deletions){originals.delete(card.id);invalidateHistory(card.id)}
  if(structural)clearStructuralDrafts();
  render();renderTags();updateBatch();status(commit?'Private commit: '+commit.sha+' · '+entries.length+' updated · '+deletions.filter(d=>d.sha).length+' deleted'+(pending.size?' · '+pending.size+' other card(s) remain staged':''):'Local draft deletion(s) finalized; no remote commit needed.');
}
function canCommitCurrentEpisode(){
 return !hasStructuralChanges()&&!!current&&formCard().type==='episode'&&(dirtyCard()||pending.has(current.id)||!current.sha);
}
// Browser-native confirm can leave native fullscreen. Keep the confirmation
// inside the editor's top layer while editing fullscreen.
function confirmEpisodeCommit(message){
  if(!storyFullscreenActive())return Promise.resolve(window.confirm(message));
  return new Promise((resolve,reject)=>{
    const dialog=document.createElement('dialog');
    dialog.setAttribute('aria-label','Confirm Episode commit');
    const description=document.createElement('p');description.style.whiteSpace='pre-wrap';description.textContent=message;
    const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end';
    const cancel=document.createElement('button'),confirm=document.createElement('button');
    cancel.type=confirm.type='button';cancel.textContent='Cancel';confirm.textContent='Commit';cancel.autofocus=true;
    cancel.onclick=()=>dialog.close('cancel');confirm.onclick=()=>dialog.close('confirm');
    actions.append(cancel,confirm);dialog.append(description,actions);storyEditorForm.append(dialog);storyCommitDialog=dialog;
    const cleanup=()=>{if(storyCommitDialog===dialog)storyCommitDialog=null;dialog.remove()};
    dialog.addEventListener('close',()=>{const accepted=dialog.returnValue==='confirm';cleanup();resolve(accepted)},{once:true});
    try{dialog.showModal()}catch(err){cleanup();reject(err)}
  });
}
function commitCurrentEpisode(){return run(async()=>{
  if(!canCommitCurrentEpisode())return;
  if(dirtyCard()||!pending.has(current.id))stage();
  const entry=pending.get(current.id);
  if(!entry)return status('No changes to this Episode');
  if(entry.card.type!=='episode')throw Error('Single-card commit is available for Episodes only.');
  const others=pending.size-1;
  const e=epoch;
  if(!await confirmEpisodeCommit('Commit only this private Episode?\n\n'+entry.card.title+(others?'\n\n'+others+' other staged card(s) will remain staged.':'')))return;
  if(e!==epoch||current?.id!==entry.card.id)return;
  await commitStoryEntries([entry],{singleEpisode:true});
})}
batchCommit.onclick=()=>run(async()=>{
  if(dirtyCard())stage();
  if(!stagedCount())return status('No staged changes');
  assertCardGraph(cards);
  const entries=[...pending.values()],deletions=[...deletedCards.values()];
  const message='Review '+entries.length+' updated / new card(s), '+deletions.length+' staged deletion(s) in ONE batch.\n\n'+entries.map(x=>'Update: '+x.card.title).concat(deletions.map(x=>(x.sha?'DELETE: ':'Discard local draft: ')+(x.card.title||'Untitled draft'))).join('\n')+(deletions.length?'\n\nDeleted files will remain in Git history, but Undo ends when this batch is finalized.':'');
  if(!await structuralDialog({title:'Review & commit all',message,action:entries.length||deletions.some(d=>d.sha)?'Commit batch':'Finalize local deletions'}))return;
  await commitStoryEntries(entries);
});
batchDiscard.onclick=()=>run(async()=>{if(!window.confirm('Discard all staged and unstaged Story Card changes, including pending deletions?'))return;pending.clear();clearStructuralDrafts();hideCurrentCard();await refresh()});
$('logout').addEventListener('click',e=>{if((stagedCount()||dirtyCard())&&!window.confirm('Log out and discard all uncommitted Story Card drafts?')){e.preventDefault();e.stopImmediatePropagation()}},true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void ensureDaily()});window.addEventListener('pagehide',()=>clearStories());window.addEventListener('pageshow',e=>{if(e.persisted)clearStories()});window.addEventListener('beforeunload',e=>{if(pending.size||dirtyCard()){e.preventDefault();e.returnValue=''}});

const graphRoot=$('story-graph-ui'),canvas=graphRoot.querySelector('.tg-canvas'),frame=graphRoot.querySelector('.tg-frame'),graphStatus=graphRoot.querySelector('.tg-status');
// Update canvas colors without rebuilding the graph or changing its viewport.
function applyAdminGraphTheme(graph){
 if(!graph)return;
 const dark=document.documentElement.dataset.theme==='dark';
 graph.style()
 .selector('node').style({color:dark?'#e2e8f0':'#334155','text-background-color':dark?'#1b222d':'#fff','background-color':dark?'#94a3b8':'#94a3b8'})
 .selector('node[kind="hub"]').style({'background-color':dark?'#7999b8':'#364b60'})
 .selector('node[kind="chapter"]').style({'background-color':dark?'#91b1cf':'#526c82'})
 .selector('node[kind="seed"], node[kind="seed-hub"]').style({'background-color':dark?'#d8bd71':'#ad8a36'})
 .selector('edge').style({'line-color':dark?'#8495ad':'#94a3b8'})
 .selector('edge[kind="provenance"]').style({'line-color':dark?'#d8bd71':'#ad8a36','target-arrow-color':dark?'#d8bd71':'#ad8a36'})
 .update();
}
document.addEventListener('admin-theme-change',()=>applyAdminGraphTheme(cy));
let cy=null,graphKey='',selected=null,loading=null;

 // Floating nodes: visual-only displacement around the settled layout.
 // The only persisted value is a boolean preference, never graph data.
const floatKey='story-graph-floating-v1';
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const floatToggle=document.createElement('input');floatToggle.type='checkbox';floatToggle.id='storyGraphFloating';
try{floatToggle.checked=localStorage.getItem(floatKey)!=='off'}catch{floatToggle.checked=true}
const floatLabel=document.createElement('label');floatLabel.style.cssText='display:inline-flex;align-items:center;gap:6px;margin:0 8px 0 auto;white-space:nowrap;font-size:.85em';
floatToggle.style.cssText='width:auto;margin:0';floatLabel.append(floatToggle,document.createTextNode('Floating nodes'));graphRoot.querySelector('.tg-tools').insertBefore(floatLabel,graphRoot.querySelector('[data-action="fullscreen"]'));
let floatTimer=null,floatClock=0,floatLast=0,floatUntil=0,floatHover=null,floatGrab=null;
const floatPointers=new Set(),floatAnchors=new Map();
function floatCancel(){if(floatTimer!==null)clearTimeout(floatTimer);floatTimer=null;floatLast=0}
function floatVisible(){return !!cy&&!graphRoot.hidden&&!$('storyPanel').hidden&&!$('storyWorkspace').hidden&&!document.hidden}
function floatAllowed(){return floatVisible()&&!storyFullscreenActive()&&floatToggle.checked&&!reducedMotion.matches&&!selected&&!floatHover&&!floatGrab&&!floatPointers.size&&!busy}
function floatInterval(n,m){return n>2000||m>6000?125:n>1000||m>3000?83:42}
function floatSync(){
 if(!floatAllowed()){floatCancel();return}
 if(floatTimer!==null)return;
 const interval=floatInterval(cy.nodes().length,cy.edges().length);
 floatTimer=setTimeout(floatTick,Math.max(interval,floatUntil-performance.now()));
}
function floatTick(){
 floatTimer=null;
 if(!floatAllowed()){floatLast=0;return}
 const now=performance.now();if(now<floatUntil){floatLast=0;floatSync();return}
 const dt=floatLast?Math.min(now-floatLast,150):0;floatLast=now;floatClock+=dt/1000;
 const amplitude=4/Math.max(cy.zoom(),0.08);
 cy.batch(()=>{for(const [id,a] of floatAnchors){const n=cy.getElementById(id);if(!n.length||n.locked()||n.grabbed())continue;
  const x=amplitude*(Math.sin(floatClock*a.speed+a.phase)-Math.sin(a.phase))/2;
  const y=amplitude*(Math.cos(floatClock*a.speed*.83+a.phase)-Math.cos(a.phase))/2;
  n.position({x:a.x+x,y:a.y+y});a.dx=x;a.dy=y;
 }});
 floatSync();
}
function floatRestore(){
 floatCancel();floatClock=0;
 if(cy)cy.batch(()=>{for(const [id,a] of floatAnchors){const n=cy.getElementById(id);if(!n.length||n.locked()||n.grabbed())continue;n.position({x:a.x,y:a.y});a.dx=0;a.dy=0}});
}
function floatViewport(){floatUntil=performance.now()+240;floatCancel();floatSync()}
function floatInit(graph){
 floatAnchors.clear();floatClock=0;floatUntil=0;floatHover=null;floatGrab=null;
 graph.nodes().forEach((n,i)=>{const p=n.position();const phase=(i*2.399963229728653)%(2*Math.PI);floatAnchors.set(n.id(),{x:p.x,y:p.y,phase,speed:2*Math.PI/(8+(i*7%13)),dx:0,dy:0})});
 graph.on('mouseover','node',ev=>{floatHover=ev.target.id();floatSync()});
 graph.on('mouseout','node',ev=>{if(floatHover===ev.target.id())floatHover=null;floatSync()});
 graph.on('grab','node',ev=>{floatGrab=ev.target.id();floatSync()});
 graph.on('free','node',ev=>{const n=ev.target,a=floatAnchors.get(n.id());if(a){const p=n.position();a.x=p.x-a.dx;a.y=p.y-a.dy}floatGrab=null;if(!floatToggle.checked||reducedMotion.matches)floatRestore();floatSync()});
 graph.on('viewport',floatViewport);
 floatSync();
}
floatToggle.onchange=()=>{try{localStorage.setItem(floatKey,floatToggle.checked?'on':'off')}catch{}if(!floatToggle.checked)floatRestore();floatSync()};
function floatMotionChange(){floatToggle.disabled=busy||reducedMotion.matches;floatLabel.title=reducedMotion.matches?'Paused by system reduced-motion preference':'Subtle motion around the graph layout';if(reducedMotion.matches)floatRestore();floatSync()}
if(reducedMotion.addEventListener)reducedMotion.addEventListener('change',floatMotionChange);else reducedMotion.addListener(floatMotionChange);
floatMotionChange();
canvas.addEventListener('pointerdown',e=>{floatPointers.add(e.pointerId);floatSync()},true);
function floatPointerEnd(e){floatPointers.delete(e.pointerId);floatSync()}
window.addEventListener('pointerup',floatPointerEnd,true);window.addEventListener('pointercancel',floatPointerEnd,true);
canvas.addEventListener('pointerleave',()=>{floatHover=null;floatSync()});
window.addEventListener('blur',()=>{floatPointers.clear();floatHover=null;floatSync()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){floatPointers.clear();floatHover=null}floatSync()});
if(window.MutationObserver){const observer=new MutationObserver(()=>{if(!floatVisible()){floatPointers.clear();floatHover=null}floatSync()});for(const el of [graphRoot,$('storyPanel'),$('storyWorkspace')])observer.observe(el,{attributes:true,attributeFilter:['hidden']})}

function clearGraph(){floatCancel();floatAnchors.clear();floatPointers.clear();floatHover=null;floatGrab=null;cy?.destroy();cy=null;graphKey='';selected=null;graphStatus.textContent='';frame.classList.remove('tg-expanded');if(document.fullscreenElement===frame)document.exitFullscreen().catch(()=>{});}
function graphAllows(id){return !cy||graphRoot.hidden||!selected||!cy.getElementById('card:'+id).hasClass('dim')}
function highlightGraph(){if(!cy)return;cy.elements().removeClass('dim focus neighbor match');if(selected){const near=selected.closedNeighborhood();cy.elements().difference(near).addClass('dim');selected.addClass('focus');selected.neighborhood('node').addClass('neighbor')}const q=$('storySearch').value.trim().toLowerCase();if(q)cy.nodes().filter(n=>n.data('label').toLowerCase().includes(q)).addClass('match');floatSync()}
async function editCard(id,{resetScroll=false}={}){return run(async()=>{if(deletedCards.has(id))throw Error('Card is staged for deletion; Undo first.');leaveCard();await verify();const draft=pending.get(id);if(draft){openCard(draft.card,draft.sha)}else if(hasStructuralChanges()){const local=cards.find(c=>c.id===id);if(!local)throw Error('Card unavailable in staged snapshot');openLocalCard(local)}else{const f=await request(path(id)+ref());const c=validate(JSON.parse(decode(f)),id);cards=cards.map(x=>x.id===id?c:x);openCard(c,f.sha);originals.set(id,{card:c,sha:f.sha});render()}if(document.fullscreenElement===frame)await document.exitFullscreen().catch(()=>{});frame.classList.remove('tg-expanded');if(storyFullscreenActive())focusStoryFullscreen();else $('storyTitle').focus();if(resetScroll)resetEpisodeScroll();status(draft?'Loaded staged card':'Loaded private card')})}
function syncGraph(){if(graphRoot.hidden||$('storyPanel').hidden||$('storyWorkspace').hidden)return;const key=JSON.stringify(cards.map(c=>[c.id,c.title,c.type,c.story,c.parent,c.tags,sourceIds(c)]));if(cy&&key===graphKey){cy.resize();highlightGraph();return}if(loading)return;const e=epoch;loading=Promise.resolve().then(async()=>{try{if(!window.cytoscape)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/assets/js/cytoscape.min.js';script.onload=resolve;script.onerror=()=>reject(Error('Graph library unavailable'));document.head.append(script)});if(e!==epoch||graphRoot.hidden||$('storyPanel').hidden||$('storyWorkspace').hidden)return;clearGraph();const nodes=new Map(),edges=[],storyTags=tagCatalog(false),seedTags=tagCatalog(true);const add=(id,label,kind)=>nodes.set(id,{data:{id,label,kind}});const link=(source,target,kind='normal')=>edges.push({data:{id:'edge:'+edges.length,source,target,kind}});for(const c of cards){const id='card:'+c.id;add(id,c.title,c.type);const story='story:'+c.story;add(story,c.story,isSeed(c)?'seed-hub':'hub');if(c.parent&&cards.some(p=>p.id===c.parent))link(id,'card:'+c.parent);else link(id,story);for(const seedId of sourceIds(c))if(cards.some(x=>x.id===seedId&&isSeed(x)))link(id,'card:'+seedId,'provenance');for(const tag of isAggregate(c)?[]:new Set(c.tags.split(',').map(t=>t.trim()).filter(Boolean))){const tid='tag:'+c.story+':'+tagKey(tag);add(tid,(isSeed(c)?seedTags:storyTags).get(tagKey(tag))?.tag||tag,'hub');link(id,tid)}}cy=window.cytoscape({container:canvas,elements:[...nodes.values(),...edges],minZoom:.08,maxZoom:5,wheelSensitivity:.2,style:[{selector:'node',style:{'background-color':'#94a3b8',width:9,height:9,label:'','font-size':11,'text-valign':'bottom','text-margin-y':6,color:'#334155','text-wrap':'wrap','text-max-width':130,'text-background-color':'#fff','text-background-opacity':.9}},{selector:'node[kind="hub"]',style:{'background-color':'#364b60',width:22,height:22,label:'data(label)','font-weight':'bold'}},{selector:'node[kind="seed-hub"]',style:{'background-color':'#ad8a36',width:22,height:22,label:'data(label)','font-weight':'bold'}},{selector:'node[kind="seed"]',style:{'background-color':'#ad8a36'}},{selector:'node[kind="chapter"]',style:{'background-color':'#526c82',width:16,height:16,label:'data(label)'}},{selector:'node.hover-label, node.focus, node.neighbor, node.match',style:{label:'data(label)'}},{selector:'edge',style:{width:.75,'line-color':'#94a3b8',opacity:.4}},{selector:'edge[kind="provenance"]',style:{width:1.5,'line-style':'dashed','line-color':'#ad8a36','target-arrow-shape':'triangle','target-arrow-color':'#ad8a36','arrow-scale':.7,'curve-style':'bezier',opacity:.85}},{selector:'.dim',style:{opacity:.12}},{selector:'node.dim',style:{label:''}},{selector:'.focus, .match',style:{'border-width':2,'border-color':'#7895b2'}}],layout:{name:'cose',animate:false,fit:true,padding:45,randomize:true,nodeRepulsion:()=>18000,nodeOverlap:32,idealEdgeLength:()=>125,edgeElasticity:()=>180,gravity:0.08,componentSpacing:100,numIter:1800,initialTemp:250,coolingFactor:0.97,minTemp:1,nodeDimensionsIncludeLabels:true}});applyAdminGraphTheme(cy);graphKey=key;floatInit(cy);cy.on('mouseover','node',ev=>ev.target.addClass('hover-label'));cy.on('mouseout','node',ev=>ev.target.removeClass('hover-label'));cy.on('tap','node',ev=>{if(busy)return;const n=ev.target;if(n.id().startsWith('card:')){editCard(n.id().slice(5));return}selected=n;highlightGraph();render()});cy.on('tap',ev=>{if(ev.target===cy){selected=null;highlightGraph();render()}});graphStatus.textContent=cards.length+' Cards · '+edges.length+' Links · '+edges.filter(x=>x.data.kind==='provenance').length+' dashed Seed links';highlightGraph()}catch(err){if(e===epoch){clearGraph();graphStatus.textContent='Graph unavailable — '+(err?.message||'Unknown error')+' — list remains available'}}finally{loading=null;if(e!==epoch&&!graphRoot.hidden&&!$('storyPanel').hidden&&!$('storyWorkspace').hidden)syncGraph()}})}
$('storyGraphToggle').onclick=()=>{graphRoot.hidden=!graphRoot.hidden;$('storyGraphToggle').textContent=graphRoot.hidden?'Show graph':'Hide graph';$('storyGraphToggle').setAttribute('aria-pressed',String(!graphRoot.hidden));selected=null;render();if(!graphRoot.hidden){cy?.resize();cy?.fit(undefined,35)}floatSync()};
graphRoot.querySelectorAll('[data-action]').forEach(b=>b.onclick=async()=>{const a=b.dataset.action;if(a==='fullscreen'){try{if(document.fullscreenElement===frame)await document.exitFullscreen();else if(frame.requestFullscreen)await frame.requestFullscreen();else frame.classList.toggle('tg-expanded')}catch{frame.classList.toggle('tg-expanded')}cy?.resize();return}if(!cy)return;if(a==='reset'){selected=null;$('storySearch').value='';$('storyFilter').value='';unlinkedOnly.checked=false;unassignedChapterOnly.checked=false;emptyManuscriptOnly.checked=false;filledManuscriptOnly.checked=false;aiDraftedOnly.checked=false;highlightGraph();cy.fit(undefined,35);render();return}cy.zoom({level:Math.max(cy.minZoom(),Math.min(cy.maxZoom(),cy.zoom()*(a==='in'?1.2:1/1.2))),renderedPosition:{x:canvas.clientWidth/2,y:canvas.clientHeight/2}})});
document.addEventListener('fullscreenchange',()=>cy?.resize());document.addEventListener('keydown',e=>{if(e.key==='Escape'){frame.classList.remove('tg-expanded');cy?.resize()}});if(window.ResizeObserver)new ResizeObserver(()=>{if(!graphRoot.hidden&&!$('storyPanel').hidden)cy?.resize()}).observe(canvas);


// Fullscreen editing uses the same form controls and staging flow, not a copy.
const storyEditorForm=$('storyEdit'),storyStageButton=$('storySave');
const storySingleCommit=document.createElement('button');storySingleCommit.type='button';storySingleCommit.textContent='Commit this Episode';storySingleCommit.title='Commit only the current Episode; other staged cards remain staged';storySingleCommit.hidden=true;storySingleCommit.disabled=true;storyStageButton.after(storySingleCommit);storySingleCommit.onclick=commitCurrentEpisode;
const storySingleCommitHome=document.createComment('original single commit button position');storySingleCommit.before(storySingleCommitHome);
const storyFullOpen=document.createElement('button');storyFullOpen.type='button';storyFullOpen.className='story-fullscreen-open';storyFullOpen.textContent='⛶ Fullscreen editor';storyFullOpen.setAttribute('aria-expanded','false');historyTrigger.after(storyFullOpen);
const storyEpisodeNav=document.createElement('span');storyEpisodeNav.className='story-episode-nav';storyEpisodeNav.setAttribute('role','group');storyEpisodeNav.setAttribute('aria-label','Navigate narrative cards');
const storyPrev=document.createElement('button'),storyNext=document.createElement('button'),storyUp=document.createElement('button');
for(const [button,label] of [[storyPrev,'Prev'],[storyNext,'Next'],[storyUp,'↑ Parent']]){button.type='button';button.className='story-fullscreen-open';button.textContent=label;button.disabled=true}
const storyBefore=document.createElement('button'),storyAfter=document.createElement('button');
for(const [button,label,direction] of [[storyBefore,'+ Before','before'],[storyAfter,'+ After','after']]){
 button.type='button';button.className='story-fullscreen-open';button.textContent=label;button.hidden=true;button.onclick=()=>void insertEpisode(direction);
}
const storyDelete=document.createElement('button');storyDelete.type='button';storyDelete.className='story-fullscreen-open';storyDelete.textContent='Delete…';storyDelete.title='Stage deletion of this card';storyDelete.onclick=()=>void deleteCurrentCard();
storyEpisodeNav.append(storyPrev,storyNext,storyUp,storyBefore,storyAfter,storyDelete);
storyFullOpen.after(storyEpisodeNav);
const storyNavHome=document.createComment('original episode navigation position');storyEpisodeNav.before(storyNavHome);
function syncEpisodeNav(){
 const c=current?formCard():null,all=effectiveCards(),{prev,next}=episodeNeighbors(c,all),parent=narrativeParent(c,all);
 for(const [button,target,label] of [[storyPrev,prev,'Previous'],[storyNext,next,'Next']]){
  button.disabled=busy||!target||storyEditorForm.hidden;
  button.title=target?label+' Episode: '+target.title:(c?.type==='episode'?'No '+label.toLowerCase()+' Episode in assigned narrative order':'Select an Episode to navigate');
  button.setAttribute('aria-label',button.title);
 }
 const parentLabel=parent?.type==='sequence'?'Sequence':parent?.type==='chapter'?'Chapter':'Parent';
 storyUp.textContent='↑ '+parentLabel;
 storyUp.disabled=busy||!parent||storyEditorForm.hidden;
 storyUp.title=parent?'Open '+parentLabel+': '+parent.title:'No assigned narrative parent';
 storyUp.setAttribute('aria-label',storyUp.title);
 for(const b of [storyBefore,storyAfter]){b.hidden=!storyFullscreenActive()||c?.type!=='episode';b.disabled=busy||!parent||storyEditorForm.hidden||c?.type!=='episode'}
 storyDelete.hidden=!c;storyDelete.disabled=busy||!c||storyEditorForm.hidden;
 const blockers=c?deletionBlockers(c.id,all):[];storyDelete.title=blockers.length?'Deletion blocked by '+blockers.length+' child / Source Seed reference(s); click for details':'Stage deletion of this card';
}
function resetEpisodeScroll(){
 // Reset after the destination has been loaded and focused, never before staging.
 for(const field of [manuscriptField,notesField])field.setSelectionRange(0,0);
 for(const panel of [manuscriptField,manuscriptReader,notesField,manuscriptLabel,notesLabel,tagPicker,provenance,storyFullSide,storyEditorForm]){
  panel.scrollTop=0;panel.scrollLeft=0;
 }
 if(!storyFullscreenActive())storyEditorForm.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
}
function navigateEpisode(direction){
 if(busy||!current)return;
 const target=episodeNeighbors(formCard(),effectiveCards())[direction];
 if(target)void editCard(target.id,{resetScroll:true});
}
storyPrev.onclick=()=>navigateEpisode('prev');storyNext.onclick=()=>navigateEpisode('next');
storyUp.onclick=()=>{
 if(busy||!current||storyEditorForm.hidden)return;
 const target=narrativeParent(formCard(),effectiveCards());
 if(target)void editCard(target.id,{resetScroll:true});
};

const storyFullToolbar=document.createElement('div');storyFullToolbar.className='story-fullscreen-toolbar';storyFullToolbar.hidden=true;
const storyFullTitle=document.createElement('strong');storyFullTitle.className='story-fullscreen-title';
const storyFullStatus=document.createElement('span');storyFullStatus.className='story-fullscreen-status';storyFullStatus.setAttribute('role','status');
const storyFullExit=document.createElement('button');storyFullExit.type='button';storyFullExit.textContent='Exit fullscreen';storyFullExit.className='story-fullscreen-exit';storyFullExit.title='Exit fullscreen (Esc)';storyFullExit.setAttribute('aria-keyshortcuts','Escape');
storyFullToolbar.append(storyFullTitle,storyFullStatus,storyFullExit);storyEditorForm.prepend(storyFullToolbar);
const storyFullSide=document.createElement('div');storyFullSide.className='story-fullscreen-side';
notesLabel.before(storyFullSide);storyFullSide.append(notesLabel,tagPicker,provenance);
manuscriptLabel.classList.add('story-fullscreen-manuscript');notesLabel.classList.add('story-fullscreen-notes');tagPicker.classList.add('story-fullscreen-tags');provenance.classList.add('story-fullscreen-sources');
const storyStageHome=document.createComment('original stage button position');storyStageButton.before(storyStageHome);
let storyFullNative=false;
function storyFullscreenActive(){return storyEditorForm.classList.contains('story-editor-expanded')}
function syncStoryFullscreen(){
 storyFullOpen.disabled=busy||!current||storyEditorForm.hidden;storyFullExit.disabled=false;syncEpisodeNav();
 storySingleCommit.hidden=!current||formCard().type!=='episode'||hasStructuralChanges();storySingleCommit.disabled=busy||storyEditorForm.hidden||!canCommitCurrentEpisode();
 batchCommit.hidden=storyFullscreenActive()&&!hasStructuralChanges()&&current?.type==='episode';batchCommit.textContent=storyFullscreenActive()?'Commit batch ('+stagedCount()+')':'Review & commit all';
 storyFullTitle.textContent=current?($('storyTitle').value||'Untitled card'):'';
 const statusText=$('storyStatus').textContent||'';
 storyFullStatus.textContent=storyFullscreenActive()?(statusText|| (current&&dirtyCard()?'Unstaged changes':'Ready')):'';
 if(storyFullscreenActive()&&(!current||storyEditorForm.hidden||$('storyPanel').hidden||$('storyWorkspace').hidden))exitStoryFullscreen(false);
}
function focusStoryFullscreen(){
 const target=isAggregate(current?formCard():null)||manuscriptCleanPreview?manuscriptReader:manuscriptField;
 if(target===manuscriptReader){target.tabIndex=0}target.focus({preventScroll:true});
}
function enterStoryFullscreen(){
 if(busy||!current||storyEditorForm.hidden||storyFullscreenActive())return;
 storyFullNative=false;storyEditorForm.classList.add('story-editor-expanded');document.body.classList.add('story-editor-fullscreen-active');
 storyFullSide.append(storyProgress);storyProgress.style.margin='0';
 storyFullToolbar.hidden=false;storyFullOpen.setAttribute('aria-expanded','true');storyFullToolbar.insertBefore(storyEpisodeNav,storyFullStatus);storyFullToolbar.insertBefore(storyStageButton,storyFullExit);storyFullToolbar.insertBefore(storySingleCommit,storyFullExit);storyFullToolbar.insertBefore(batchCommit,storyFullExit);storyFullToolbar.insertBefore(undoDeletion,storyFullExit);
 syncStoryFullscreen();floatSync();focusStoryFullscreen();
 if(storyEditorForm.requestFullscreen&&!document.fullscreenElement){
  try{Promise.resolve(storyEditorForm.requestFullscreen()).then(()=>{if(storyFullscreenActive()&&document.fullscreenElement===storyEditorForm)storyFullNative=true;else if(!storyFullscreenActive()&&document.fullscreenElement===storyEditorForm)document.exitFullscreen().catch(()=>{})}).catch(()=>{})}catch{}
 }
}
function exitStoryFullscreen(restoreFocus=true){
 if(!storyFullscreenActive())return;
 storyEditorForm.classList.remove('story-editor-expanded');document.body.classList.remove('story-editor-fullscreen-active');
 storyProgressHome.after(storyProgress);storyProgress.style.margin='12px 0';
 storyStageHome.after(storyStageButton);storySingleCommitHome.after(storySingleCommit);storyNavHome.after(storyEpisodeNav);batchCommitHome.after(batchCommit);undoDeletionHome.after(undoDeletion);batchCommit.hidden=false;batchCommit.textContent='Review & commit all';storyFullToolbar.hidden=true;storyFullOpen.setAttribute('aria-expanded','false');storyFullNative=false;
 if(document.fullscreenElement===storyEditorForm)document.exitFullscreen().catch(()=>{});
 floatSync();if(restoreFocus&&!storyEditorForm.hidden)storyFullOpen.focus({preventScroll:true});
}
storyFullOpen.onclick=enterStoryFullscreen;storyFullExit.onclick=()=>exitStoryFullscreen();
document.addEventListener('fullscreenchange',()=>{if(document.fullscreenElement===storyEditorForm){storyFullNative=true}else if(storyFullNative){exitStoryFullscreen()}});
// Capture Escape before focused editor controls can consume it. Browsers
// that reserve Escape for native fullscreen are handled by fullscreenchange.
function handleStoryFullscreenEscape(e){
 if((e.key!=='Escape'&&e.key!=='Esc')||!storyFullscreenActive()||e.isComposing||e.keyCode===229||e.repeat||document.querySelector('dialog[open]'))return;
 e.preventDefault();e.stopPropagation();exitStoryFullscreen();
}
window.addEventListener('keydown',handleStoryFullscreenEscape,true);
storyEditorForm.addEventListener('invalid',()=>{if(storyFullscreenActive())exitStoryFullscreen(false)},true);
if(window.MutationObserver){
 const storyFullObserver=new MutationObserver(()=>syncStoryFullscreen());
 for(const el of [storyEditorForm,$('storyPanel'),$('storyWorkspace')])storyFullObserver.observe(el,{attributes:true,attributeFilter:['hidden']});
 storyFullObserver.observe($('storyStatus'),{childList:true,characterData:true,subtree:true});
}
syncStoryFullscreen();
