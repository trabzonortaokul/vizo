let talking=new Set(),owner=false,isHost=false,ref='',speaker='',pinned='',page=0,inviteText='',queueVersion=''
const button=(text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;return b}
async function api(action,data={}){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 const s=await r.json()
 if(!r.ok)throw Error(s.error||'İşlem başarısız.')
 return s
}
async function desk(action='desk',data={}){
 try{
 const s=await api(action,data)
 if(privateMode&&!s.owner&&currentMember?.root){location.reload();return}
 owner=!!s.owner
 get('login').hidden=owner;get('queue').hidden=!owner
 get('ask').textContent=owner?'Toplantıyı başlat':'Onay kodu iste'
 get('deskRoom').hidden=!owner
 const count=s.requests?.length||0
 document.querySelector('header .deskLink').textContent='Yönetici paneli'+(count?' ('+count+')':'')
 get('deskRoom').textContent='Onaylar · '+count
 const version=JSON.stringify(s)
 if(queueVersion===version)return
 queueVersion=version
 const list=get('requests');list.textContent=count?'':'Bekleyen istek yok.'
 for(const item of s.requests||[]){
 const row=document.createElement('section'),name=document.createElement('b'),meta=document.createElement('p'),code=document.createElement('h2')
 name.textContent=item.name+' · '+item.title
 meta.textContent='İstek '+item.id.slice(0,6)+' · Son saat '+new Date(item.until).toLocaleTimeString('tr-TR')
 code.textContent=item.otp
 row.append(name,meta,code,button('Reddet',()=>desk('deny',{id:item.id})));list.append(row)
 }
 }catch(e){get('deskError').textContent=e.message}
}
document.querySelectorAll('.deskLink').forEach(b=>b.onclick=()=>{document.querySelector(document.fullscreenElement?'#stage':'body').append(get('desk'));get('desk').showModal();desk()})
document.querySelectorAll('dialog .close').forEach(b=>b.onclick=()=>b.closest('dialog').close())
get('login').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',Object.fromEntries(new FormData(e.target)));e.target.reset();get('deskError').textContent='';await desk()}
 catch(err){get('deskError').textContent=err.message}
}
get('logout').onclick=async()=>{await api('logout');await desk()}
setInterval(()=>{if(owner||get('desk').open)desk()},4000)
function clearAsk(){
 ref='';get('verify').reset();get('verify').hidden=true;get('create').hidden=false
}
get('cancelAsk').onclick=clearAsk
get('create').onsubmit=async e=>{
 e.preventDefault()
 const data={...Object.fromEntries(new FormData(e.target)),waiting:get('lobby').checked}
 if(owner)return call('create',data)
 get('ask').disabled=true
 try{
 const s=await api('ask',data);ref=s.requestId
 get('reference').textContent='İstek '+s.reference+' · Yönetici paneline kod gönderildi. Kodu 10 dakika içinde girin.'
 get('create').hidden=true;get('verify').hidden=false;get('error').textContent=''
 get('verify').elements.otp.focus()
 }catch(err){get('error').textContent=err.message}finally{get('ask').disabled=false}
}
get('verify').onsubmit=e=>{e.preventDefault();call('create',{requestId:ref,otp:e.target.elements.otp.value})}
const params=new URLSearchParams(location.hash.slice(1))
if(params.has('room'))get('join').elements.code.value=params.get('room')
const panel=get('panel')
get('layout').append(panel)
const lobbyControl=button('',()=>call('lobby'))
panel.prepend(get('lock'),lobbyControl)
panel.hidden=true
get('people').onclick=()=>{
 get('chat').hidden=true;get('toggleChat').classList.remove('on');panel.hidden=!panel.hidden
}
function showStudio(s){
 lastRoom=s;isHost=s.admin
 document.body.classList.toggle('meeting',s.active)
 get('topic').textContent=s.title
 get('view').hidden=!s.cloud
 get('invite').hidden=!s.admin
 const pending=s.people?.filter(p=>!p.active).length||0
 get('people').textContent='Katılımcılar · '+s.count+(pending?' (+'+pending+')':'')
 get('people').classList.toggle('alert',!!pending)
 panel.classList.toggle('guest',!s.admin)
 lobbyControl.hidden=!s.admin||s.private
 lobbyControl.textContent=s.waiting?'Bekleme odasını kapat':'Bekleme odasını aç'
 if(s.admin&&s.private){
  if(!get('details').open){get('copy').hidden=true;inviteText='';get('codes').textContent='Her davet tek kullanımlıktır.'}
 }else if(s.admin){
 inviteText=s.title+'\n'+location.origin+'/#room='+s.code+'\nKod '+s.code+' · Şifre '+s.pin
 get('codes').textContent=inviteText
 }else get('members').textContent=(s.roster||[]).join('\n')
}
get('invite').onclick=()=>{get('copy').textContent='Daveti kopyala';if(privateMode){get('copy').hidden=true;get('recipientId').value='';inviteText=''}get('details').showModal()}
get('copy').onclick=async()=>{try{await navigator.clipboard.writeText(inviteText);get('copy').textContent='Kopyalandı'}catch{get('codes').textContent=inviteText;get('copy').textContent='Metni seçip kopyalayın'}}
function leaveStudio(){
 document.body.classList.remove('meeting')
 document.querySelectorAll('dialog[open]').forEach(d=>d.close())
 panel.hidden=true;get('notice').textContent='';talking.clear();page=0;pinned=speaker='';get('view').value='auto'
}
function decorate(el,id,p,local,screen){
 el.dataset.id=id;el.dataset.person=p.identity
 el.classList.toggle('self',local&&!screen)
 const pin=button('Sabitle',()=>{pinned=pinned===id?'':id;page=0;arrange()})
 pin.className='pin';el.append(pin)
}
const gallery=get('gallery')
function arrange(){
 const tiles=[...gallery.querySelectorAll('figure')]
 if(!tiles.length)return
 const view=get('view').value,share=tiles.find(t=>t.classList.contains('presentation'))
 const active=tiles.find(t=>t.dataset.id===speaker)
 const fixed=tiles.find(t=>t.dataset.id===pinned)
 if(!fixed)pinned=''
 let focus=fixed
 if(!focus){
 if(view==='self')focus=tiles.find(t=>t.classList.contains('self'))
 if(view==='share'||view==='auto')focus=share
 if(view==='speaker')focus=active||tiles.find(t=>!t.classList.contains('self'))||tiles[0]
 }
 const rest=tiles.filter(t=>t!==focus)
 const width=gallery.clientWidth,height=gallery.clientHeight
 const narrow=width<580
 const size=focus?(height<250?0:narrow?2:4):(narrow?4:width>1080?12:9)
 const pages=size?Math.max(1,Math.ceil(rest.length/size)):1
 page=Math.max(0,Math.min(page,pages-1))
 const visible=rest.slice(page*size,(page+1)*size)
 get('pages').hidden=pages===1;get('page').textContent=(page+1)+' / '+pages
 get('prev').disabled=!page;get('next').disabled=page>=pages-1
 const n=Math.max(1,visible.length)
 const cols=focus?n:Math.min(n,Math.max(1,Math.round(Math.sqrt(n*width/Math.max(1,height)*0.65))))
 gallery.style.gridTemplateColumns='repeat('+cols+',minmax(0,1fr))'
 gallery.style.gridTemplateRows=focus?(visible.length?'minmax(0,1fr) min(24%,126px)':'1fr'):'repeat('+Math.ceil(n/cols)+',minmax(0,1fr))'
 for(const t of tiles){
 t.hidden=t!==focus&&!visible.includes(t)
 t.style.order=t===focus?-1:0;t.style.gridColumn=t===focus?'1/-1':'auto'
 t.classList.toggle('speaking',talking.has(t.dataset.person))
 t.querySelector('.pin').textContent=t===fixed?'Sabitlemeyi kaldır':'Sabitle'
 }
}
get('prev').onclick=()=>{page--;arrange()}
get('next').onclick=()=>{page++;arrange()}
get('view').onchange=()=>{pinned='';page=0;arrange()}
new ResizeObserver(arrange).observe(gallery)
get('mirror').onchange=()=>gallery.classList.toggle('plain',!get('mirror').checked)
get('settings').onclick=async()=>{
 get('options').showModal()
 get('deviceMsg').textContent='Cihaz isimleri için önce kamera veya mikrofon izni verin.'
 try{
 const devices=await navigator.mediaDevices.enumerateDevices()
 for(const kind of ['audioinput','videoinput','audiooutput']){
 const el=get(kind);el.replaceChildren()
 const supported=kind!=='audiooutput'||'setSinkId' in HTMLMediaElement.prototype
 el.disabled=!cloud?.connected||!supported
 for(const d of devices.filter(x=>x.kind===kind))el.add(new Option(d.label||'Varsayılan',d.deviceId))
 el.value=cloud?.room?.getActiveDevice?.(kind)||el.options[0]?.value||''
 el.onchange=async()=>{try{await cloud.room.switchActiveDevice(kind,el.value);get('deviceMsg').textContent='Cihaz seçildi.'}catch{get('deviceMsg').textContent='Cihaz değiştirilemedi.'}}
 }
 }catch{get('deviceMsg').textContent='Cihaz listesi alınamadı.'}
}
get('stage').append(get('details'),get('options'))
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){panel.hidden=true;get('chat').hidden=true;get('toggleChat').classList.remove('on')}
})
