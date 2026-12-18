/* Avicularia v344 — account notes, encrypted closed records, independent revision sync. */
(()=>{'use strict';
const $=id=>document.getElementById(id),root=$('notes'),list=$('av-notes-list'),msg=$('av-notes-status'),form=$('av-notes-password-form');
const LIMIT=9,LEGACY_LIMIT=10,CLOSED=3,ITER=600000,MAX_CHARS=1000,MAX_TEXT=20000,MAX_TITLE=100,PREFIX='avicularia_testing_notes_v1_';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
let uid='',entries=[],raw=null,opened=null,request=null,generation=0,pending=Promise.resolve(),busy=false,failed=false,storageOK=false,session=0,api=null,syncAgain=false,buttonsVisible=true;
const feedback=(b,t,tone='success',duration=1600)=>window.kbjvButtonFeedback?.show(b,t,tone,duration);
let statusTimer=null,reorderMode=false,reorderChanged=false;
const clearStatus=()=>{clearTimeout(statusTimer);statusTimer=null;msg.textContent='';msg.dataset.tone='';const inline=$('av-notes-password-error');if(inline)inline.textContent='';};
const status=(t,error=false)=>{clearStatus();if(!t)return;const inline=$('av-notes-password-error');const target=error&&request&&inline?inline:msg;target.dataset.tone=error?'error':'success';target.textContent=t;statusTimer=setTimeout(clearStatus,3000);};
const keyFor=id=>PREFIX+id,rateKey=()=>PREFIX+'rate:'+uid,deletedKey=()=>PREFIX+'deleted:'+uid;
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const b64=b=>btoa(Array.from(new Uint8Array(b),v=>String.fromCharCode(v)).join(''));
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const valid64=(s,min,max)=>{if(typeof s!=='string'||s.length>Math.ceil(max/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return false;try{const b=un64(s);return b.length>=min&&b.length<=max&&b64(b)===s;}catch(_){return false;}};
// Count Unicode code points, excluding Unicode space separators (ordinary and nonbreaking spaces).
// Keep the existing raw UTF-16 storage ceiling to bound memory/ciphertext even for spaces.
const isSpace=c=>/\p{Zs}/u.test(c);
const charCount=s=>Array.from(s).reduce((n,c)=>n+Number(!isSpace(c)),0);
function takeText(s,chars=MAX_CHARS,units=MAX_TEXT){let out='';for(const c of s){const cost=Number(!isSpace(c));if(cost>chars||c.length>units)break;out+=c;chars-=cost;units-=c.length;}return out;}
function insertion(base,start,end,text){const rest=base.slice(0,start)+base.slice(end);return takeText(text,Math.max(0,MAX_CHARS-charCount(rest)),Math.max(0,MAX_TEXT-rest.length));}
function allowedText(next,previous){return next.length<=MAX_TEXT&&(charCount(next)<=MAX_CHARS||next===previous||(charCount(previous)>MAX_CHARS&&charCount(next)<charCount(previous)));}
function bindTextLimit(ed,onChange){let previous=ed.value;
 const insert=(e,text)=>{const start=ed.selectionStart,end=ed.selectionEnd,part=insertion(ed.value,start,end,text);if(part===text)return false;e.preventDefault();if(part){ed.setRangeText(part,start,end,'end');ed.dispatchEvent(new Event('input',{bubbles:true}));}return true;};
 ed.addEventListener('beforeinput',e=>{if(e.cancelable&&!e.isComposing&&e.inputType?.startsWith('insert')&&typeof e.data==='string')insert(e,e.data);});
 ed.addEventListener('paste',e=>{if(e.clipboardData)insert(e,e.clipboardData.getData('text/plain'));});
 ed.addEventListener('input',e=>{if(e.isComposing)return;const next=ed.value;if(!allowedText(next,previous)){if(charCount(previous)>MAX_CHARS){ed.value=previous;}else{const pos=ed.selectionStart;ed.value=takeText(next);ed.setSelectionRange(Math.min(pos,ed.value.length),Math.min(pos,ed.value.length));}}previous=ed.value;onChange();});
 ed.addEventListener('compositionend',()=>{ed.dispatchEvent(new Event('input',{bubbles:true}));});
}
const textValid=x=>x&&typeof x.title==='string'&&x.title.length<=MAX_TITLE&&typeof x.text==='string'&&x.text.length<=MAX_TEXT;
const idValid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
function validate(data){
 if(!data||data.format!=='avicularia-notes'||data.version!==1||!Array.isArray(data.notes)||data.notes.length>LEGACY_LIMIT)throw Error('Некоректний формат нотаток.');
 const ids=new Set();let count=0;
 return data.notes.map(n=>{
  if(!n||!idValid(n.id)||ids.has(n.id)||typeof n.closed!=='boolean')throw Error('Некоректний запис нотатки.');ids.add(n.id);
  if(n.closed){if(++count>CLOSED||n.iterations!==ITER||!valid64(n.salt,16,16)||!valid64(n.iv,12,12)||!valid64(n.ciphertext,16,130000))throw Error('Некоректна закрита нотатка або ліміт 3.');if(n.title!==undefined&&(typeof n.title!=='string'||n.title.length>MAX_TITLE))throw Error('Некоректна назва нотатки.');return {id:n.id,closed:true,iterations:ITER,salt:n.salt,iv:n.iv,ciphertext:n.ciphertext,...(n.title===undefined?{}:{title:n.title})};}
  if(!textValid(n))throw Error('Перевищено обмеження нотатки.');return {id:n.id,closed:false,title:n.title,text:n.text};
 });
}
const envelope=notes=>({format:'avicularia-notes',version:1,notes}),pack=notes=>JSON.stringify(envelope(notes));
const active=()=>root.classList.contains('active')&&!document.hidden;
function write(next,owner=uid){if(!owner||owner!==uid||!storageOK)throw Error('Сховище нотаток недоступне.');const value=pack(next);if(localStorage.getItem(keyFor(owner))!==raw)throw Error('Нотатки змінено в іншій вкладці. Оновіть сайт.');localStorage.setItem(keyFor(owner),value);raw=value;entries=next;setSync('warn','Не синхронізовано');scheduleNotesSync();}
function read(){storageOK=false;raw=null;entries=[];if(!uid)return;try{raw=localStorage.getItem(keyFor(uid));entries=raw===null?[]:validate(JSON.parse(raw));storageOK=true;}catch(e){status('Не вдалося прочитати нотатки. Наявні дані не перезаписано.',true);}}
const aad=id=>enc.encode('avicularia-notes-v1:'+id);
async function derive(password,salt){if(!crypto.subtle)throw Error('Для закритих нотаток потрібен HTTPS або localhost.');const base=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITER,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
async function seal(id,key,salt,value){const iv=random(12);const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(id)},key,enc.encode(JSON.stringify(value)));return {id,closed:true,iterations:ITER,salt:b64(salt),iv:b64(iv),ciphertext:b64(cipher),title:value.title};}
async function unseal(n,key){const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(n.iv),additionalData:aad(n.id)},key,un64(n.ciphertext));const value=JSON.parse(dec.decode(plain));if(!textValid(value))throw Error('Некоректний вміст.');return {title:value.title,text:value.text};}
// Unicode letters, combining marks, numbers, punctuation, ordinary space and keyboard symbols; no emoji/control characters.
const validPassword=p=>Array.from(p).length>=1&&Array.from(p).length<=30&&/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u.test(p)&&!/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0E\uFE0F\u20E3]/u.test(p);
function rates(){const x=JSON.parse(localStorage.getItem(rateKey())||'{}');if(!x||typeof x!=='object'||Array.isArray(x))throw Error('Сховище спроб недоступне.');return x;}
function rate(id){const all=rates(),r=all[id],now=Date.now();return r&&now-Number(r.last)<12*3600000?{count:Number(r.count)||0,stage:Number(r.stage)||0,until:Number(r.until)||0,last:Number(r.last)||0}:{count:0,stage:0,until:0,last:0};}
function blocked(id){const r=rate(id);return Math.max(0,r.until-Date.now());}
function wrong(id){const all=rates(),r=rate(id);r.last=Date.now();r.count++;if(r.count>=10){r.count=0;r.stage=Math.min(3,r.stage+1);r.until=r.last+[0,5,10,30][r.stage]*60000;}all[id]=r;localStorage.setItem(rateKey(),JSON.stringify(all));return r;}
function resetRate(id){const all=rates();delete all[id];localStorage.setItem(rateKey(),JSON.stringify(all));}
const remaining=ms=>`${Math.ceil(ms/60000)} хв`;
function update(n){const i=entries.findIndex(x=>x.id===n.id);if(i<0)throw Error('Нотатку видалено.');const next=entries.slice();next[i]=n;write(next);}
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function button(label,fn,cls){const b=node('button',label,cls);b.type='button';if(fn)b.addEventListener('click',()=>void fn(b));return b;}
function hidePassword(){form.closest('.av-notes-item')?.classList.remove('av-notes-password-active');request=null;form.hidden=true;form.reset();$('av-notes-password-error').textContent='';$('av-notes-panel').append(form);}
function clearEditor(){if(opened){opened.key=null;opened=null;}}
function lockAll(){generation++;hidePassword();clearEditor();render();}
function valueFor(n){if(!n)return null;return n.closed?(opened?.id===n.id?opened.value:null):n;}
function actionError(b,e){status(e.message||'Не вдалося виконати дію.',true);feedback(b,'Помилка','error');}
function findButton(id,action){return list.querySelector(`[data-note-id="${id}"] [data-action="${action}"]`);}
function result(id,action,text,tone='success'){const b=findButton(id,action);feedback(b,action==='lock'?(tone==='success'?'✓':'✕'):text,tone);if(action==='lock'&&b)setTimeout(()=>{if(b.isConnected){window.kbjvButtonFeedback?.clear(b);b.textContent='';b.dataset.originalText='';}},1700);}
function resetReorder(){reorderMode=false;reorderChanged=false;}
function toggleReorder(id,b){
 if(busy||failed||!storageOK||!uid)return feedback(b,'Зачекайте','error');
 if(entries.length<2&&!reorderMode)return feedback(b,'Мало нотаток','error');
 const changed=reorderChanged;
 if(reorderMode){resetReorder();render();result(id,'reorder',changed?'Змінено':'Не змінено',changed?'success':'error');void syncAdmin();}
 else{reorderMode=true;reorderChanged=false;render();}
}
async function moveNote(id,step,b){
 if(!reorderMode||busy||failed||!storageOK||!uid)return;
 const owner=uid,ss=session;
 const ok=await mutate(()=>{
  if(!reorderMode||owner!==uid||ss!==session)throw Error('Режим розташування завершено.');
  const i=entries.findIndex(n=>n.id===id),j=i+step;
  if(i<0||j<0||j>=entries.length)return;
  const next=entries.slice();[next[i],next[j]]=[next[j],next[i]];
  write(next);reorderChanged=true;
 });
 if(ok&&owner===uid&&ss===session&&reorderMode){
  const moved=findButton(id,step<0?'up':'down');if(moved&&!moved.disabled)feedback(moved,'','success',750);
 }
}
function applyButtons(){root.classList.toggle('av-notes-buttons-hidden',!buttonsVisible);$('av-notes-toggle').setAttribute('aria-pressed',String(buttonsVisible));}
function render(){
 if(!buttonsVisible||entries.length<2)resetReorder();
 applyButtons();
 if(request)hidePassword();
 list.replaceChildren();$('av-notes-count-total').textContent=`Нотатки: ${entries.length}/${LIMIT}`;$('av-notes-count-closed').textContent=`Закриті: ${entries.filter(n=>n.closed).length}/${CLOSED}`;
 $('av-notes-add').disabled=!storageOK||busy||entries.length>=LIMIT;
 if(!storageOK)return;if(!entries.length)list.append(node('p','Нотаток ще немає.','training-storage-note'));
 entries.forEach((n,i)=>{
  const value=valueFor(n),editing=opened?.id===n.id&&opened.editing,card=node('section',undefined,'av-notes-item');card.dataset.noteId=n.id;
  const head=node('div',undefined,'av-notes-head'),heading=node('h2',(value?.title??n.title)||`Нотатка ${i+1}`);const content=node('div',undefined,'av-notes-content');if(!editing)head.append(heading);content.append(head,node('div',undefined,'av-notes-divider'));card.append(content);
  const lock=button('',async b=>{if(busy)return feedback(b,'✕','error');if(!n.closed){if(entries.filter(x=>x.closed).length>=CLOSED){status('Максимум 3 закриті нотатки.',true);return feedback(b,'✕','error');}ask('protect',n.id);}else if(value){await pending;lockAll();result(n.id,'lock','Закрито');}else ask('unlock',n.id);},'av-notes-lock-icon');lock.dataset.action='lock';lock.dataset.locked=String(n.closed&&!value);lock.setAttribute('aria-label',!n.closed?'Захистити паролем':value?'Заблокувати нотатку':'Відкрити нотатку');
  if(editing&&value){const title=node('input');title.type='text';title.maxLength=MAX_TITLE;title.value=value.title;title.placeholder='Назва нотатки...';title.setAttribute('aria-label','Назва нотатки');const ed=node('textarea',undefined,'av-comment-editor');ed.maxLength=MAX_TEXT;ed.rows=5;ed.value=value.text;ed.placeholder='Введіть нотатку...';ed.setAttribute('aria-label','Текст нотатки');ed.spellcheck=false;ed.autocomplete='off';title.addEventListener('input',()=>saveValue(n.id,{title:title.value,text:ed.value}));bindTextLimit(ed,()=>saveValue(n.id,{title:title.value,text:ed.value}));head.append(title);content.append(ed);}
  else content.append(node('div',value?(value.text||'Нотатка порожня'):'Нотатка закрита, потребується пароль','av-comment-view'+(value?.text?'':' is-empty')));
  const actions=node('div',undefined,'av-comment-buttons');
  const edit=button(editing?'Зберегти':'Редагувати',async b=>{if(busy)return feedback(b,'Зачекайте','error');if(!value){status('Нотатка закрита. Ви не можете її редагувати.',true);return feedback(b,'Закрито','error');}if(editing){await pending;if(failed)return feedback(b,'Не збережено','error');opened.editing=false;render();result(n.id,'edit','Збережено');void syncAdmin();}else{const owner=uid,gen=generation;await pending;if(owner!==uid||gen!==generation||!active()||failed)return;const current=entries.find(x=>x.id===n.id),v=valueFor(current);if(!v)return;open(current,v,opened?.id===n.id?opened.key:null,true);window.aviculariaEditorViewport.begin(list.querySelector(`[data-note-id="${n.id}"] textarea`));feedback(findButton(n.id,'edit'),'Зберегти','info',0);}});edit.dataset.action='edit';edit.setAttribute('aria-pressed',String(Boolean(editing)));if(editing){edit.classList.add('button-status-info');}actions.append(edit);
  const paste=button('Вставити');paste.dataset.action='paste';window.aviculariaClipboard.bind(paste,async(_e,readText)=>{if(busy)return feedback(paste,'Зачекайте','error');if(!value){status('Нотатка закрита. Відкрийте її через колодку.',true);return feedback(paste,'Закрито','error');}try{const owner=uid,gen=generation,clip=await readText();if(owner!==uid||gen!==generation||!active())return;if(!clip)return feedback(paste,'Порожньо','error');const cur=valueFor(entries.find(x=>x.id===n.id));const part=insertion(cur.text,cur.text.length,cur.text.length,clip);if(!part)return feedback(paste,'Ліміт 1000','error');const text=cur.text+part;await saveValue(n.id,{title:cur.title,text});if(failed)return feedback(paste,'Не збережено','error');render();result(n.id,'paste',part===clip?'Вставлено':'До ліміту');}catch(e){actionError(paste,e);}});actions.append(paste);
  const clear=button('Очистити',async b=>{if(busy)return feedback(b,'Зачекайте','error');if(!value){status('Нотатка закрита. Відкрийте її через колодку.',true);return feedback(b,'Закрито','error');}if(!valueFor(entries.find(x=>x.id===n.id))?.text)return feedback(b,'Порожньо','error');if(!confirm('Очистити текст нотатки?'))return feedback(b,'✕','error');const cur=valueFor(entries.find(x=>x.id===n.id));await saveValue(n.id,{title:cur.title,text:''});if(failed)return feedback(b,'Не збережено','error');render();result(n.id,'clear','Очищено');});clear.dataset.action='clear';actions.append(clear);
  const copy=button('Скопіювати',async b=>{if(!value){status('Нотатка закрита. Відкрийте її через колодку.',true);return feedback(b,'Закрито','error');}const text=valueFor(entries.find(x=>x.id===n.id))?.text;if(!text)return feedback(b,'Порожньо','error');try{await navigator.clipboard.writeText(text);feedback(b,'Скопійовано');}catch(e){actionError(b,e);}});copy.dataset.action='copy';actions.append(copy);card.append(actions);
  const more=node('div',undefined,'av-notes-more');const remove=button('Зняти пароль',()=>ask('unprotect',n.id));remove.dataset.action='unprotect';remove.disabled=!n.closed;more.append(remove);
  const del=button('Видалити',async b=>{if(busy)return feedback(b,'Зачекайте','error');if(n.closed)return ask('delete',n.id);if(!confirm('Дійсно видалити нотатку?'))return feedback(b,'✕','error');await mutate(()=>{write(entries.filter(x=>x.id!==n.id));if(opened?.id===n.id)clearEditor();});});del.dataset.action='delete';
  const reorder=button('Розташування',b=>toggleReorder(n.id,b),'av-notes-reorder');reorder.dataset.action='reorder';reorder.setAttribute('aria-pressed',String(reorderMode));
  if(reorderMode)reorder.classList.add('button-status-info');
  const up=button('',b=>moveNote(n.id,-1,b),'av-notes-move-icon'),down=button('',b=>moveNote(n.id,1,b),'av-notes-move-icon');
  up.dataset.action='up';down.dataset.action='down';up.setAttribute('aria-label','Перемістити нотатку вгору');down.setAttribute('aria-label','Перемістити нотатку вниз');
  up.disabled=!reorderMode||i===0||busy;down.disabled=!reorderMode||i===entries.length-1||busy;
  more.append(del,reorder,lock,up,down);card.append(more);list.append(card);
 });
}
async function mutate(fn){if(busy||!uid)return false;const owner=uid;busy=true;try{await pending;if(owner!==uid)return false;if(failed)throw Error('Попереднє збереження не завершено.');await fn();status('Збережено');return true;}catch(e){if(owner===uid)status(e.message,true);return false;}finally{if(owner===uid){busy=false;render();void syncAdmin();}}}
function open(n,value,key=null,editing=false){hidePassword();clearEditor();opened={id:n.id,closed:n.closed,key,salt:n.closed?un64(n.salt):null,value:{title:value.title,text:value.text},editing};render();}
function ask(kind,id){if(busy||!storageOK)return;const n=entries.find(x=>x.id===id);if(!n)return;try{if(n.closed&&blocked(id)){status(`Заблоковано. Залишилось ${remaining(blocked(id))}.`,true);result(id,kind==='edit'?'edit':'lock','Заблоковано','error');return;}}catch(e){status(e.message,true);return;}
 hidePassword();clearStatus();request={kind,id,generation};const card=list.querySelector(`[data-note-id="${id}"]`);if(!card){hidePassword();return;}card.append(form);card.classList.add('av-notes-password-active');form.hidden=false;const create=kind==='protect';$('av-notes-password-help').hidden=!create;$('av-notes-password-title').hidden=!create;$('av-notes-password').autocomplete=create?'new-password':'current-password';$('av-notes-password').maxLength=create?60:256;window.kbjvButtonFeedback?.clear($('av-notes-password-submit'));$('av-notes-password-submit').textContent=kind==='delete'?'Видалити':kind==='unprotect'?'Зняти пароль':create?'Захистити':'Відкрити';$('av-notes-password-submit').dataset.originalText=$('av-notes-password-submit').textContent;window.aviculariaEditorViewport.begin($('av-notes-password'));}
