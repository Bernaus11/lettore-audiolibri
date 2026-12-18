{
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const DBG=[];function dbg(k,v){try{DBG.push(new Date().toTimeString().slice(0,8)+' '+k+' '+JSON.stringify(v??''));if(DBG.length>200)DBG.shift()}catch(e){}}
const SS=window.speechSynthesis||null;
const PDFJS='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFW='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const JSZIP='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
const EMO={neutro:{r:1,p:1},felice:{r:1.04,p:1.08},triste:{r:.9,p:.93},arrabbiato:{r:1.07,p:1.03},sussurro:{r:.9,p:.96,v:.65},paura:{r:1.08,p:1.1},sorpreso:{r:1.03,p:1.12},ironico:{r:.97,p:1.03},grido:{r:1.1,p:1.12},dolce:{r:.93,p:1.02},serio:{r:.95,p:.95}};
const AGE={bambino:{r:1.05,p:1.18},giovane:{r:1.02,p:1.05},adulto:{r:1,p:1},anziano:{r:.93,p:.94}};
const NAR='Narratore', DLG='Dialoghi';
const UA=navigator.userAgent,IOS=/iPhone|iPad|iPod/.test(UA)||(/Macintosh/.test(UA)&&navigator.maxTouchPoints>1),AND=/Android/.test(UA);

// ---------- built-in voices (Piper), per book language
const PV={
  it:[{id:'it_IT-paola-medium',name:'Paola',g:'f',mb:63},{id:'it_IT-riccardo-x_low',name:'Riccardo',g:'m',mb:28}],
  en:[{id:'en_US-hfc_female-medium',name:'Female',g:'f',mb:63},{id:'en_US-hfc_male-medium',name:'Male',g:'m',mb:63}],
  fr:[{id:'fr_FR-siwis-medium',name:'Siwis',g:'f',mb:63},{id:'fr_FR-tom-medium',name:'Tom',g:'m',mb:63}],
  es:[{id:'es_ES-davefx-medium',name:'Davefx',g:'m',mb:63}],
  de:[{id:'de_DE-kerstin-low',name:'Kerstin',g:'f',mb:63},{id:'de_DE-thorsten-medium',name:'Thorsten',g:'m',mb:63}],
  pt:[{id:'pt_BR-faber-medium',name:'Faber',g:'m',mb:63}]
};
const pvOK=typeof WebAssembly==='object'&&!!window.Worker&&'caches' in window&&window.isSecureContext;
const pvList=()=>PV[S.lang]||[];
const pvById=id=>Object.values(PV).flat().find(v=>v.id===id);

// ---------- storage
const LS={get(k,d){try{const v=localStorage.getItem('alb:'+k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem('alb:'+k,JSON.stringify(v))}catch(e){}}};
let idb=null;const mem=new Map();
function idbOpen(){return new Promise(r=>{try{const q=indexedDB.open('audiolibri',1);q.onupgradeneeded=()=>q.result.createObjectStore('books',{keyPath:'id'});q.onsuccess=()=>{idb=q.result;r()};q.onerror=()=>r()}catch(e){r()}})}
function tx(mode,fn){return new Promise(res=>{try{const t=idb.transaction('books',mode),q=fn(t.objectStore('books'));t.oncomplete=()=>res(q.result);t.onerror=()=>res(null)}catch(e){res(null)}})}
const store={
  put:b=>{const o={...b};delete o._cum;mem.set(b.id,o);return idb?tx('readwrite',s=>s.put(o)):Promise.resolve()},
  get:async id=>(idb&&await tx('readonly',s=>s.get(id)))||mem.get(id)||null,
  all:async()=>{const a=idb?await tx('readonly',s=>s.getAll()):null;return a||[...mem.values()]},
  del:id=>{mem.delete(id);return idb?tx('readwrite',s=>s.delete(id)):Promise.resolve()}
};
const S=Object.assign({engine:pvOK?'piper':'device',lang:'it',rate:1,multi:true,gap:450,follow:true},LS.get('settings',{}));
const saveS=()=>LS.set('settings',S);

// ---------- state
let book=null,pos={c:0,p:0},playing=false,gen=0,renderedC=-1,sleepAt=0,lastScroll=0,dvoices=[];
let saveT=0,lastPut=0;
function saveBook(){clearTimeout(saveT);saveT=setTimeout(()=>{if(book)store.put(book)},1500)}
function savePos(force){
  if(!book)return;book.pos={c:pos.c,p:pos.p};book.pt=Date.now();LS.set('pos:'+book.id,{...book.pos,t:book.pt});
  if(force||Date.now()-lastPut>15000){lastPut=Date.now();clearTimeout(saveT);store.put(book)}
}
function bestPos(b){
  const c=[LS.get('pos:'+b.id,null),b.pos&&{...b.pos,t:b.pt||0}].filter(x=>x&&typeof x.c==='number');
  c.sort((a,z)=>(z.t||0)-(a.t||0));return c[0]||{c:0,p:0};
}
const fpId=(f,b)=>{let h=2166136261;const s=f.name+'|'+f.size+'|'+b.chapters.length+'|'+b.chapters.reduce((a,c)=>a+c.paras.length,0);for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return 'f'+(h>>>0).toString(36)};

// ---------- text segmentation: narration vs dialogue
function seg(t){
  const out=[];
  const push=(x,d)=>{x=x.trim();if(!x)return;if(!/[\p{L}\p{N}]/u.test(x)){if(out.length)out[out.length-1].t+=' '+x;return}out.push({t:x,d})};
  const m=/(^|[.:!?…»”]\s+)[—–―]\s*/.exec(t);
  if(m){
    const at=m.index+m[1].length;
    push(t.slice(0,at),false);
    t.slice(at).replace(/^[—–―]\s*/,'').split(/\s*[—–―]\s*/).forEach((b,i)=>push(b,i%2===0));
    return out;
  }
  if(/^-\s/.test(t)){t.slice(2).split(/\s+-\s+/).forEach((b,i)=>push(b,i%2===0));return out}
  const re=/«[^»]+»|“[^”]+”|"[^"]+"|„[^“”]+[“”]/g;let last=0,q;
  while(q=re.exec(t)){push(t.slice(last,q.index),false);push(q[0],true);last=re.lastIndex}
  push(t.slice(last),false);
  return out;
}
function split(t,max){
  const s=t.match(/[^.!?…]+(?:[.!?…]+[»"”’)\]]*|$)\s*/g)||[t];const out=[];let cur='';
  for(let x of s){
    while(x.length>max){const i=Math.max(x.lastIndexOf(', ',max),x.lastIndexOf('; ',max),x.lastIndexOf(' ',max));const k=i>max/3?i+1:max;if(cur){out.push(cur);cur=''}out.push(x.slice(0,k));x=x.slice(k)}
    if((cur+x).length>max&&cur){out.push(cur);cur=''}
    cur+=x;
  }
  if(cur.trim())out.push(cur);
  return out.map(x=>x.trim()).filter(Boolean);
}

// ---------- device voices
const FEM=/elsa|isabella|alice|federica|paola|carla|bianca|giorgia|elisa|fiamma|irma|imelda|isotta|palmira|pierina|fabiola|francesca|lucia|silvia|chiara|google italiano|female|zira|aria|jenny|hazel|susan|katja|hedda|denise|julie|helena|sabina|laura|amelie|seraphina|vivienne|natasha|clara|emma|ava|sonia|libby|michelle|monica|paulina|anna|samantha|karen|moira|tessa|amelia|joana|luciana|marie|elvira|ximena/i;
const MAL=/cosimo|diego|giuseppe|benigno|calimero|gianni|lisandro|rinaldo|luca|roberto|paolo|giorgio|marco|male|david|mark|guy|george|stefan|paul|pablo|raul|alvaro|henri|andrew|brian|christopher|eric|roger|ryan|thomas|conrad|killian|florian|remy|jorge|antonio|daniel|alex|fred|oliver|arthur|jacques|duarte|tiago/i;
const vg=v=>FEM.test(v.name)?'f':MAL.test(v.name)?'m':'n';
const vrank=v=>/natural|neural|online/i.test(v.name)?0:/google/i.test(v.name)?1:/premium|enhanced|siri/i.test(v.name)?1:2;
const isML=v=>/multilingual|multilingue/i.test(v.name);
const good=v=>vrank(v)===0||/premium|enhanced|siri/i.test(v.name);
function langVoices(){
  const l=S.lang.toLowerCase(),own=dvoices.filter(x=>x.lang.toLowerCase().replace('_','-').startsWith(l));
  const ml=dvoices.filter(x=>isML(x)&&!own.includes(x));
  return (own.length?[...own,...ml]:dvoices).slice().sort((a,b)=>vrank(a)-vrank(b)||isML(a)-isML(b));
}
function vlabel(v){
  const b=v.name.replace(/^Microsoft\s+/,'').replace(/\s+-\s+.*$/,'').replace(/\s*Online\s*/i,' ').replace(/\s*\((Natural|Neural)\)/i,'').replace(/\s*Multilingual/i,'').replace(/\s+/g,' ').trim();
  const t=[/natural|neural/i.test(v.name)?'naturale':'',isML(v)?'multilingue':'',{f:'donna',m:'uomo'}[vg(v)]||''].filter(Boolean);
  return b+(t.length?' · '+t.join(', '):'');
}
const dvById=id=>dvoices.find(v=>v.voiceURI===id);
function loadVoices(){
  if(!SS)return;dvoices=SS.getVoices()||[];
  if(book){
    const vs=langVoices(),nat=vs.some(v=>vrank(v)===0);
    Object.values(book.cast).forEach(e=>{const v=e.dv&&dvById(e.dv);if(e.dv&&(!v||(nat&&!e.manual&&vrank(v)>0)))e.dv=null});
    Object.keys(book.cast).forEach(assign);renderCast();
  }
  updQual();
}

// ---------- cast: who reads what
const OFF={f:[0,.12,-.08,.2,-.15,.26],m:[0,-.1,.1,-.18,.18,-.25]};
function pickDV(g,used){const vs=langVoices();if(!vs.length)return null;const pool=vs.filter(v=>g==='n'||vg(v)===g||vg(v)==='n');const P=pool.length?pool:vs;return (P.find(v=>!used.includes(v.voiceURI))||P[used.length%P.length]).voiceURI}
function pickPV(n,g,others){
  const L=pvList();if(!L.length)return null;
  if(n===NAR)return (L.find(v=>v.g==='f')||L[0]).id;
  const nar=book.cast[NAR]?.pv;
  if(n===DLG)return (L.find(v=>v.id!==nar)||L[0]).id;
  const pool=L.filter(v=>g==='n'||v.g===g);const P=pool.length?pool:L;
  const used=others.map(o=>o.pv);return (P.find(v=>!used.includes(v.id))||P[0]).id;
}
function assign(n){
  const C=book.cast,e=C[n],others=Object.values(C).filter(o=>o!==e);
  if(!e.dv&&dvoices.length){
    e.dv=pickDV(e.g,others.map(o=>o.dv).filter(Boolean));
    const same=others.filter(o=>o.dv===e.dv).length,v=dvById(e.dv);
    let p=1+(e.g==='f'?OFF.f:OFF.m)[same%6];
    if(v){const g=vg(v);if(e.g==='m'&&g==='f')p-=.15;if(e.g==='f'&&g==='m')p+=.15}
    e.pitch=+clamp(p,.5,1.6).toFixed(2);
  }
  if(!e.pv||!pvList().some(v=>v.id===e.pv)){
    e.pv=pickPV(n,e.g,others);
    // Characters sharing one built-in voice get a slightly different tone.
    const same=others.filter(o=>o.pv===e.pv).length,v=pvById(e.pv);
    let p=1+(e.g==='f'?OFF.f:OFF.m)[same%6]*.6;
    if(v){if(e.g==='m'&&v.g==='f')p-=.12;if(e.g==='f'&&v.g==='m')p+=.12}
    e.pp=+clamp(p,.8,1.25).toFixed(2);
  }
}
function ensureCast(n,g='n',a){const C=book.cast;if(C[n]){if(g!=='n'&&C[n].g==='n')C[n].g=g;if(a&&AGE[a]&&!C[n].a)C[n].a=a;return C[n]}C[n]={g,a:AGE[a]?a:undefined,dv:null,pv:null,pitch:1,pp:1,x:Object.keys(C).length,n:0};assign(n);return C[n]}
function reassign(){if(!book)return;Object.values(book.cast).forEach(e=>{e.dv=null;e.pv=null;e.manual=false});Object.keys(book.cast).forEach(assign);saveBook()}
function who(c,p,k,part){
  if(!part.d||!S.multi)return{n:NAR};
  const a=book.ana?.[c]?.l?.[p+'.'+k];
  if(a&&a.s){if(a.s===NAR)return{n:NAR,e:a.e};if(book.cast[a.s])return{n:a.s,e:a.e}}
  return{n:DLG,e:a?.e};
}
function chunksOf(c,p,max){
  const ch=book.chapters[c],out=[];if(!ch)return out;
  if(p===0&&ch.title)out.push({k:-1,t:ch.title,w:{n:NAR},pause:900});
  seg(ch.paras[p]||'').forEach((part,k)=>{const w=who(c,p,k,part);split(part.t,max).forEach(t=>out.push({k,t,w}))});
  return out;
}
const nextPos=(c,p)=>p+1<book.chapters[c].paras.length?[c,p+1]:c+1<book.chapters.length?[c+1,0]:null;

// q = which piece of the current paragraph is being read, so a restart picks up from the same sentence.
let cks=null,q=0,mute=0;

// ---------- engine: device voices
function utter(ck){
  const u=new SpeechSynthesisUtterance(ck.t),c=ensureCast(ck.w.n),v=dvById(c.dv),e=EMO[ck.w.e]||EMO.neutro;
  if(v){u.voice=v;u.lang=isML(v)?S.lang:v.lang}else u.lang=S.lang;
  const a=AGE[c.a]||AGE.adulto;
  u.rate=clamp(S.rate*e.r*a.r,.5,2.5);u.pitch=clamp((c.pitch||1)*e.p*a.p,0,2);u.volume=e.v??1;return u;
}
// Phones only allow speech that starts inside the tap itself, so speak at once when nothing needs cancelling.
function devPlay(){const g=++gen;if(SS.speaking||SS.pending){SS.cancel();setTimeout(()=>devNext(g),80)}else{if(SS.paused)SS.resume();devNext(g)}}
const muteMsg=()=>IOS?'Non sento partire la voce. Su iPhone controlla che non sia in modalità silenziosa e che il volume sia alto, poi premi di nuovo ▶.'
  :AND?'Non sento partire la voce. Alza il volume dei contenuti multimediali e premi di nuovo ▶.'
  :'Il browser non sta riproducendo la voce. Premi di nuovo ▶.';
function devNext(g){
  if(g!==gen||!playing)return;
  if(!cks){cks=chunksOf(pos.c,pos.p,220);q=Math.min(q,cks.length)}
  if(q>=cks.length){
    const n=nextPos(pos.c,pos.p);if(!n)return ended();
    const chap=n[0]!==pos.c;cks=null;q=0;setPos(n[0],n[1],true);
    if(!playing)return;
    setTimeout(()=>devNext(g),chap?1600:S.gap);return;
  }
  const ck=cks[q];mark(ck.k,ck.w);
  const u=utter(ck);let done=false,t0=Date.now(),idle=0,began=false;
  const fin=wdog=>{if(done)return;done=true;clearInterval(wd);if(g!==gen)return;
    if(!began&&(wdog===true||Date.now()-t0<200)){if(++mute>2){mute=0;playing=false;setPlayUI();savePos(true);toast(muteMsg());return}setTimeout(()=>devNext(g),150);return}mute=0;
    q++;setTimeout(()=>devNext(g),ck.pause||0)};
  u.onstart=()=>began=true;
  u.onend=()=>fin();
  u.onerror=()=>{if(g!==gen){done=true;clearInterval(wd);return}fin()};
  const wd=setInterval(()=>{if(g!==gen){clearInterval(wd);return}if(Date.now()-t0>900&&!SS.speaking&&!SS.pending){if(++idle>1)fin(true)}else idle=0},500);
  if(SS.paused)SS.resume();
  SS.speak(u);
}

// ---------- engine: built-in voices (runs in piper-worker.js)
let W=null,wid=0,pvHave=new Set(),pvProg={};const wcb={};
function worker(){
  if(W)return W;
  W=new Worker('piper-worker.js',{type:'module'});
  W.onmessage=e=>{const m=e.data;
    if(m.type==='progress'){pvProg[m.voice]=m;showDl(m);if(m.ready){pvHave.add(m.voice);delete pvProg[m.voice];renderPV()}return}
    const c=wcb[m.id];if(!c)return;delete wcb[m.id];m.type==='error'?c.rej(new Error(m.message)):c.res(m)};
  W.onerror=e=>{dbg('worker',e.message||'error');Object.values(wcb).forEach(c=>c.rej(new Error('Le voci integrate non partono in questo browser.')));for(const k in wcb)delete wcb[k];W=null};
  return W;
}
function wcall(msg){return new Promise((res,rej)=>{const id=++wid;wcb[id]={res,rej};try{worker().postMessage({...msg,id})}catch(e){delete wcb[id];rej(e)}})}
function pvRefresh(){if(!pvOK)return;wcall({type:'list'}).then(r=>{pvHave=new Set(r.voices);renderPV();updQual()}).catch(e=>dbg('list',String(e)))}
function showDl(m){
  const el=$('#dl');if(!el)return;
  if(m.ready||!playing&&$('#player').hidden){el.hidden=true;return}
  const v=pvById(m.voice),mb=x=>Math.round(x/1048576);
  el.hidden=false;$('#dlT').textContent=`Scarico la voce ${v?v.name:''} (solo la prima volta): ${mb(m.loaded)}${m.total?' di '+mb(m.total):''} MB…`;
  $('#dlB').style.width=(m.total?Math.round(m.loaded/m.total*100):5)+'%';
  const row=$(`.pv[data-v="${m.voice}"] .bar i`);if(row)row.style.width=(m.total?Math.round(m.loaded/m.total*100):5)+'%';
}
const au=new Audio();au.preload='auto';
const PP='preservesPitch' in au?'preservesPitch':'webkitPreservesPitch' in au?'webkitPreservesPitch':'mozPreservesPitch' in au?'mozPreservesPitch':null;
function wavOf(n,rate){const v=new DataView(new ArrayBuffer(44+n*2));const s=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i))};s(0,'RIFF');v.setUint32(4,36+n*2,true);s(8,'WAVE');s(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,n*2,true);return v.buffer}
const SIL=URL.createObjectURL(new Blob([wavOf(1600,16000)],{type:'audio/wav'}));
// Pitch: synthesise slower and play faster (without keeping the pitch), so the length stays right and the voice sounds higher.
function pvParams(ck){
  const e=ensureCast(ck.w.n),em=EMO[ck.w.e]||EMO.neutro,a=AGE[e.a]||AGE.adulto;
  const f=PP?clamp((e.pp||1)*em.p*a.p,.75,1.35):1,r=clamp(S.rate*em.r*a.r,.5,2.5);
  return{voice:e.pv,f,len:f/r,vol:em.v??1};
}
function* items(c,p,q0){
  let first=true;
  for(;;){
    const L=chunksOf(c,p,280);
    for(let i=first?Math.min(q0,Math.max(0,L.length-1)):0;i<L.length;i++)yield{c,p,i,ck:L[i]};
    first=false;const n=nextPos(c,p);if(!n)return;[c,p]=n;
  }
}
function pvPlay(){
  const g=++gen;
  // Unlock audio inside the tap (iPhone), then keep using the same element.
  try{au.src=SIL;au.play().catch(()=>{})}catch(e){}
  pvRun(g);
}
function playUrl(url,P,g){
  return new Promise(res=>{
    au.onended=()=>res(true);au.onerror=()=>res(false);
    au.defaultPlaybackRate=P.f;au.src=url;if(PP)au[PP]=P.f===1;au.playbackRate=P.f;au.volume=P.vol;
    au.play().catch(e=>{dbg('play',String(e));if(g===gen){playing=false;setPlayUI();savePos(true);toast(IOS?'Premi di nuovo ▶ per far partire l\'audio. Controlla anche che l\'iPhone non sia in silenzioso.':'Premi di nuovo ▶ per far partire l\'audio.')}res(false)});
  });
}
async function pvRun(g){
  const it=items(pos.c,pos.p,q),ahead=[];
  const fill=()=>{while(ahead.length<3){const n=it.next();if(n.done)break;const x=n.value;x.P=pvParams(x.ck);x.w=wcall({type:'synth',voice:x.P.voice,text:x.ck.t,len:x.P.len});x.w.catch(()=>{});ahead.push(x)}};
  fill();let prev=null;
  if(!pvHave.has(ahead[0]?.P.voice))setWait(true);
  while(ahead.length){
    const x=ahead[0];let r;
    try{r=await x.w}catch(e){
      if(g!==gen)return;dbg('synth',String(e));setWait(false);$('#dl').hidden=true;playing=false;setPlayUI();savePos(true);
      toast(/fetch|download|network|Failed/i.test(e.message)?'Non riesco a scaricare la voce: controlla la connessione e riprova.':'Le voci integrate non funzionano qui ('+e.message.slice(0,60)+'). Prova in Impostazioni › Voci del dispositivo.');return;
    }
    if(g!==gen)return;setWait(false);$('#dl').hidden=true;
    ahead.shift();fill();
    if(prev&&(prev.c!==x.c||prev.p!==x.p)){await wait(prev.c!==x.c?1600:S.gap);if(g!==gen)return}
    if(x.c!==pos.c||x.p!==pos.p){setPos(x.c,x.p,true);if(!playing||g!==gen)return}
    q=x.i;mark(x.ck.k,x.ck.w);
    const url=URL.createObjectURL(new Blob([r.wav],{type:'audio/wav'}));
    await playUrl(url,x.P,g);URL.revokeObjectURL(url);
    if(g!==gen)return;
    if(x.ck.pause)await wait(x.ck.pause);
    prev=x;
  }
  if(g===gen){q=0;ended()}
}
function setWait(on){$('#bPlay').classList.toggle('wait',on);if(on)$('#dWho').textContent='Preparo la voce…'}

// ---------- transport
function canPlay(){
  const pv=pvOK&&pvList().length;
  if(S.engine==='piper'&&pv)return 'piper';
  return SS?'device':pv?'piper':null;
}
function start(){
  if(!book)return;const eng=canPlay();
  if(!eng){toast('Questo browser non sa leggere ad alta voce. Prova con un browser aggiornato.');return}
  audioPlayback();playing=true;setPlayUI();mediaMeta();
  if(eng==='piper')pvPlay();else devPlay();
}
function stopEngine(){gen++;try{au.pause();au.onended=null}catch(e){}if(SS&&(SS.speaking||SS.pending||SS.paused))SS.cancel();setWait(false)}
// iPhone: let the reading play even with the silent switch on (Safari 17+).
function audioPlayback(){try{if(navigator.audioSession&&navigator.audioSession.type!=='playback')navigator.audioSession.type='playback'}catch(e){}}
function pause(){playing=false;stopEngine();setPlayUI();savePos(true)}
let wl=null;
async function wake(on){try{if(on&&!wl&&navigator.wakeLock&&document.visibilityState==='visible'){wl=await navigator.wakeLock.request('screen');wl.addEventListener('release',()=>{wl=null})}else if(!on&&wl){const w=wl;wl=null;await w.release()}}catch(e){wl=null}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&playing)wake(true)});
// Changing a voice keeps the bookmark and goes on from the same sentence with the new voice.
function restartIfPlaying(){dbg('restart',{c:pos.c,p:pos.p,q,playing});cks=null;savePos(true);if(playing){stopEngine();start()}}
function ended(){playing=false;setPlayUI();toast('Fine del libro.')}
function jump(c,p,play){
  dbg('jump',{c,p});const was=playing;stopEngine();cks=null;q=0;setPos(c,p);
  if(play??was){playing=true;start()}else{playing=false;setPlayUI()}
}
function setPos(c,p,auto){
  if(!book||!book.chapters[c]||!(p>=0)||p>=book.chapters[c].paras.length){dbg('badpos',{c,p});return}
  const chap=c!==pos.c;pos={c,p};
  if(c!==renderedC)renderChapter();
  highlight();savePos();progress();
  if(auto&&chap&&sleepAt==='ch'){sleepAt=0;$('#dSleep').value='0';pause();toast('Timer: fine del capitolo.')}
}
setInterval(()=>{if(playing&&typeof sleepAt==='number'&&sleepAt&&Date.now()>sleepAt){sleepAt=0;$('#dSleep').value='0';pause();toast('Timer scaduto: buonanotte.')}},1000);
function setPlayUI(){
  wake(playing);$('#icPlay').toggleAttribute('hidden',playing);$('#icPause').toggleAttribute('hidden',!playing);$('#bPlay').setAttribute('aria-label',playing?'Pausa':'Ascolta');
  if('mediaSession' in navigator)try{navigator.mediaSession.playbackState=playing?'playing':'paused'}catch(e){}
}
// Lock screen and headphone controls.
function mediaMeta(){
  if(!('mediaSession' in navigator)||!book||!window.MediaMetadata)return;
  try{navigator.mediaSession.metadata=new MediaMetadata({title:book.chapters[pos.c]?.title||book.title,artist:book.author||'',album:book.title,artwork:[{src:'icon-512.png',sizes:'512x512',type:'image/png'}]})}catch(e){}
}
if('mediaSession' in navigator){
  const h={play:()=>{if(!playing)start()},pause:()=>{if(playing)pause()},nexttrack:()=>$('#bFwd').click(),previoustrack:()=>$('#bBack').click()};
  for(const[k,f]of Object.entries(h))try{navigator.mediaSession.setActionHandler(k,f)}catch(e){}
}

