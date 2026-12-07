// Pacific local time, independent of the browser's configured timezone.
export function pacificTimestamp(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'longOffset'}).formatToParts(now);
 const p=Object.fromEntries(parts.map(({type,value})=>[type,value]));
 const offset=p.timeZoneName.replace(/^GMT/,'');
 if(!/^[+-]\d{2}:\d{2}$/.test(offset))throw Error('Unsupported timezone offset');
 return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute+':'+p.second+' '+offset;
}
export function pacificDate(now=new Date()){return pacificTimestamp(now).slice(0,10)}
// Strict parser for the existing Thoughts format. Unsupported files fail closed.
export function parse(source){
 const m=source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
 if(!m)throw Error('Missing front matter');
 const body=m[2].match(/^\s*<!-- lang:ko -->\r?\n([\s\S]*?)\r?\n<!-- \/lang:ko -->\s*<!-- lang:en -->\r?\n([\s\S]*?)\r?\n<!-- \/lang:en -->\s*$/);
 if(!body)throw Error('Unsupported language block format');
 const lines=m[1].split(/\r?\n/);
 const title=lines.indexOf('title:');
 const tags=lines.indexOf('tags:');
 if(title<0||tags<0)throw Error('Unsupported title/tags format');
 function scalar(s){s=s.trim();if(s.startsWith('"'))return JSON.parse(s);if(s.startsWith("'")&&s.endsWith("'"))return s.slice(1,-1).replace(/''/g,"'");if(!s||/[:#\[\]{}&*!|>]/.test(s))throw Error('Unsupported YAML scalar');return s}
 const kt=lines[title+1]?.match(/^  ko: (.*)$/),et=lines[title+2]?.match(/^  en: (.*)$/);
 if(!kt||!et)throw Error('Unsupported bilingual title');
 let end=tags+1;const values=[];while(/^  - /.test(lines[end]||'')){values.push(scalar(lines[end].slice(4)));end++}
 if(/^\s/.test(lines[end]||'')&&lines[end].trim())throw Error('Unsupported tags');
 const created=lines.find(x=>/^created_at: /.test(x));
 const modified=lines.find(x=>/^last_modified_at: /.test(x));
 if(!created||!modified)throw Error('Missing timestamps');
 return {threads_source_id:lines.find(x=>/^threads_source_id: "[0-9]+"$/.test(x))?.match(/"([0-9]+)"/)?.[1],threads_source_language:lines.find(x=>/^threads_source_language: (ko|en)$/.test(x))?.split(': ')[1],lines,title,tags,end,koTitle:scalar(kt[1]),enTitle:scalar(et[1]),tagsText:values.join('\n'),ko:body[1],en:body[2]};
}
export function serialize(original,fields,now=new Date()){
 for(const k of ['koTitle','enTitle','ko','en'])if(!fields[k].trim())throw Error('Both languages require title and body');
 for(const k of ['ko','en'])if(/<!--\s*\/?lang:/i.test(fields[k]))throw Error('Reserved language marker in body');
 const tags=fields.tagsText.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const stamp=pacificTimestamp(now);
 const tagLines=tags.length?['tags:',...tags.map(x=>'  - '+JSON.stringify(x))]:['tags: []'];
 // Empty tags are represented as an empty block for compatibility with the parser.
 if(!tags.length)tagLines.splice(0,1,'tags:');
 const titleLines=['title:','  ko: '+JSON.stringify(fields.koTitle),'  en: '+JSON.stringify(fields.enTitle)];
 let lines=original?original.lines.slice():[...titleLines,...tagLines,'created_at: '+stamp,'last_modified_at: '+stamp];
 if(original){const edits=[[original.title,3,titleLines],[original.tags,original.end-original.tags,tagLines]].sort((a,b)=>b[0]-a[0]);for(const [i,n,v] of edits)lines.splice(i,n,...v);lines=lines.map(x=>/^last_modified_at: /.test(x)?'last_modified_at: '+stamp:x)}
 return '---\n'+lines.join('\n')+'\n---\n\n<!-- lang:ko -->\n'+fields.ko+'\n<!-- /lang:ko -->\n\n<!-- lang:en -->\n'+fields.en+'\n<!-- /lang:en -->\n';
}