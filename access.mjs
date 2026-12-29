import {randomBytes,createHash,webcrypto,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
const rand=()=>randomBytes(32).toString('hex')
const derive=promisify(scrypt)
const passwordHash=(password,salt)=>derive(password,salt,64,{N:131072,r:8,p:1,maxmem:160*1024*1024})
const userName=s=>typeof s==='string'&&/^[a-z0-9_][a-z0-9._-]{2,31}$/.test(s)?s:null
export async function database(connectionString){
 const {Pool}=await import('pg')
 const url=new URL(connectionString)
 for(const k of ['sslmode','sslcert','sslkey','sslrootcert','channel_binding'])url.searchParams.delete(k)
 const pool=new Pool({connectionString:url.href,ssl:{rejectUnauthorized:true},max:3,connectionTimeoutMillis:10000})
 await pool.query('CREATE TABLE IF NOT EXISTS vizo_access (id int PRIMARY KEY, revision int NOT NULL, data jsonb NOT NULL)')
 await pool.query("INSERT INTO vizo_access VALUES(1,0,$1) ON CONFLICT DO NOTHING",[JSON.stringify({accounts:[],history:[]})])
 const {revision,data}= (await pool.query('SELECT * FROM vizo_access WHERE id=1')).rows[0]
 let rev=revision
 return {data,async save(next){
  const result=await pool.query('UPDATE vizo_access SET data=$1,revision=revision+1 WHERE id=1 AND revision=$2',[JSON.stringify(next),rev])
  if(!result.rowCount)throw Error('Veri sürümü değişti. Tek sunucu çalıştırın ve yeniden başlatın.')
  rev++
 }}
}
export function access(store,adminKey){
 let db=store.data,tail=Promise.resolve(),live=new Map(),challenges=new Map(),recent=[],running=0,waiting=0
 const check=(ok,msg)=>{if(!ok)throw new Error(msg)}
 const account=(id,d=db)=>d.accounts.find(a=>a.id===id)
 const valid=(id,device)=>account(id)?.devices.some(d=>d.id===device&&d.allowed)
 function edit(fn){
  const result=tail.then(async()=>{
   const next=structuredClone(db)
   fn(next)
   next.history=next.history.slice(-500)
   await store.save(next)
   db=next
  })
  tail=result.catch(()=>{})
  return result
 }
 const event=(d,id,action,extra='')=>d.history.push({at:Date.now(),id,action,extra})
 function member(req){
  const cookie=req.headers.cookie?.match(/(?:^|; *)vizo_user=([a-f0-9]{64})(?:;|$)/)?.[1]
  const session=live.get(cookie)
  if(!session||session.until<Date.now()||!valid(session.id,session.device))return null
  const {id,name}=account(session.id)
  return {id,name,root:id==='yonetici',cookie,device:session.device}
 }
 async function route(data,req,res,send){
  const {action,id,device,username,password,pub,signature,nonce}=data
  const user=member(req),now=Date.now()
  const ok=body=>send(200,body)
  function cookie(s,seconds){res.setHeader('Set-Cookie','vizo_user='+s+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds)}
  try{
   if(action==='profile')return ok({private:true,registered:!!account('yonetici'),user:user&&{id:user.id,name:user.name,root:user.root}})
   if(action==='signout'){if(user)live.delete(user.cookie);cookie('',0);return ok({})}
   if(action==='directory'){
    check(user?.root,'Yönetici girişi gerekli.')
    return ok({accounts:db.accounts.map(a=>({id:a.id,name:a.name,devices:a.devices})),history:db.history.slice(-40).reverse(),current:user.device})
   }
   if(action==='approve'||action==='revoke'){
    check(user?.root,'Yönetici girişi gerekli.')
    check(!(user.id===id&&device===user.device),'Kullandığınız cihazı silemezsiniz.')
    await edit(d=>{
     const a=account(id,d),item=a?.devices.find(v=>v.id===device)
     check(item,'Cihaz bulunamadı.')
     if(action==='approve')item.allowed=true
     else{
      a.devices=a.devices.filter(v=>v!==item)
      if(!a.devices.length)d.accounts=d.accounts.filter(x=>x!==a)
     }
     event(d,id,action==='approve'?'Cihaz onaylandı':'Cihaz kaldırıldı',device.slice(0,12))
    })
    if(action==='revoke')for(const [k,v] of live)if(v.id===id&&v.device===device)live.delete(k)
    return ok({})
   }
   for(const [k,v] of challenges)if(v<now)challenges.delete(k)
   if(action==='challenge'){
    check(challenges.size<500,'Daha sonra tekrar deneyin.')
    const n=rand();challenges.set(n,now+90000);return ok({nonce:n})
   }
   check(action==='authenticate'&&challenges.delete(nonce),'Doğrulama süresi geçti.')
   check(userName(username)&&typeof password==='string'&&password.length>=12&&password.length<=128,'Kullanıcı adı veya parola uygun değil.')
   check(typeof pub==='string'&&pub.length<200&&typeof signature==='string'&&signature.length<180,'Cihaz bilgisi eksik.')
   const bytes=Buffer.from(pub,'base64')
   const publicKey=await webcrypto.subtle.importKey('raw',bytes,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
   check(await webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,Buffer.from(signature,'base64'),Buffer.from(nonce+':'+username)),'Cihaz doğrulanamadı.')
   const fingerprint=createHash('sha256').update(bytes).digest('hex')
   recent=recent.filter(v=>v.at>now-60000)
   check(recent.length<150&&recent.filter(v=>v.id===username).length<8,'Bir dakika sonra tekrar deneyin.')
   recent.push({id:username,at:now})
   const existing=account(username)
   const first=!account('yonetici')
   if(first)check(username==='yonetici'&&adminKey&&data.adminKey===adminKey,'İlk kurulum için yönetici anahtarı gerekli.')
   check(existing||data.enroll,'Üyelik veya parola hatalı.')
   if(!existing)check(typeof data.name==='string'&&data.name.trim().length>=2&&data.name.length<=60,'Adınızı girin.')
   check(waiting<12,'Giriş yoğunluğu var. Tekrar deneyin.')
   waiting++
   while(running)await new Promise(resolve=>setTimeout(resolve,100))
   waiting--
   running++
   const salt=existing?.salt||rand()
   let hash
   try{hash=await passwordHash(password,salt)}finally{running--}
   if(existing)check(timingSafeEqual(hash,Buffer.from(existing.hash,'hex')),'Üyelik veya parola hatalı.')
   await edit(d=>{
    let a=account(username,d)
    check(a?.salt===existing?.salt,'Lütfen tekrar deneyin.')
    if(!a){
     check(d.accounts.length<500,'Üye sınırına ulaşıldı.')
     a={id:username,name:data.name.trim(),salt,hash:hash.toString('hex'),devices:[]}
     d.accounts.push(a)
    }
    let dev=a.devices.find(v=>v.id===fingerprint)
    if(!dev){
     check(a.devices.length<10,'Cihaz sınırına ulaşıldı.')
     dev={id:fingerprint,allowed:first,at:Date.now()}
     a.devices.push(dev)
     event(d,username,'Yeni cihaz',fingerprint.slice(0,12))
    }
    if(dev.allowed)event(d,username,'Giriş',fingerprint.slice(0,12))
   })
   if(!valid(username,fingerprint))return ok({pending:fingerprint.slice(0,12)})
   for(const [k,v] of live)if(v.id===username||v.until<now)live.delete(k)
   const sid=rand()
   live.set(sid,{id:username,device:fingerprint,until:now+28800000})
   cookie(sid,28800)
   return ok({signed:true})
  }catch(e){return send(403,{error:/^[A-ZÇİŞÜÖĞ][^:]{1,80}[.]$/.test(e.message)?e.message:'İşlem tamamlanamadı. Yeniden deneyin.'})}
 }
 return {member,route,active:(sid)=>{const s=live.get(sid);return !!s&&s.until>Date.now()&&valid(s.id,s.device)},exists:id=>account(id)?.devices.some(d=>d.allowed),log:(id,action,room)=>edit(d=>event(d,id,action,room))}
}
