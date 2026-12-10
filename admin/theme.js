// Only a visual preference is persisted; no credentials or drafts.
(function(){
 const key='admin-color-theme-v1',root=document.documentElement;
 let mode='light';
 try{if(localStorage.getItem(key)==='dark')mode='dark'}catch{}
 function apply(){root.dataset.theme=mode;const b=document.getElementById('themeToggle');if(b){b.textContent=mode==='dark'?'☀ Light mode':'☾ Dark mode';b.setAttribute('aria-pressed',String(mode==='dark'))}}
 apply();
 document.addEventListener('DOMContentLoaded',()=>{apply();const b=document.getElementById('themeToggle');b.addEventListener('click',()=>{mode=mode==='dark'?'light':'dark';apply();try{localStorage.setItem(key,mode)}catch{}document.dispatchEvent(new Event('admin-theme-change'))})});
 window.addEventListener('storage',e=>{if(e.key===key){mode=e.newValue==='dark'?'dark':'light';apply();document.dispatchEvent(new Event('admin-theme-change'))}});
})();
