import test from 'node:test'
import assert from 'node:assert/strict'
import {access} from './access.mjs'
import {createApp} from './app.mjs'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
test('Private access and invitation flow',async t=>{
 const key='z'.repeat(32),storage={data:{accounts:[],history:[]},async save(v){this.data=v}}
 const gate=access(storage,key)
 const server=createApp(null,key,{},fetch,null,gate).listen(0,'127.0.0.1')
 t.after(()=>server.close())
 await new Promise(r=>server.once('listening',r))
 const origin='http://127.0.0.1:'+server.address().port
 const client=()=>{
 let cookie=''
 return async(action,data={},status=200)=>{
 const r=await fetch(origin+'/api',{method:'POST',headers:{cookie,origin,'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 const result=await r.json()
 assert.equal(r.status,status,action+' '+result.error)
 if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
 return result
 }}
 const admin=client(),member=client(),other=client()
 async function enroll(post,username,pair,adminKey){
 const {nonce}=await post('challenge')
 const pub=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64')
 const signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(nonce+':'+username))).toString('base64')
 const payload={nonce,pub,signature,username,password:'test password here',name:username,enroll:true,adminKey}
 const result=await post('authenticate',payload)
 await post('authenticate',payload,403)
 return result
 }
 const gen=()=>crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])
 await other('desk',{},401)
 assert.ok((await enroll(admin,'yonetici',await gen(),key)).signed)
 const kp=await gen()
 const pending=await enroll(member,'uye',kp)
 assert.ok(pending.pending)
 await member('join',{},401)
 const device=(await admin('directory')).accounts[1].devices[0].id
 await admin('approve',{id:'uye',device})
 assert.ok((await enroll(member,'uye',kp)).signed)
 await member('directory',{},403)
 assert.ok((await enroll(other,'uye',await gen())).pending)
 const host=await admin('create',{title:'Deneme',waiting:false})
 const s=await admin('state',host)
 assert.equal(s.waiting,true)
 const fields={code:s.code,pin:s.pin}
 await member('join',fields,403)
 const {value}=await admin('invite',{...host,id:'uye'})
 const joined=await member('join',{...fields,invite:value})
 assert.equal((await member('state',joined)).active,false)
 const id=(await admin('state',host)).people[0].id
 await admin('allow',{...host,id})
 await member('chat',{...joined,message:'plaintext'},400)
 await admin('lobby',host,403)
 await member('leave',joined)
 await member('join',{...fields,invite:value},403)
 await admin('revoke',{id:'uye',device})
 await member('ask',{title:'Denied'},401)
 assert.ok(storage.data.history.some(v=>v.action==='Katıldı'))
})
test('Browser message encryption, tamper detection and key isolation',async()=>{
 const script=readFileSync('privacy.js','utf8')
 const ctx=vm.createContext({btoa,atob,crypto,TextEncoder,TextDecoder})
 vm.runInContext(script.slice(0,script.indexOf('let privateMode'))+'let roomKey=b64(crypto.getRandomValues(new Uint8Array(32))),privateMode=true;'+script.slice(script.indexOf('async function chatKey'),script.indexOf('let lastRoom')),ctx)
 const msg=await ctx.encryptChat('Özel mesaj')
 const node={}
 await ctx.showMessage(node,{text:msg});assert.equal(node.textContent,'Özel mesaj')
 await ctx.showMessage(node,{text:msg.slice(0,6)+(msg[6]==='A'?'B':'A')+msg.slice(7)});assert.equal(node.textContent,'Mesaj doğrulanamadı.')
 vm.runInContext('roomKey=b64(crypto.getRandomValues(new Uint8Array(32)))',ctx)
 await ctx.showMessage(node,{text:msg});assert.equal(node.textContent,'Mesaj doğrulanamadı.')
})