// ---------- rendering the reader
function renderChapter(){
  const ch=book.chapters[pos.c];renderedC=pos.c;
  $('#text').innerHTML=`<h2>${esc(ch.title||'Capitolo '+(pos.c+1))}</h2>`+ch.paras.map((t,i)=>`<p data-p="${i}">${seg(t).map((s,k)=>`<span data-k="${k}"${s.d?' class="d"':''}>${esc(s.t)}</span>`).join(' ')}</p>`).join('');
  $('#pCh').textContent=ch.title||'Capitolo '+(pos.c+1);$('#dCh').textContent=ch.title||'Capitolo '+(pos.c+1);
  $$('#t-cap button').forEach(b=>b.classList.toggle('on',+b.dataset.c===pos.c));
  mediaMeta();
}
function highlight(){
  $$('#text p.on').forEach(e=>e.classList.remove('on'));$$('#text .now').forEach(e=>e.classList.remove('now'));
  const el=$(`#text p[data-p="${pos.p}"]`);if(!el)return;el.classList.add('on');
  if(S.follow&&Date.now()-lastScroll>5000){const r=el.getBoundingClientRect();if(r.top<80||r.bottom>innerHeight-150)el.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})}
}
function mark(k,w){
  $$('#text .now').forEach(e=>e.classList.remove('now'));
  const s=$(`#text p[data-p="${pos.p}"] span[data-k="${k}"]`);if(s)s.classList.add('now');
  if(w)$('#dWho').textContent=w.n===DLG?'Dialogo':w.n;
}
const fmtDur=ch=>{const m=Math.max(1,Math.round(ch/900));return m<60?m+' min':Math.floor(m/60)+' h '+(m%60?m%60+' min':'')};
function progress(){
  const cum=book._cum,tot=cum[cum.length-1]||1;let x=cum[pos.c];const P=book.chapters[pos.c].paras;for(let i=0;i<pos.p;i++)x+=P[i].length;
  const pct=Math.round(x/tot*100);$('#pBar').style.width=pct+'%';$('#pPct').textContent=pct+'% · restano circa '+fmtDur(tot-x);
}
function renderCaps(){
  $('#t-cap').innerHTML=book.chapters.map((ch,i)=>`<button data-c="${i}"${i===pos.c?' class="on"':''}><span>${esc(ch.title||'Capitolo '+(i+1))}</span><small>${fmtDur(book._cum[i+1]-book._cum[i])}</small></button>`).join('');
}
function renderCast(){
  if(!book)return;
  const C=book.cast,names=[NAR,DLG,...Object.keys(C).filter(n=>n!==NAR&&n!==DLG).sort((a,b)=>(C[b].n||0)-(C[a].n||0))];
  const pv=canPlay()==='piper',vs=langVoices(),G={m:'Uomo',f:'Donna',n:''};
  const head=pv?`<p class="note">Voci integrate: scegli una voce per ciascuno. Con il tono distingui i personaggi che hanno la stessa voce.</p>`
    :!SS?`<p class="note">Questo browser non ha voci di sintesi.</p>`:!vs.length?`<p class="note">Sto cercando le voci del dispositivo…</p>`
    :`<p class="note">${vs.length} voci disponibili per questa lingua. Il tono aiuta a distinguere i personaggi che condividono una voce.</p>`;
  $('#cast').innerHTML=head+names.map(n=>{const e=ensureCast(n);
    const opts=pv?pvList().map(v=>`<option value="${v.id}"${e.pv===v.id?' selected':''}>${esc(v.name)} · ${v.g==='f'?'donna':'uomo'}${pvHave.has(v.id)?'':' (da scaricare)'}</option>`).join('')
      :vs.map(v=>`<option value="${esc(v.voiceURI)}"${e.dv===v.voiceURI?' selected':''}>${esc(vlabel(v))}</option>`).join('');
    const label=n===NAR?'Narratore':n===DLG?'Altri dialoghi':n;
    const sub=n===NAR?'Legge il racconto':n===DLG?'Battute senza un personaggio riconosciuto':[G[e.g],e.a&&e.a!=='adulto'?(e.g==='f'?e.a.replace(/o$/,'a'):e.a):''].filter(Boolean).join(' · ');
    const tone=pv?(PP?`<label class="pt">Tono<input type="range" min="0.8" max="1.25" step="0.01" value="${e.pp||1}" data-pitch="${esc(n)}"></label>`:'')
      :`<label class="pt">Tono<input type="range" min="0.5" max="1.6" step="0.02" value="${e.pitch||1}" data-pitch="${esc(n)}"></label>`;
    return `<div class="cast"><div><b>${esc(label)}</b>${sub?`<small>${esc(sub)}</small>`:''}</div><button data-try="${esc(n)}">Prova</button><select data-n="${esc(n)}" aria-label="Voce di ${esc(label)}">${opts}</select>${tone}</div>`}).join('')
    +(pv||vs.length?`<p style="margin-top:14px"><button class="ghost" id="bRe">Ridistribuisci le voci</button></p><small>Dà a ogni personaggio una voce e un tono diversi.</small>`:'');
}
function renderPV(){
  const box=$('#pvBox');if(!box)return;
  if(!pvOK||!pvList().length){box.innerHTML=pvOK?'<p class="note">Per questa lingua non ci sono voci integrate: uso le voci del dispositivo.</p>':'<p class="note">Questo browser non può usare le voci integrate.</p>';return}
  box.innerHTML='<p style="margin:4px 0 0;font-weight:700">Voci integrate scaricate</p>'+pvList().map(v=>{const has=pvHave.has(v.id),dl=pvProg[v.id];
    return `<div class="pv" data-v="${v.id}"><div><b>${esc(v.name)}</b><small>${v.g==='f'?'Donna':'Uomo'} · circa ${v.mb} MB · ${has?'scaricata, funziona offline':dl?'sto scaricando…':'non ancora scaricata'}</small></div>${has?`<button class="ghost" data-pvdel="${v.id}">Elimina</button>`:dl?'':`<button data-pvget="${v.id}">Scarica</button>`}${dl?'<div class="bar"><i></i></div>':''}</div>`}).join('');
  if(book)renderCast();
}
function renderLib(list){
  const L=list.map(b=>{const P=bestPos(b),tot=b.chapters.length;return{id:b.id,title:b.title,author:b.author,tot,opened:b.opened||b.added||0,pct:Math.round((P.c+P.p/Math.max(1,b.chapters[P.c]?.paras.length||1))/Math.max(1,tot)*100)}}).sort((a,b)=>b.opened-a.opened);
  const col=['#2b0f17','#1f4e5f','#6b2d5c','#3d3a8c','#7a3b12','#145a4a'];
  $('#lib').innerHTML=L.length?L.map(b=>{const h=[...b.id].reduce((a,c)=>a+c.charCodeAt(0),0);
    return `<div class="bk"><button class="cov" data-open="${esc(b.id)}" style="background:${col[h%col.length]}"><b>${esc(b.title)}</b><span>${esc(b.author||'')}</span></button><div class="bar"><i style="width:${b.pct}%"></i></div><small>${b.pct}% · ${b.tot} capitoli</small><div class="acts"><button data-open="${esc(b.id)}">Continua</button><button class="ghost" data-del="${esc(b.id)}">Elimina</button></div></div>`}).join('')
    :`<p class="empty">Nessun libro ancora. Apri un PDF o un EPUB, oppure ascolta il racconto di prova.</p>`;
}
async function showHome(){if(playing)pause();book=null;$('#player').hidden=true;$('#home').hidden=false;renderLib(await store.all())}
async function openBook(b){
  if(typeof b==='string'){b=await store.get(b);if(!b){showHome();return}}
  stopEngine();playing=false;book=b;book.cast=b.cast||{};book.ana=b.ana||{};book.opened=Date.now();
  book._cum=[0];b.chapters.forEach(ch=>book._cum.push(book._cum[book._cum.length-1]+ch.paras.reduce((a,t)=>a+t.length,0)));
  const P=bestPos(b);pos={c:clamp(P.c|0,0,b.chapters.length-1),p:0};pos.p=clamp(P.p|0,0,Math.max(0,b.chapters[pos.c].paras.length-1));q=0;
  dbg('open',{id:b.id,pos});
  [NAR,DLG].forEach(n=>ensureCast(n));Object.keys(book.cast).forEach(assign);loadVoices();
  $('#home').hidden=true;$('#player').hidden=false;$('#dl').hidden=true;
  $('#pTi').textContent=b.title;$('#pAu').textContent=b.author||'';
  renderedC=-1;cks=null;renderCaps();renderChapter();highlight();progress();renderCast();updQual();setPlayUI();
  store.put(book);
  if(pos.c||pos.p){lastScroll=0;const el=$(`#text p[data-p="${pos.p}"]`);setTimeout(()=>el&&el.scrollIntoView({block:'center'}),60);toast('Riprendo da dove ti eri fermato: '+(book.chapters[pos.c].title||'capitolo '+(pos.c+1))+'.')}
  else scrollTo(0,0);
}
let toastT=0;function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,5000)}