function newId(){return Array.from(random(16),x=>x.toString(16).padStart(2,'0')).join('');}
$('av-notes-toggle').addEventListener('click',async e=>{const b=e.currentTarget;if(busy||!uid)return feedback(b,'✕','error');await pending;if(failed||!storageOK||!uid)return feedback(b,'✕','error');if(!entries.length){status('У вас ще немає нотаток.',true);feedback(b,'Немає нотаток','error',3000);return;}if(msg.textContent==='У вас ще немає нотаток.')clearStatus();buttonsVisible=!buttonsVisible;try{localStorage.setItem(PREFIX+'buttons:'+uid,buttonsVisible?'1':'0');}catch(_){}if(!buttonsVisible){hidePassword();if(opened)opened.editing=false;render();}else applyButtons();feedback(b,buttonsVisible?'Показано':'Сховано',buttonsVisible?'success':'error');});
$('av-notes-add').addEventListener('click',async e=>{const b=e.currentTarget;const ok=await mutate(()=>{if(entries.length>=LIMIT)throw Error('Максимум 9 нотаток.');write([...entries,{id:newId(),closed:false,title:'',text:''}]);});feedback(b,ok?'✓':'✕',ok?'success':'error');});
$('av-notes-password-cancel').addEventListener('click',()=>{const r=request;hidePassword();status('');if(r)result(r.id,r.kind==='edit'?'edit':r.kind==='delete'?'delete':r.kind==='unprotect'?'unprotect':'lock','✕','error');});
form.addEventListener('submit',async e=>{e.preventDefault();if(!request||busy)return;const r=request,owner=uid,pwd=$('av-notes-password').value,create=r.kind==='protect',submit=$('av-notes-password-submit');
 if(create&&!validPassword(pwd)){status('Пароль: 1–30 текстових символів без емодзі.',true);feedback(submit,'Помилка','error');return;}
 if(!pwd){status('Введіть пароль.',true);feedback(submit,'Порожньо','error');return;}
 $('av-notes-password').value='';busy=true;submit.disabled=true;
 try{await pending;if(failed)throw Error('Попереднє збереження не завершено.');if(owner!==uid||request!==r||r.generation!==generation||!active())return;
  const n=entries.find(x=>x.id===r.id);if(!n)throw Error('Нотатку видалено.');if(create){if(n.closed||entries.filter(x=>x.closed).length>=CLOSED)throw Error('Досягнуто ліміту 3 закритих нотаток.');const salt=random(16),key=await derive(pwd,salt),closed=await seal(n.id,key,salt,{title:n.title,text:n.text});if(owner!==uid||request!==r||r.generation!==generation||!active())return;update(closed);lockAll();status('Нотатку зашифровано.');result(n.id,'lock','Закрито');}
  else{if(!n.closed)throw Error('Нотатка недоступна.');if(blocked(n.id))throw Error(`Заблоковано. Залишилось ${remaining(blocked(n.id))}.`);const key=await derive(pwd,un64(n.salt));let value;try{value=await unseal(n,key);}catch(_){if(owner!==uid||request!==r||r.generation!==generation)return;const rr=wrong(n.id);throw Error(rr.until>Date.now()?`10 невдалих спроб. Заблоковано на ${remaining(rr.until-Date.now())}.`:`Неправильний пароль. Залишилось спроб: ${10-rr.count}.`);}if(owner!==uid||request!==r||r.generation!==generation||!active())return;resetRate(n.id);
   if(r.kind==='delete'){if(!confirm('Дійсно видалити закриту нотатку?')){hidePassword();status('');return;}write(entries.filter(x=>x.id!==n.id));clearEditor();hidePassword();status('Видалено');void unregister(n.id);render();}
   else if(r.kind==='unprotect'){if(!confirm('Зняти пароль? Нотатка стане незашифрованою.')){hidePassword();status('');return;}update({id:n.id,closed:false,...value});lockAll();status('Пароль знято');void unregister(n.id);result(n.id,'lock','Відкрито');}
   else{if(n.title!==value.title)update({...n,title:value.title});open(n,value,key,false);status('Відкрито');result(n.id,'lock','Відкрито');}}
 }catch(err){if(owner===uid&&request===r&&r.generation===generation){status(err.message,true);feedback(submit,'Помилка','error');}}finally{if(owner===uid){busy=false;submit.disabled=false;$('av-notes-add').disabled=!storageOK||entries.length>=LIMIT;void syncAdmin();}}
});
function saveValue(id,value){if(!uid||failed||!textValid(value))return Promise.resolve();const n=entries.find(x=>x.id===id);if(!n)return Promise.resolve();const o=opened,owner=uid,ss=session;const previous=valueFor(n)?.text;if(previous===undefined||!allowedText(value.text,previous))return Promise.resolve();if(o?.id===id)o.value=value;
 if(!n.closed){try{update({id,closed:false,...value});}catch(e){failed=true;setSync('warn','Не синхронізовано');status(e.message,true);}return Promise.resolve();}
 if(o?.id!==id||!o.key)return Promise.resolve();const key=o.key,salt=o.salt;pending=pending.then(async()=>{if(owner!==uid||ss!==session||failed)return;const next=await seal(id,key,salt,value);if(owner!==uid||ss!==session||failed)return;update(next);}).catch(e=>{if(owner===uid){failed=true;setSync('warn','Не синхронізовано');status(e.message,true);}});return pending;
}
function deletedIds(){const a=JSON.parse(localStorage.getItem(deletedKey())||'[]');return new Set(Array.isArray(a)?a.filter(idValid):[]);}
async function unregister(id){/* v332: retirement is part of the revision-checked server write. */}
// v332: independent, revision-checked notes sync. Only ciphertext for protected notes.
let syncState={state:'unknown',text:'Не перевірено'},syncTimer=0,syncTask=null;
const syncMetaKey=()=>PREFIX+'sync:'+uid;
function setSync(state,text){syncState={state,text};window.dispatchEvent(new Event('notes:stats'));}
window.aviculariaNotesInfo={snapshot:()=>({...syncState,loaded:!!uid&&storageOK,count:entries.length,bytes:uid&&storageOK?(raw===null?0:enc.encode(raw).byteLength):null})};
function scheduleNotesSync(delay=700){clearTimeout(syncTimer);if(!uid)return;syncTimer=setTimeout(()=>void syncAdmin(),delay);}
async function hashNotes(value){const h=await crypto.subtle.digest('SHA-256',enc.encode(value));return Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,'0')).join('');}
function getBase(){try{const m=JSON.parse(localStorage.getItem(syncMetaKey())||'null');return m&&typeof m.hash==='string'&&/^[a-f0-9]{64}$/.test(m.hash)&&Number.isSafeInteger(m.revision)?m:null;}catch(_){return null;}}
function setBase(hash,revision){localStorage.setItem(syncMetaKey(),JSON.stringify({hash,revision}));}
function syncAdmin(){
 if(!api||!uid||!storageOK)return Promise.resolve(false);
 if(syncTask){syncAgain=true;return syncTask;}
 if(!navigator.onLine){setSync('unknown','Офлайн');return Promise.resolve(false);}
 const owner=uid,ss=session,call=api;
 const same=()=>owner===uid&&ss===session;
 const work=async()=>{
  try{
   const pendingAtStart=pending;await pendingAtStart;if(!same())return false;if(failed){setSync('warn','Не синхронізовано');return false;}
   if(busy){scheduleNotesSync();return false;}
   const initialRaw=raw,initial=pack(entries),initialHash=await hashNotes(initial),base=getBase();
   if(!same()||raw!==initialRaw){scheduleNotesSync();return false;}
   setSync('unknown','Синхронізація…');
   const remote=await call('/notes/sync');if(!same())return false;
   if(!Number.isSafeInteger(remote.revision)||remote.revision<0||!Array.isArray(remote.deleted)||!remote.deleted.every(idValid))throw Error('Некоректна відповідь сервера нотаток.');
   const server=validate(remote.value),serverText=pack(server),serverHash=await hashNotes(serverText);
   if(!same())return false;
   if(raw!==initialRaw||busy||pending!==pendingAtStart){scheduleNotesSync();return false;}
   const gone=new Set([...deletedIds(),...remote.deleted]);
   if(gone.size)localStorage.setItem(deletedKey(),JSON.stringify([...gone]));
   if(server.some(n=>gone.has(n.id)))throw Error('Сервер містить видалену нотатку.');
   if(entries.some(n=>gone.has(n.id))){write(entries.filter(n=>!gone.has(n.id)));lockAll();status('Нотатку видалено головним адміністратором.',true);}
   const localText=pack(entries),localHash=await hashNotes(localText),expectedRaw=raw;
   if(!same()||raw!==expectedRaw||busy||pending!==pendingAtStart){scheduleNotesSync();return false;}
   const confirmed=(hash,rev)=>{setBase(hash,rev);if(raw===expectedRaw){setSync('ok','Синхронізовано');return true;}setSync('warn','Не синхронізовано');scheduleNotesSync();return false;};
   if(localHash===serverHash)return confirmed(serverHash,remote.revision);
   const localUnchanged=base&&base.hash===initialHash;
   const serverUnchanged=base&&base.hash===serverHash;
   // First connection: never overwrite two independently populated copies.
   const pull=localUnchanged||(!base&&entries.length===0&&initial===pack([]));
   const push=serverUnchanged||(!base&&remote.revision===0&&server.length===0);
   if(pull){
    if(opened?.editing||request||reorderMode){setSync('warn','Очікує завершення редагування');scheduleNotesSync(2500);return false;}
    write(server);lockAll();setBase(serverHash,remote.revision);setSync('ok','Синхронізовано');return true;
   }
   if(!push){setSync('bad','Конфлікт нотаток');return false;}
   const response=await call('/notes/sync',{method:'POST',body:{base_revision:remote.revision,value:JSON.parse(localText)}});
   if(!same())return false;
   if(response.revision!==remote.revision+1)throw Error('Не підтверджено запис нотаток.');
   return confirmed(localHash,response.revision);
  }catch(e){if(same())setSync(e.status===409?'bad':'warn',e.status===409?'Конфлікт нотаток':'Не синхронізовано');return false;}
 };
 syncTask=work().finally(()=>{syncTask=null;if(syncAgain){syncAgain=false;scheduleNotesSync(100);}});
 return syncTask;
}
window.aviculariaNotesSync=syncAdmin;
window.aviculariaNotesFlush=async()=>{await pending;if(failed)throw Error('Нотатки не збережено.');};
window.aviculariaNotesBackup=Object.freeze({snapshot(){if(!storageOK||failed)throw Error('Нотатки не доступні для резервної копії.');return envelope(validate(envelope(entries)));},count(){return storageOK?entries.length:null;},validate,prepare(incoming,onlyNew){if(!storageOK||failed||busy||localStorage.getItem(keyFor(uid))!==raw)throw Error('Нотатки недоступні або змінені.');const next=validate(envelope(incoming)),gone=deletedIds();if(next.some(n=>gone.has(n.id)))throw Error('Копія містить нотатку, видалену адміністратором.');const known=new Map(entries.map(n=>[n.id,n]));if(!onlyNew&&entries.some(n=>n.closed&&!next.some(x=>x.id===n.id&&JSON.stringify(x)===JSON.stringify(n))))throw Error('Спочатку зніміть пароль або видаліть захищені нотатки, які замінює імпорт.');const merged=onlyNew?[...entries,...next.filter(n=>!known.has(n.id))]:next;validate(envelope(merged));if(merged.length>LIMIT&&!(entries.length>LIMIT&&merged.every(n=>known.has(n.id))))throw Error('Ліміт 9 нотаток. Видаліть зайві записи перед імпортом.');if(merged.some(n=>!n.closed&&charCount(n.text)>MAX_CHARS&&!(known.has(n.id)&&!known.get(n.id).closed&&allowedText(n.text,known.get(n.id).text))))throw Error('Імпорт містить відкриту нотатку понад 1000 символів без пробілів. Скоротіть її у вихідній копії.');return {key:keyFor(uid),value:pack(merged),changed:pack(merged)!==pack(entries)};},refresh(){resetReorder();lockAll();read();render();void syncAdmin();}});
window.addEventListener('notes:user',e=>{resetReorder();session++;clearTimeout(syncTimer);lockAll();clearStatus();uid=String(e.detail?.id||'');try{buttonsVisible=localStorage.getItem(PREFIX+'buttons:'+uid)!=='0';}catch(_){buttonsVisible=true;}api=e.detail?.api||null;failed=false;busy=false;pending=Promise.resolve();read();render();setSync('unknown','Не перевірено');if(storageOK)status('');void syncAdmin();});
window.addEventListener('notes:leave',()=>{resetReorder();lockAll();void syncAdmin();});window.addEventListener('pagehide',lockAll);window.addEventListener('pageshow',e=>{if(e.persisted)lockAll();void syncAdmin();});document.addEventListener('visibilitychange',()=>{if(document.hidden){resetReorder();lockAll();}else void syncAdmin();});window.addEventListener('online',syncAdmin);window.addEventListener('offline',()=>setSync('unknown','Офлайн'));setInterval(syncAdmin,60000);
window.addEventListener('storage',e=>{if(uid&&e.key===keyFor(uid)){resetReorder();session++;lockAll();failed=false;read();render();setSync('warn','Не синхронізовано');void syncAdmin();}});
render();
})();
