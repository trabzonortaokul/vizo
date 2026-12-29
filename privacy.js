const b64=v=>btoa(String.fromCharCode(...new Uint8Array(v)))
const un64=v=>Uint8Array.from(atob(v),x=>x.charCodeAt(0))
let privateMode=false,currentMember,roomKey=sessionStorage.roomKey||'',pendingLink=null
const incoming=new URLSearchParams(location.hash.slice(1))
if(incoming.has('secret')){
 pendingLink=Object.fromEntries(incoming)
 history.replaceState(null,'',location.pathname)
}
async function deviceKey(){
 const db=await new Promise((resolve,reject)=>{
  const q=indexedDB.open('vizo-browser',1)
  q.onupgradeneeded=()=>q.result.createObjectStore('keys')
  q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)
 })
 const run=(task)=>new Promise((resolve,reject)=>{
  const tx=db.transaction('keys','readwrite'),q=task(tx.objectStore('keys'))
  tx.oncomplete=()=>resolve(q.result);tx.onabort=()=>reject(tx.error)
 })
 let kp=await run(s=>s.get('device'))
 if(!kp){
  kp=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])
  await run(s=>s.put(kp,'device'))
 }
 db.close()
 return kp
}
async function signIn(e){
 e.preventDefault()
 const f=e.target,data=Object.fromEntries(new FormData(f))
 const submit=f.querySelector('button')
 submit.disabled=true
 try{
  const kp=await deviceKey(),{nonce}=await api('challenge')
  const signature=b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},kp.privateKey,new TextEncoder().encode(nonce+':'+data.username)))
  const pub=b64(await crypto.subtle.exportKey('raw',kp.publicKey))
  const s=await api('authenticate',{...data,nonce,pub,signature,enroll:get('enroll').checked})
  f.elements.password.value='';f.elements.adminKey.value=''
  if(s.pending){get('accessMsg').textContent='Cihaz onayı bekleniyor. Yöneticiyle şu kimliği doğrulayın: '+s.pending+'. Onaydan sonra tekrar giriş yapın.';return}
  await boot()
 }catch(err){get('accessMsg').textContent=err.message}finally{submit.disabled=false}
}
function enforceIdentity(){
 if(!currentMember)return
 for(const id of ['create','join']){
  const f=get(id).elements.name
  f.value=currentMember.name;f.readOnly=true
 }
}
async function boot(){
 try{
 const state=await api('profile')
 privateMode=state.private
 currentMember=state.user
 if(privateMode){
  get('signin').hidden=!!currentMember
  get('home').hidden=true
  document.querySelectorAll('.deskLink').forEach(b=>b.hidden=!currentMember?.root)
  get('signout').hidden=!currentMember
  if(!currentMember){
   get("sessionName").textContent="";get("directory").hidden=true;get("accounts").replaceChildren();get("history").textContent="";lastDirectory=""
   token=null;delete sessionStorage.vizo;delete sessionStorage.roomKey
   const f=get('signin')
   get('bootstrap').hidden=state.registered
   f.elements.adminKey.required=!state.registered
   if(!state.registered){f.elements.username.value='yonetici';f.elements.username.readOnly=true;get('enroll').checked=true}
   get('enroll').onchange();return
  }
  get('sessionName').textContent=currentMember.name
  get('lobby').disabled=true
  get('lobby').checked=true
  get('recipient').hidden=false
  get('directory').hidden=!currentMember.root
  get('logout').hidden=true
  get('join').elements.pin.closest('label').hidden=true
  get('join').elements.pin.required=false
  get('join').elements.code.readOnly=true
  get('join').elements.code.required=false
  get('join').querySelector('button').disabled=!pendingLink
  get('joinNote').textContent=pendingLink?'Kişisel davetiniz hazır.':'Toplantıya katılmak için kişisel davet bağlantınızı açın.'
  if(pendingLink)get('join').elements.code.value=pendingLink.room
  enforceIdentity()
  if(currentMember.root)await refreshDirectory()
 }
 if(!token)get('home').hidden=false
 await desk()
 if(token)call('state')
 }catch(e){get('error').textContent='Oturum açılamadı. Sayfayı yenileyin. '+e.message}
}
let lastDirectory=''
async function refreshDirectory(){
 if(!currentMember?.root)return
 try{
 const data=await api('directory'),key=JSON.stringify(data)
 const n=data.accounts.flatMap(a=>a.devices).filter(d=>!d.allowed).length
 get('pendingCount').textContent=n?n+' cihaz onayı bekliyor':''
 if(lastDirectory===key)return
 lastDirectory=key
 const list=get('accounts');list.replaceChildren()
 for(const a of data.accounts)for(const d of a.devices){
  const row=document.createElement('section'),label=document.createElement('b'),p=document.createElement('p')
  label.textContent=a.name+' · @'+a.id
  p.textContent=d.id.slice(0,12)+(d.allowed?' · Onaylı':' · Onay bekliyor')
  row.append(label,p)
  const handle=action=>async()=>{
   if(action==='revoke'&&!confirm('Cihaz silinecek. Son cihazsa üyelik de kaldırılacak. Devam edilsin mi?'))return
   try{await api(action,{id:a.id,device:d.id});await refreshDirectory()}catch(e){get('deskError').textContent=e.message}
  }
  if(!d.allowed)row.append(button('Cihazı onayla',handle('approve')))
  if(d.id!==data.current||a.id!=='yonetici')row.append(button(d.allowed?'Erişimi kaldır':'Reddet',handle('revoke')))
  list.append(row)
 }
 get('history').textContent=data.history.map(x=>new Date(x.at).toLocaleString('tr-TR')+' · '+x.id+' · '+x.action+' '+x.extra).join('\n')
 }catch{get('deskError').textContent='Üyelik oturumunu yenileyin.'}
}
async function issue(){
 const id=get('recipientId').value.trim()
 try{
 const {value}=await api('invite',{token,id})
 const fragment=new URLSearchParams({room:lastRoom.code,pin:lastRoom.pin,invite:value,secret:roomKey})
 inviteText=location.origin+'/#'+fragment
 get('codes').textContent='@'+id+' için 15 dakika geçerli. Yalnızca bu kişiye özel kanaldan gönderin.'
 get('copy').hidden=false
 get('copy').textContent='Kişisel daveti kopyala'
 }catch(e){get('codes').textContent=e.message;get('copy').hidden=true}
}
async function chatKey(){
 return crypto.subtle.importKey('raw',un64(roomKey),'AES-GCM',false,['encrypt','decrypt'])
}
async function encryptChat(text){
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const value=await crypto.subtle.encrypt({name:'AES-GCM',iv},await chatKey(),new TextEncoder().encode(text))
 return 'v1.'+b64([...iv,...new Uint8Array(value)])
}
async function showMessage(p,msg){
 if(!privateMode){p.textContent=msg.text;return}
 try{
 const bytes=un64(msg.text.slice(3))
 p.textContent=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await chatKey(),bytes.slice(12)))
 }catch{p.textContent='Mesaj doğrulanamadı.'}
}
let lastRoom
get('signin').onsubmit=signIn
get('enroll').onchange=()=>{get('regName').hidden=!get('enroll').checked;get('signin').elements.name.required=get('enroll').checked}
get('signout').onclick=async()=>{await api('signout');sessionStorage.clear();location.reload()}
get('issue').onclick=issue
get('recipientId').oninput=()=>{inviteText='';get('copy').hidden=true}
setInterval(refreshDirectory,12000)
boot()
