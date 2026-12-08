// Public statistics: no credentials, external scripts or tracking.
const root=document.getElementById('statistics');
const period=root.querySelector('[name=period]');
const language=root.querySelector('[name=language]');
const status=root.querySelector('[role=status]');
const output=root.querySelector('.stats-charts');
const paths=['gcdailypageviews','gctotalpageviews','dailywordcounter_kr','dailywordcounter_en'];
let data;
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const svgEl=(tag,attrs)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);return e};
const fmt=n=>n===undefined?'—':n.toLocaleString();
function chart(title,source,total,log){
 const entries=Object.entries(source).sort(([a],[b])=>a.localeCompare(b));
 const shown=entries.slice(-Number(period.value));
 const values=shown.map(([,v])=>v);
 const card=el('div',undefined,'stats-card');card.append(el('h3',title));
 const metrics=el('div',undefined,'stats-metrics');
 const today=new Date().toISOString().slice(0,10);
 const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
 for(const [label,value] of [['TODAY',source[today]],['YESTERDAY',source[yesterday]],['TOTAL',total]]){const m=el('div');m.append(el('small',label),el('strong',fmt(value)));metrics.append(m)}card.append(metrics);
 if(!shown.length){card.append(el('p','No data'));return card}
 const w=640,h=180,left=55,right=625,top=10,bottom=150;
 const peak=Math.max(0,...values),max=log?10**Math.ceil(Math.log10(Math.max(10,peak))):Math.max(4,Math.ceil(peak/4)*4);
 const transform=log?Math.log1p:x=>x;
 const y=v=>bottom-(bottom-top)*transform(v)/transform(max);
 const x=i=>left+(right-left)*i/Math.max(1,shown.length-1);
 const svg=svgEl('svg',{viewBox:'0 0 '+w+' '+h,role:'img','aria-label':title+' daily chart'});
 const ticks=log?[0,...Array.from({length:Math.round(Math.log10(max))},(_,i)=>10**(i+1))]:Array.from({length:5},(_,i)=>max*i/4);
 for(const v of ticks){svg.append(svgEl('line',{x1:left,x2:right,y1:y(v),y2:y(v),stroke:'#e0e5eb'}));const t=svgEl('text',{x:left-7,y:y(v)+4,'text-anchor':'end',fill:'#526174','font-size':11});t.textContent=v>=1000?v/1000+'k':v;svg.append(t)}
 const points=values.map((v,i)=>[x(i),y(v)]);
 // Monotone cubic interpolation, with horizontal tangents at local extrema.
 const slopes=points.slice(1).map((p,i)=>(p[1]-points[i][1])/(p[0]-points[i][0]));
 const tangents=points.map((p,i)=>i===0?(slopes[0]||0):i===points.length-1?slopes[i-1]:slopes[i-1]*slopes[i]<=0?0:2/(1/slopes[i-1]+1/slopes[i]));
 let line='M'+points[0].join(',');
 for(let i=1;i<points.length;i++){const [a,b]=points[i-1],[c,d]=points[i],dx=(c-a)/3;line+=' C'+[a+dx,b+dx*tangents[i-1],c-dx,d-dx*tangents[i],c,d].join(',')}
 svg.append(svgEl('path',{d:line+' L'+x(points.length-1)+','+bottom+' L'+left+','+bottom+' Z',fill:'#42adff','fill-opacity':'.25'}),svgEl('path',{d:line,fill:'none',stroke:'#42adff','stroke-width':2}));
 const step=Math.max(1,Math.ceil((shown.length-1)/4));
 shown.forEach(([date,v],i)=>{if(i%step===0||i===shown.length-1&&i%step>step/2){const t=svgEl('text',{x:x(i),y:169,'text-anchor':'middle',fill:'#526174','font-size':11});t.textContent=date.slice(5);svg.append(t)}const p=svgEl('circle',{cx:x(i),cy:y(v),r:shown.length>90?2:4,fill:'#42adff','fill-opacity':'.7'});const tip=svgEl('title',{});tip.textContent=date+': '+fmt(v);p.append(tip);svg.append(p)});
 card.append(svg);return card;
}
function render(){if(!data)return;output.replaceChildren(chart('👀 PAGEVIEWS',data[0],data[1].TOTAL,false));for(const [i,label] of [[2,'KR'],[3,'EN']])if(language.value==='both'||language.value===label)output.append(chart('✏️ WORDCOUNT GROWTH — '+label,data[i],Object.values(data[i]).reduce((a,b)=>a+b,0),true))}
async function load(){status.textContent='Loading statistics…';try{data=await Promise.all(paths.map(async name=>{const r=await fetch('/assets/json/'+name+'.json',{cache:'no-cache',credentials:'omit'});if(!r.ok)throw Error(name+' unavailable');return r.json()}));render();status.textContent='Loaded '+new Date().toISOString().slice(11,16)+' UTC (snapshot retrieval time)'}catch(e){status.textContent='Statistics unavailable: '+e.message}}
period.addEventListener('change',render);language.addEventListener('change',render);root.querySelector('[data-refresh]').addEventListener('click',load);
load();