// ---------- importing books
const libs={};
function lib(u){return libs[u]??=new Promise((r,j)=>{const s=document.createElement('script');s.src=u;s.onload=r;s.onerror=()=>{delete libs[u];j(new Error('Non riesco a scaricare il lettore del formato. Controlla la connessione.'))};document.head.appendChild(s)})}
function loading(t,f){const L=$('#load');L.hidden=!t;if(t){$('#loadT').textContent=t;$('#loadB').style.width=Math.round((f||0)*100)+'%'}}
const HEAD=/^(capitolo|chapter|parte|part|libro|prologo|prologue|epilogo|epilogue|prefazione|introduzione|premessa|postfazione|appendice|atto|cap\.)\b/i;
const joinL=(a,b)=>/[a-zà-ÿ]-$/i.test(a)&&/^[a-zà-ÿ]/.test(b)?a.slice(0,-1)+b:a+' '+b;
function finish(title,author,chapters){
  chapters=chapters.map(c=>({title:(c.title||'').replace(/\s+/g,' ').trim().slice(0,140),paras:c.paras.map(t=>t.replace(/\[\d{1,3}\]|\(\d{1,3}\)(?=[\s.,;:!?»”]|$)/g,'').replace(/\s+([.,;:!?])/g,'$1').replace(/\s+/g,' ').trim()).filter(t=>t&&/[\p{L}\p{N}]/u.test(t))})).filter(c=>c.paras.length);
  if(!chapters.length)throw new Error('Non ho trovato testo da leggere in questo file.');
  return{id:'b'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),title:(title||'Senza titolo').trim().slice(0,160),author:(author||'').trim().slice(0,120),chapters,pos:{c:0,p:0},cast:{},ana:{},added:Date.now()};
}
function byHeadings(paras,isHead){
  const out=[];let cur={title:'',paras:[]},lastHead=false;
  for(const x of paras){
    if(isHead(x)){if(lastHead){cur.title+=' — '+x.t;continue}if(cur.paras.length||cur.title)out.push(cur);cur={title:x.t,paras:[]};lastHead=true}
    else{cur.paras.push(x.t);lastHead=false}
  }
  out.push(cur);return out.filter(c=>c.paras.length);
}
async function parsePDF(f){
  loading('Carico il lettore PDF…',0);await lib(PDFJS);
  const L=window.pdfjsLib;L.GlobalWorkerOptions.workerSrc=PDFW;
  const doc=await L.getDocument({data:new Uint8Array(await f.arrayBuffer()),isEvalSupported:false}).promise;
  const meta=await doc.getMetadata().catch(()=>null);
  const pages=[];
  for(let i=1;i<=doc.numPages;i++){
    loading(`Leggo la pagina ${i} di ${doc.numPages}…`,i/doc.numPages);
    const pg=await doc.getPage(i),tc=await pg.getTextContent();const lines=[];let cur=null;
    for(const it of tc.items){
      if(!('str' in it)||!it.str)continue;const x=it.transform[4],y=it.transform[5],h=Math.abs(it.transform[3])||it.height||10;
      if(cur&&Math.abs(y-cur.y)<Math.max(h,cur.h)*.5){const gap=x-cur.xe;cur.t+=(gap>h*.15&&!/\s$/.test(cur.t)&&!/^\s/.test(it.str)?' ':'')+it.str;cur.xe=x+(it.width||0);cur.h=Math.max(cur.h,h)}
      else{if(cur)lines.push(cur);cur={t:it.str,x,y,xe:x+(it.width||0),h}}
    }
    if(cur)lines.push(cur);
    pages.push(lines.map(l=>({...l,t:l.t.replace(/\s+/g,' ').trim(),pg:i})).filter(l=>l.t));
    pg.cleanup();
  }
  const total=pages.reduce((a,p)=>a+p.length,0);
  if(total<doc.numPages*2)throw new Error('Questo PDF sembra fatto di immagini (una scansione): non contiene testo da leggere.');
  // remove running headers/footers and page numbers
  const key=t=>t.toLowerCase().replace(/\d+/g,'#');const cnt={};
  pages.forEach(P=>[...new Set([...P.slice(0,2),...P.slice(-2)].map(l=>key(l.t)))].forEach(k=>cnt[k]=(cnt[k]||0)+1));
  const lim=Math.max(3,pages.length*.3);
  pages.forEach((P,i)=>{pages[i]=P.filter((l,j)=>!((j<2||j>=P.length-2)&&(cnt[key(l.t)]>=lim||/^[-–—\s]*(pag(ina)?\.?\s*)?\d{1,4}[-–—\s]*$/i.test(l.t))))});
  const hs=pages.flat().map(l=>l.h).sort((a,b)=>a-b),mh=hs[hs.length>>1]||10;
  const paras=[];let cur=null;
  for(const P of pages){
    if(!P.length)continue;const minX=Math.min(...P.map(l=>l.x)),maxXe=Math.max(...P.map(l=>l.xe));
    const dys=[];for(let j=1;j<P.length;j++){const d=P[j-1].y-P[j].y;if(d>0)dys.push(d)}dys.sort((a,b)=>a-b);const md=dys[dys.length>>1]||mh*1.3;
    P.forEach((l,j)=>{
      const prev=j?P[j-1]:null,big=l.h>mh*1.3&&l.t.length<90;
      const endP=s=>/[.!?…»”":]$/.test(s);
      let brk=!cur||big||cur.big;
      if(!brk&&prev){brk=(prev.y-l.y)>md*1.45||(l.x>minX+mh*.8&&l.x<minX+mh*6&&endP(prev.t))||(endP(prev.t)&&prev.xe<maxXe-mh*3)||(/^[—–«“"]/.test(l.t)&&endP(prev.t))}
      if(!brk&&!prev)brk=endP(cur.t)&&(l.x>minX+mh*.8||/^[—–«“"]/.test(l.t));
      if(brk){if(cur)paras.push(cur);cur={t:l.t,big,pg:l.pg}}else cur.t=joinL(cur.t,l.t);
    });
  }
  if(cur)paras.push(cur);
  const isHead=x=>(x.big&&/\p{L}{2}/u.test(x.t))||(HEAD.test(x.t)&&x.t.length<70);
  let ch=byHeadings(paras,isHead);
  const nh=paras.filter(isHead).length;
  if(ch.length<2||nh>paras.length/3){
    ch=[];for(let s=1;s<=doc.numPages;s+=10){const e=Math.min(doc.numPages,s+9);const ps=paras.filter(x=>x.pg>=s&&x.pg<=e).map(x=>x.t);if(ps.length)ch.push({title:`Pagine ${s}–${e}`,paras:ps})}
  }
  const mt=(meta?.info?.Title||'').trim();
  return finish(mt&&!/\.\w{2,5}$|^untitled|^microsoft word/i.test(mt)?mt:f.name.replace(/\.pdf$/i,'').replace(/[_]+/g,' '),meta?.info?.Author,ch);
}
async function parseEPUB(f){
  loading('Carico il lettore EPUB…',0);await lib(JSZIP);
  const z=await window.JSZip.loadAsync(f);
  const enc=z.file('META-INF/encryption.xml')?await z.file('META-INF/encryption.xml').async('string'):'';
  if(/URI="[^"]*\.x?html?"/i.test(enc)||z.file('META-INF/rights.xml'))throw new Error('Questo EPUB è protetto (DRM) e non si può leggere. Funzionano gli EPUB senza protezione, per esempio quelli di Liber Liber o Project Gutenberg.');
  const rd=p=>{const e=z.file(p)||z.file(decodeURIComponent(p));return e?e.async('string'):Promise.resolve(null)};
  const xml=s=>new DOMParser().parseFromString(s||'','application/xml');
  const cont=xml(await rd('META-INF/container.xml'));const opfPath=cont.getElementsByTagNameNS('*','rootfile')[0]?.getAttribute('full-path');
  if(!opfPath)throw new Error('Questo EPUB non sembra valido.');
  const base=opfPath.includes('/')?opfPath.replace(/[^/]*$/,''):'';
  const res=(b,h)=>{const parts=(b+h.split('#')[0]).split('/'),o=[];for(const p of parts){if(p==='..')o.pop();else if(p&&p!=='.')o.push(p)}return o.join('/')};
  const opf=xml(await rd(opfPath));const T=n=>opf.getElementsByTagNameNS('*',n)[0]?.textContent||'';
  const man={};for(const it of opf.getElementsByTagNameNS('*','item'))man[it.getAttribute('id')]={href:it.getAttribute('href'),type:it.getAttribute('media-type')||'',props:it.getAttribute('properties')||''};
  const spineEl=opf.getElementsByTagNameNS('*','spine')[0];
  const spine=[...opf.getElementsByTagNameNS('*','itemref')].filter(r=>r.getAttribute('linear')!=='no').map(r=>man[r.getAttribute('idref')]).filter(x=>x&&/html/.test(x.type));
  const labels={};
  try{
    const nav=Object.values(man).find(m=>/\bnav\b/.test(m.props));
    if(nav){const nb=res(base,nav.href).replace(/[^/]*$/,'');const d=new DOMParser().parseFromString(await rd(res(base,nav.href))||'','text/html');d.querySelectorAll('nav a[href]').forEach(a=>{const k=res(nb,a.getAttribute('href'));labels[k]??=a.textContent.trim()})}
    const ncx=man[spineEl?.getAttribute('toc')];
    if(ncx){const nb=res(base,ncx.href).replace(/[^/]*$/,'');const d=xml(await rd(res(base,ncx.href)));for(const np of d.getElementsByTagNameNS('*','navPoint')){const src=np.getElementsByTagNameNS('*','content')[0]?.getAttribute('src'),lb=np.getElementsByTagNameNS('*','text')[0]?.textContent.trim();if(src&&lb)labels[res(nb,src)]??=lb}}
  }catch(e){}
  const BL=/^(p|h[1-6]|li|blockquote|pre|dd|dt|figcaption|td|th)$/;
  const chapters=[];
  for(let i=0;i<spine.length;i++){
    loading(`Leggo la sezione ${i+1} di ${spine.length}…`,(i+1)/spine.length);
    const path=res(base,spine[i].href),src=await rd(path);if(!src)continue;
    let d=new DOMParser().parseFromString(src,'application/xhtml+xml');if(d.getElementsByTagName('parsererror').length)d=new DOMParser().parseFromString(src,'text/html');
    const body=d.getElementsByTagName('body')[0]||d.documentElement;const blocks=[];
    const go=n=>{for(const e of n.children){const tag=(e.localName||'').toLowerCase();if(/^(script|style|svg|math|head|aside)$/.test(tag)||/noteref|footnote|endnote/.test(e.getAttribute('epub:type')||e.getAttribute('role')||'')||(tag==='sup'&&/^\W*\d{1,3}\W*$/.test(e.textContent)))continue;
      if(BL.test(tag)||(tag==='div'||tag==='section')&&!e.querySelector('p,div,section,h1,h2,h3,h4,h5,h6,li,blockquote,table')){const t=e.textContent.replace(/\s+/g,' ').trim();if(t)blocks.push({t,h:/^h[1-6]$/.test(tag)})}else go(e)}};
    [...body.getElementsByTagName('*')].forEach(e=>{const tag=(e.localName||'').toLowerCase();if((tag==='sup'&&/^\W*\d{1,3}\W*$/.test(e.textContent))||/noteref/.test(e.getAttribute('epub:type')||e.getAttribute('role')||''))e.remove()});
    go(body);
    const txt=blocks.reduce((a,b)=>a+b.t.length,0);if(txt<100&&!blocks.some(b=>b.h))continue;
    const parts=byHeadings(blocks,b=>b.h);
    if(!parts.length)continue;
    parts.forEach((c,j)=>{if(!c.title&&j===0)c.title=labels[path]||'';chapters.push(c)});
  }
  chapters.forEach((c,i)=>{if(!c.title)c.title='Capitolo '+(i+1)});
  return finish(T('title')||f.name.replace(/\.epub$/i,''),T('creator'),chapters);
}
function parseTXT(s,name){
  const paras=s.replace(/\r/g,'').split(/\n\s*\n/).map(b=>b.split('\n').map(x=>x.trim()).filter(Boolean).reduce((a,x)=>a?joinL(a,x):x,'')).filter(Boolean).map(t=>({t}));
  const isHead=x=>x.t.length<70&&(HEAD.test(x.t)||(/^[^a-zà-ÿ]*$/.test(x.t)&&/\p{Lu}{3}/u.test(x.t)));
  let ch=byHeadings(paras,isHead);
  if(ch.length<2){ch=[];for(let i=0;i<paras.length;i+=60)ch.push({title:'Parte '+(i/60+1),paras:paras.slice(i,i+60).map(x=>x.t)})}
  return finish(name.replace(/\.txt$/i,''),'',ch);
}
async function importFile(f){
  if(!f)return;const ext=(f.name.split('.').pop()||'').toLowerCase();
  if($('#home').hidden)await showHome();
  try{
    let b;
    const hd=String.fromCharCode(...new Uint8Array(await f.slice(0,80).arrayBuffer()));
    if(ext==='pdf'||f.type==='application/pdf'||hd.startsWith('%PDF'))b=await parsePDF(f);
    else if(ext==='epub'||f.type==='application/epub+zip'||hd.startsWith('PK'))b=await parseEPUB(f);
    else if(ext==='txt'||f.type.startsWith('text/'))b=parseTXT(await f.text(),f.name);
    else if(/^(mobi|azw3?|kfx)$/.test(ext))throw new Error('I file Kindle non si possono aprire direttamente: convertili in EPUB (per esempio con Calibre) e riprova.');
    else throw new Error('Formato non supportato. Usa PDF, EPUB o TXT.');
    b.id=fpId(f,b);loading('');
    const old=await store.get(b.id);
    if(old){openBook(old);return}
    await store.put(b);openBook(b);
  }catch(e){loading('');toast(e.message||'Non sono riuscito ad aprire il file.')}
}

// ---------- sample story (written for this app)
function demo(){
  const D=[
    {title:'Capitolo 1 — La tempesta',paras:[
      ['Quella sera il vento arrivò dal mare senza chiedere permesso. Sbatté le persiane della casa del faro, fece tremare i vetri e spense due volte la candela sul tavolo di cucina.'],
      ['Nina si strinse nella coperta e guardò il nonno, che stava già infilando gli stivali.'],
      ['«Dove vai con questo tempo?» chiese lei, con la voce piccola piccola.',[['Nina','paura']]],
      ['«A controllare la lanterna» rispose il vecchio Bruno, calmo come se fuori splendesse il sole. «Se si spegne stanotte, le barche non troveranno la strada di casa.»',[['Bruno','serio'],['Bruno','serio']]],
      ['— Vengo anch\'io, — disse Nina, alzandosi di scatto. — Non ho paura.',[['Nina','neutro'],['Nina','arrabbiato']]],
      ['Il nonno sorrise sotto i baffi bianchi. — Lo so che non hai paura. Ma prendi la sciarpa, che il coraggio non tiene caldo.',[['Bruno','dolce']]]]},
    {title:'Capitolo 2 — La scala a chiocciola',paras:[
      ['I gradini erano centoquattro. Nina li contava sottovoce, uno dopo l\'altro, mentre il faro intero sembrava respirare insieme alla tempesta.'],
      ['«Nonno» sussurrò a metà strada, «e se la lanterna è già spenta?»',[['Nina','sussurro'],['Nina','sussurro']]],
      ['«Allora la riaccendiamo noi due» disse Bruno. «È per questo che siamo qui.»',[['Bruno','dolce'],['Bruno','serio']]],
      ['In cima, la grande lente girava ancora, lenta e paziente. Lontano, tra le onde, una piccola luce rispose tre volte.'],
      ['— Ci hanno visti! — gridò Nina, saltando sul posto.',[['Nina','grido']]],
      ['— No, piccola, — disse il nonno, posandole una mano sulla spalla. — Ci hanno trovati. È diverso, ed è molto meglio.',[['Bruno','dolce'],['Bruno','dolce']]]]}
  ];
  const b=finish('La lanterna del faro','Racconto di prova',D.map(c=>({title:c.title,paras:c.paras.map(x=>x[0])})));
  b.id='demo-faro';book=b;
  ensureCast(NAR);ensureCast(DLG);ensureCast('Nina','f','bambino');ensureCast('Bruno','m','anziano');
  D.forEach((c,ci)=>{const A=b.ana[ci]={l:{},done:true};c.paras.forEach((x,p)=>{if(!x[1])return;let i=0;seg(x[0]).forEach((s,k)=>{if(s.d&&x[1][i]){A.l[p+'.'+k]={s:x[1][i][0],e:x[1][i][1]};i++}})})});
  b.cast.Nina.n=6;b.cast.Bruno.n=7;
  store.put(b);openBook(b);
}

// ---------- settings UI
function syncSet(){
  $('#ePv').checked=canPlay()==='piper';$('#eDev').checked=canPlay()!=='piper';$('#oPv').hidden=!pvOK;
  $('#sLang').value=S.lang;$('#sMulti').checked=S.multi;$('#sGap').value=S.gap;$('#sFollow').checked=S.follow;$('#dRate').value=String(S.rate);
}
syncSet();
$$('input[name=eng]').forEach(r=>r.onchange=()=>{S.engine=r.value;saveS();updQual();renderPV();if(book){renderCast();restartIfPlaying()}});
function updQual(){
  const el=$('#qual');if(!el)return;
  if(!book||canPlay()!=='device'||LS.get('qualOff',false)||(SS&&langVoices().some(good))){el.hidden=true;return}
  el.hidden=false;
  const how=pvOK&&pvList().length?'Le voci integrate sono più naturali e funzionano su ogni dispositivo.'
    :IOS?'Su iPhone: Impostazioni › Accessibilità › Contenuti letti › Voci, e scarica una voce «Premium». Poi ricarica la pagina.'
    :'Prova un browser aggiornato, per esempio Microsoft Edge, che ha voci naturali.';
  el.innerHTML=`<span><b>La voce ti sembra robotica?</b> ${how}</span>${pvOK&&pvList().length?'<button id="bUsePv">Usa le voci integrate</button>':''}<button class="ghost" id="bQualX">Ho capito</button>`;
}
$('#qual').onclick=e=>{
  if(e.target.closest('#bQualX')){LS.set('qualOff',true);updQual();return}
  if(e.target.closest('#bUsePv')){S.engine='piper';saveS();syncSet();updQual();renderPV();renderCast();toast('Ora leggo con le voci integrate.');restartIfPlaying()}
};
$('#pvBox').onclick=async e=>{
  const g=e.target.closest('[data-pvget]'),d=e.target.closest('[data-pvdel]');
  if(g){const v=g.dataset.pvget;pvProg[v]={voice:v,loaded:0,total:0};renderPV();try{navigator.storage?.persist?.()}catch(x){}
    try{await wcall({type:'load',voice:v});pvHave.add(v);toast('Voce scaricata: ora funziona anche offline.')}catch(x){toast('Download non riuscito: controlla la connessione e riprova.')}delete pvProg[v];renderPV()}
  if(d){const v=d.dataset.pvdel;if(!d.dataset.sure){d.dataset.sure=1;d.textContent='Sicuro?';setTimeout(()=>{if(d.isConnected){delete d.dataset.sure;d.textContent='Elimina'}},4000);return}
    if(playing)pause();try{await wcall({type:'remove',voice:v})}catch(x){}pvHave.delete(v);renderPV()}
};
$('#sLang').onchange=e=>{S.lang=e.target.value;saveS();renderPV();if(book){Object.values(book.cast).forEach(c=>{c.dv=null;c.pv=null});Object.keys(book.cast).forEach(assign);renderCast();saveBook();restartIfPlaying()}syncSet()};
$('#sMulti').onchange=e=>{S.multi=e.target.checked;saveS();if(book)restartIfPlaying()};
$('#sGap').oninput=e=>{S.gap=+e.target.value;saveS()};
$('#sFollow').onchange=e=>{S.follow=e.target.checked;saveS()};
$('#dRate').onchange=e=>{S.rate=+e.target.value;saveS();restartIfPlaying()};
$('#dSleep').onchange=e=>{const v=e.target.value;sleepAt=v==='ch'?'ch':+v?Date.now()+v*60000:0;if(v!=='0')toast(v==='ch'?'Mi fermo alla fine del capitolo.':`Mi fermo tra ${v} minuti.`)};
$('#bDbg').onclick=async()=>{
  const txt=['Lettore audiolibri (app) · diagnostica','motore: '+canPlay()+' (scelto: '+S.engine+') · voci integrate: '+(pvOK?'sì':'no')+' · scaricate: '+[...pvHave].join(', '),'posizione: cap '+pos.c+' par '+pos.p+' pezzo '+q+' · in lettura: '+playing,UA,'---',...DBG].join('\n');
  const o=$('#dbgOut');o.value=txt;o.hidden=false;o.select();
  try{await navigator.clipboard.writeText(txt);toast('Diagnostica copiata: incollala nella chat.')}catch(e){toast('Seleziona il testo qui sotto e copialo.')}
};

// ---------- events
$('#file').onchange=e=>{importFile(e.target.files[0]);e.target.value=''};
const drop=$('#drop');
['dragenter','dragover'].forEach(t=>document.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(t=>document.addEventListener(t,e=>{e.preventDefault();if(t==='drop'||!e.relatedTarget)drop.classList.remove('over')}));
document.addEventListener('drop',e=>{const f=e.dataTransfer?.files?.[0];if(f)importFile(f)});
$('#bDemo').onclick=demo;
$('#bHome').onclick=showHome;
$('#bLib').onclick=async()=>{await showHome();$('#libSec').scrollIntoView()};
$('#lib').onclick=async e=>{
  const o=e.target.closest('[data-open]'),d=e.target.closest('[data-del]');
  if(o)openBook(o.dataset.open);
  if(d){const id=d.dataset.del;if(d.dataset.sure){await store.del(id);LS.set('pos:'+id,null);renderLib(await store.all())}
    else{d.dataset.sure=1;d.textContent='Sicuro? Elimina';setTimeout(()=>{if(d.isConnected){delete d.dataset.sure;d.textContent='Elimina'}},4000)}}
};
$('#bPlay').onclick=()=>playing?pause():start();
$('#bBack').onclick=()=>{if(!book)return;if(pos.p>0)jump(pos.c,pos.p-1);else if(pos.c>0)jump(pos.c-1,book.chapters[pos.c-1].paras.length-1)};
$('#bFwd').onclick=()=>{if(!book)return;const n=nextPos(pos.c,pos.p);if(n)jump(n[0],n[1])};
$('#bPrevC').onclick=()=>{if(!book)return;jump(pos.p>2||pos.c===0?pos.c:pos.c-1,0)};
$('#bNextC').onclick=()=>{if(book&&pos.c+1<book.chapters.length)jump(pos.c+1,0)};
$('#t-cap').onclick=e=>{const b=e.target.closest('[data-c]');if(b)jump(+b.dataset.c,0)};
$('#text').onclick=e=>{const p=e.target.closest('p[data-p]');if(p)jump(pos.c,+p.dataset.p,true)};
$$('.tabs button').forEach(b=>b.onclick=()=>{const sd=b.closest('.side');if(b.getAttribute('aria-selected')==='true'&&!sd.classList.contains('shut')){sd.classList.add('shut');return}sd.classList.remove('shut');$$('.tabs button').forEach(x=>x.setAttribute('aria-selected',x===b));['cap','voc','set'].forEach(t=>$('#t-'+t).hidden=t!==b.dataset.t);if(b.dataset.t==='voc')renderCast();if(b.dataset.t==='set')renderPV()});
$('#cast').onchange=e=>{const s=e.target.closest('select[data-n]');if(!s)return;const c=book.cast[s.dataset.n];if(canPlay()==='piper')c.pv=s.value;else{c.dv=s.value;c.manual=true}saveBook();restartIfPlaying()};
$('#cast').oninput=e=>{const r=e.target.closest('[data-pitch]');if(!r)return;const c=book.cast[r.dataset.pitch];if(canPlay()==='piper')c.pp=+r.value;else c.pitch=+r.value;saveBook()};
$('#cast').onclick=async e=>{
  if(e.target.closest('#bRe')){reassign();renderCast();toast('Voci ridistribuite.');restartIfPlaying();return}
  const b=e.target.closest('[data-try]');if(!b)return;const n=b.dataset.try;
  const line=n===NAR?'C\'era una volta, in una casa in riva al mare, una storia che aspettava di essere raccontata.':n===DLG?'«Sei sicuro di quello che dici?»':`Ciao, sono ${n}. Questa è la mia voce.`;
  if(playing)pause();
  const ck={t:line,w:{n}};
  if(canPlay()==='piper'){
    const g=++gen,P=pvParams(ck);try{au.src=SIL;au.play().catch(()=>{})}catch(x){}
    if(!pvHave.has(P.voice))toast('Scarico la voce, un momento…');
    try{const r=await wcall({type:'synth',voice:P.voice,text:line,len:P.len});if(g!==gen)return;const url=URL.createObjectURL(new Blob([r.wav],{type:'audio/wav'}));await playUrl(url,P,g);URL.revokeObjectURL(url)}catch(x){toast('Non riesco a far parlare questa voce: '+x.message.slice(0,60))}
    $('#dl').hidden=true;
  }else if(SS){SS.cancel();SS.speak(utter(ck))}
};
for(const t of['wheel','touchmove'])addEventListener(t,()=>lastScroll=Date.now(),{passive:true});
addEventListener('keydown',e=>{
  if(!book||$('#player').hidden||/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName))return;
  if(e.key===' '){e.preventDefault();playing?pause():start()}
  else if(e.key==='ArrowRight')$('#bFwd').click();else if(e.key==='ArrowLeft')$('#bBack').click();
});
addEventListener('pagehide',()=>savePos(true));
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')savePos(true)});
if(SS){loadVoices();SS.addEventListener?.('voiceschanged',loadVoices);setTimeout(loadVoices,700)}

// ---------- install as an app
let instEv=null;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();instEv=e;$('#bInst').hidden=false});
$('#bInst').onclick=async()=>{if(!instEv)return;instEv.prompt();try{await instEv.userChoice}catch(e){}instEv=null;$('#bInst').hidden=true};
addEventListener('appinstalled',()=>{$('#bInst').hidden=true});
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('sw.js').catch(e=>dbg('sw',String(e)));

// ---------- boot
(async()=>{
  await idbOpen();
  let lsOk=false;try{localStorage.setItem('alb:t','1');lsOk=localStorage.getItem('alb:t')==='1'}catch(e){}
  if(!idb||!lsOk){const n=$('#stNote');n.hidden=false;n.textContent='Questo browser non mi lascia salvare nulla (succede di solito in navigazione privata): chiudendo la pagina perdi i libri e il punto in cui eri arrivato.'}
  renderLib(await store.all());pvRefresh();
})();
}
