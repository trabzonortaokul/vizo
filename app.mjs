import {createBridge} from './bridge.mjs'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {randomBytes,randomInt} from 'node:crypto'
const pages=new Map([['/','index.html'],['/test','devices.html']])
const random=()=>randomBytes(24).toString('hex')
const digits=()=>String(randomInt(100000,1000000))
const clean=v=>typeof v==='string'?v.trim().slice(0,60):''
export function createApp(domain,key,config=process.env,sendTurn=fetch,bridge=createBridge(config),gate=null){
 const cleanup=p=>p?.catch(()=>console.warn("LiveKit cleanup failed"))
 if(domain&&(!key||key.length<24))throw Error('VIZO_ADMIN_KEY en az 24 karakter olmalı')
 const rooms=new Map(),requests=new Map(),sessions=new Map()
 let attempts=[],logins=[],recent=[]
 const close=r=>{rooms.delete(r.code);cleanup(bridge?.end(r))}
 return createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  const send=(s,data)=>res.writeHead(s,{'Content-Type':'application/json'}).end(JSON.stringify(data))
  try{
   res.setHeader('Referrer-Policy','no-referrer')
   res.setHeader('X-Content-Type-Options','nosniff')
   if(req.method==='GET'&&req.url==='/worker.mjs'&&bridge){
    const data=await readFile(new URL('./node_modules/livekit-client/dist/livekit-client.e2ee.worker.mjs',import.meta.url))
    return res.writeHead(200,{'Content-Type':'application/javascript'}).end(data)
   }
   if(req.method==='GET'&&req.url==='/sdk.js'&&bridge){
    const data=await readFile(new URL('./node_modules/livekit-client/dist/livekit-client.umd.js',import.meta.url))
    return res.writeHead(200,{'Content-Type':'application/javascript'}).end(data)
   }
   if(req.method==='GET'&&['/meeting.css','/meeting.js','/privacy.js'].includes(req.url)){
    const file=await readFile(new URL('.'+req.url,import.meta.url))
    return res.writeHead(200,{'Content-Type':req.url.endsWith('js')?'application/javascript; charset=utf-8':'text/css; charset=utf-8'}).end(file)
   }
   if(req.method==='GET'&&pages.has(req.url)){
    const page=await readFile(new URL(pages.get(req.url),import.meta.url))
    return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page)
   }
   if(req.method!=='POST'||req.url!=='/api')return send(404,{})
   if(req.headers.host!==(domain||'127.0.0.1:'+req.socket.localPort)||req.headers.origin!==(domain?'https://':'http://')+req.headers.host||req.headers['content-type']!=='application/json')return send(403,{})
   let raw=''
   req.setEncoding('utf8')
   for await(const chunk of req){raw+=chunk;if(raw.length>65536)return send(413,{})}
   const payload=JSON.parse(raw)
   const {action,token,name:display,title,code,pin,id,device,enabled,description,instance,attempt,message,adminKey,waiting:preference,requestId,otp,invite}=payload
   const now=Date.now()
   const fail=(error,status=400)=>send(status,{error})
   if(!gate&&action==='profile')return send(200,{private:false})
   if(gate&&['profile','challenge','authenticate','signout','directory','approve','revoke'].includes(action))return gate.route(payload,req,res,send)
   const user=gate?.member(req)
   const name=gate?user?.name+' (@'+user?.id+')':display
   const waiting=gate?true:preference
   function audit(p,label,r){if(gate)gate.log(p.uid,label,r.code).catch(()=>console.warn('Kayıt yazılamadı'))}
   for(const r of rooms.values()){
    for(const [k,p] of r.people)if(now-p.last>180000||(gate&&!gate.active(p.sid))){audit(p,"Oturum bitti",r);r.people.delete(k);cleanup(bridge?.remove(r,p))}
    if(!r.people.has(r.host))close(r)
   }
   for(const [k,v] of sessions)if(v<=now)sessions.delete(k)
   for(const [k,v] of requests)if(v.until<=now)requests.delete(k)
   const cookie=req.headers.cookie?.match(/(?:^|; *)vizo_admin=([a-f0-9]{48})(?:;|$)/)?.[1]
   if(gate&&!user)return fail('Yeniden üye girişi yapın.',401)
   if(gate&&['login','logout'].includes(action))return fail('Üyelik panelini kullanın.',403)
   const owner=gate?user.root:sessions.has(cookie)
   function remember(value,seconds){
    res.setHeader('Set-Cookie','vizo_admin='+value+'; HttpOnly; Path=/; SameSite=Strict; Max-Age='+seconds+(domain?'; Secure':''))
   }
   if(action==='login'){
    logins=logins.filter(t=>now-t<60000)
    if(logins.length>=10)return fail('Bir dakika bekleyin.',429)
    if((domain||key)&&(!key||adminKey!==key)){logins.push(now);return fail('Anahtar geçersiz.',403)}
    const sid=random()
    sessions.delete(cookie);sessions.set(sid,now+8*3600000);remember(sid,28800)
    return send(200,{owner:true})
   }
   if(action==='logout'){sessions.delete(cookie);remember('',0);return send(200,{})}
   if(action==='desk'||action==='deny'){
    if(!owner)return send(200,{owner:false})
    if(action==='deny')requests.delete(id)
    return send(200,{owner:true,requests:[...requests.values()].map(({id,name,title,otp,until,waiting})=>({id,name,title,otp,until,waiting}))})
   }
   if(action==='ask'){
    if(!clean(name)||!clean(title))return fail('Ad ve toplantı başlığı gerekli.')
    recent=recent.filter(t=>now-t<60000)
    if(recent.length>=20||requests.size>=100)return fail('Daha sonra yeniden deneyin.',429)
    recent.push(now)
    const rid=random(),item={uid:user?.id,id:random(),name:clean(name),title:clean(title),waiting:waiting!==false,otp:digits(),until:now+600000,tries:0}
    requests.set(rid,item)
    return send(200,{requestId:rid,reference:item.id.slice(0,6),until:item.until})
   }
   const total=[...rooms.values()].reduce((n,r)=>n+r.people.size,0)
   let room=action==='join'?rooms.get(code):[...rooms.values()].find(r=>r.people.has(token))
   if(gate&&['create','join'].includes(action)&&[...rooms.values()].some(r=>[...r.people.values()].some(p=>p.uid===user.id)))return fail('Önce açık toplantınızdan ayrılın.',409)
   if(action==='create'){
    const item=requests.get(requestId)
    if(!owner&&(gate||((domain||key)&&adminKey!==key))){
     if(gate&&item?.uid!==user.id)return fail('Onay isteği size ait değil.',403)
     if(!item)return fail('Onay isteği geçersiz veya süresi doldu.',403)
     if(item.otp!==otp){
      if(++item.tries>=5)requests.delete(requestId)
      return fail('Onay kodu hatalı. Beş hatalı denemede istek iptal olur.',403)
     }
    }
    if(total>=100)return fail('100 kişilik toplam kapasite dolu.',409)
    const organizer=item?.name||clean(name),topic=item?.title||clean(title)
    if(!organizer||!topic)return fail('Ad ve toplantı başlığı gerekli.')
    requests.delete(requestId)
    const host=random()
    let number=digits()
    while(rooms.has(number))number=digits()
    room={defaults:gate?{screen:false}:{},invites:new Map(),channel:random(),messages:[],seq:0,host,title:topic,code:number,pin:digits(),waiting:item?.waiting??(waiting!==false),locked:false,people:new Map([[host,{uid:user?.id,sid:user?.cookie,id:random(),name:organizer,active:true,last:now}]])}
    rooms.set(number,room);audit(room.people.get(host),"Toplantı açıldı",room)
    return send(200,{token:host})
   }
   if(action==='join'){
    attempts=attempts.filter(t=>now-t<60000)
    if(attempts.length>=10)return fail('Bir dakika sonra tekrar deneyin.',429)
    if(!room||code!==room.code||pin!==room.pin){attempts.push(now);return fail('Toplantı kodu veya şifre hatalı.')}
    if(!clean(name))return fail('Adınızı girin.')
    if(room.locked)return fail('Toplantı kilitli.')
    if(total>=100)return fail('100 kişilik kapasite dolu.',409)
    if(gate){
     const grant=room.invites.get(user.id)
     if(!grant||grant.until<now||grant.value!==invite)return fail('Kişisel davet geçersiz veya kullanıldı.',403)
     room.invites.delete(user.id)
    }
    const key=random()
    room.people.set(key,{uid:user?.id,sid:user?.cookie,id:random(),name:clean(name),rules:{...room.defaults},active:!room.waiting,last:now})
    return send(200,{token:key})
   }
   const me=room?.people.get(token)
   if(!me||(gate&&me.sid!==user.cookie))return fail('Oturum sona erdi veya giriş isteği reddedildi.',401)
   me.last=now
   const admin=token===room.host
   if(gate&&action==='invite'){
    if(!admin||typeof id!=='string'||!gate.exists(id)||id===user.id)return fail('Onaylı bir üye adı girin.',403)
    const value=random()
    room.invites.set(id,{value,until:now+900000})
    return send(200,{value})
   }
   if(gate&&action==='lobby')return fail('Özel odada bekleme zorunludur.',403)
   if(action==='ticket'){
    if(!bridge||!me.active)return fail('Yönetici onayı gerekli.',403)
    const current=room
    try{
     const ticket=await bridge.ticket(current,me)
     if(rooms.get(current.code)!==current||room.people.get(token)!==me)return fail('Oturum bitti.',401)
     return send(200,ticket)
    }catch{return fail('LiveKit bağlantısı kurulamadı. Render ayarlarını kontrol edin.',503)}
   }
   if(bridge&&['ice','signal','presence'].includes(action))return fail('LiveKit etkin.',403)
   if(action==='leave'){
    if(admin)for(const p of room.people.values())audit(p,'Toplantı bitti',room)
    else audit(me,'Ayrıldı',room)
    if(admin)close(room)
    else{room.people.delete(token);cleanup(bridge?.remove(room,me))}
    return send(200,{})
   }
   const seats=()=>[...room.people.values()].filter(p=>p.active).sort((x,y)=>(x.order||0)-(y.order||0)).slice(0,2)
   const devices=['audio','video','screen']
   if(action==='chat'||action==='hand'){
    if(!me.active)return fail('Önce yönetici onayı gerekli.',403)
    if(action==='chat'){
     if(typeof message!=='string'||!message.trim()||(gate?!/^v1[.][A-Za-z0-9+/=]{40,3000}$/.test(message):message.length>500))return fail('1–500 karakter girin.')
     if(now-(me.sent||0)<600)return fail('Bir saniye bekleyin.',429)
     me.sent=now
     room.messages.push({seq:++room.seq,name:me.name,text:message.trim(),at:now})
     if(room.messages.length>50)room.messages.shift()
    }else if(admin&&id){
     const person=[...room.people.values()].find(p=>p.id===id)
     if(person)person.hand=false
    }else me.hand=enabled===true
   }else if(action==='policy'){
    if(!admin||!devices.includes(device)||typeof enabled!=='boolean')return fail('Yetkisiz işlem.',403)
    const current=room
    if(id==='all')room.defaults={...room.defaults,[device]:enabled}
    for(const p of room.people.values())if(p!==me&&(id==='all'||p.id===id)){
     p.rules={...p.rules,[device]:enabled}
     if(bridge)p.pending=(p.pending||Promise.resolve()).catch(()=>{}).then(()=>bridge.sync(current,p))
    }
    if(bridge){
     try{await Promise.all([...current.people.values()].filter(p=>id==='all'||p.id===id).map(p=>p.pending))}
     catch{return fail('LiveKit izinleri güncellenemedi.',502)}
     if(rooms.get(current.code)!==current)return fail('Oturum bitti.',401)
    }
   }else if(action==='ice'){
    if(!seats().includes(me))return fail('Yayın izni yok.',403)
    const {TURN_KEY_ID:uid,TURN_KEY_API_TOKEN:secret}=config
    if(!uid&&!secret)return send(200,{iceServers:[],mode:'direct'})
    if(!uid||!secret)return send(200,{iceServers:[],mode:'error'})
    if(!me.relay||me.relay.until<now){
     const entry=me.relay={until:now+60000}
     entry.data=(async()=>{
      try{
       const result=await sendTurn('https://rtc.live.cloudflare.com/v1/turn/keys/'+encodeURIComponent(uid)+'/credentials/generate-ice-servers',{
        method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
        body:JSON.stringify({ttl:14400}),signal:AbortSignal.timeout(3500),redirect:'error'})
       if(!result.ok)throw Error()
       const data=await result.json()
       const iceServers=data.iceServers.map(({urls,username,credential})=>({
        urls:[].concat(urls).filter(u=>/^(turns?|stun):/.test(u)&&!/:53($|[?])/.test(u)),username,credential
       })).filter(x=>x.urls.length)
       if(!iceServers.some(x=>x.credential&&x.username&&x.urls.some(u=>/^turns?:/.test(u))))throw Error()
       entry.until=now+1800000
       return {iceServers,mode:'ready'}
      }catch{return {iceServers:[],mode:'error'}}
     })()
    }
    const settings=await me.relay.data
    if(room?.people.get(token)!==me)return fail('Oturum bitti.',401)
    return send(200,settings)
   }else if(action==='signal'||action==='presence'){
    if(!seats().includes(me))return fail('Yayın izni yok.',403)
    if(action==='presence'){
     if(typeof instance!=='string'||instance.length>64)return fail('Geçersiz bağlantı.')
     if(me.instance!==instance){me.instance=instance;me.inbox=[]}
     me.media=Object.fromEntries(devices.map(k=>[k,enabled?.[k]===true&&me.rules?.[k]!==false]))
     const peer=seats().find(p=>p!==me)
     return send(200,{rules:me.rules||{},peer:peer?.instance?{id:peer.id,name:peer.name,instance:peer.instance,media:peer.media,rules:peer.rules||{}}:null,inbox:me.inbox.splice(0)})
    }
    const peer=seats().find(p=>p.id===id&&p!==me)
    if(!peer?.instance||peer.instance!==instance||!me.instance||peer.inbox.length>=4||
     description?.type!==(admin?'offer':'answer')||typeof description.sdp!=='string')return fail('Bağlantı yenileniyor.',409)
    if(attempt!==undefined&&(typeof attempt!=='string'||attempt.length>64))return fail('Geçersiz oturum.')
    peer.inbox.push({from:me.instance,description,attempt})
    return send(200,{})
   }else if(action!=='state'){
    if(!admin)return fail('Yönetici yetkisi gerekli.',403)
    if(action==='lobby'){room.waiting=!room.waiting}
    else if(action==='lock')room.locked=!room.locked
    else{
     const target=[...room.people].find(([k,p])=>k!==token&&p.id===id)
     if(!target)return fail('Katılımcı bulunamadı.')
     if(action==='allow'){if(!target[1].active)audit(target[1],'Katıldı',room);target[1].active=true;target[1].order=target[1].order||Date.now()}
     else if(action==='remove'){audit(target[1],'Çıkarıldı',room);room.people.delete(target[0]);cleanup(bridge?.remove(room,target[1]))}
     else return fail('Geçersiz işlem.')
    }
   }
   const people=[...room.people.values()]
   send(200,{private:!!gate,...(me.active?{roster:people.filter(p=>p.active).map(p=>p.name),messages:room.messages,hand:!!me.hand,hands:people.filter(p=>p.active&&p.hand).map(p=>p.name)}:{}),waiting:room.waiting,cloud:!!bridge,myRules:me.rules||{},seat:bridge?me.active:seats().includes(me),defaults:room.defaults||{},admin,title:room.title,active:me.active,count:people.filter(p=>p.active).length,
    ...(admin?{code:room.code,pin:room.pin,locked:room.locked,people:people.slice(1).map(({id,name,active,rules,media,hand})=>({id,name,active,rules,media,hand}))}:{})})
  }catch{send(400,{error:'İstek okunamadı.'})}
 })
}
