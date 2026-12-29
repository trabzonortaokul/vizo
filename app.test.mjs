import {createApp} from './app.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('Yerel oda, yetki ve kapasite',async t=>{
 let calls=0
 const server=createApp(null,null,{TURN_KEY_ID:'mock',TURN_KEY_API_TOKEN:'test-secret'},async()=>{
 calls++
 return {ok:true,json:async()=>({iceServers:[{urls:['turn:example.org:53','turns:example.org:443'],username:'test',credential:'temporary'}]})}
 }).listen(0,'127.0.0.1')
 t.after(()=>server.close())
 await new Promise(r=>server.once('listening',r))
 const origin='http://127.0.0.1:'+server.address().port
 for(const path of ['/','/test'])assert.equal((await fetch(origin+path)).status,200)
 async function post(action,data={},status=200){
 const r=await fetch(origin+'/api',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 if(status)assert.equal(r.status,status)
 return {...await r.json(),status:r.status}
 }
 const host=await post('create',{name:'A',title:'Test'})
 const {code,pin}=await post('state',host)
 const invite={code,pin,name:'B'}
 await post('join',{...invite,pin:'000000'},400)
 const guest=await post('join',invite)
 assert.equal((await post('state',guest)).active,false)
 await post('presence',{...guest,instance:'b'},403)
 await post('policy',{...guest,id:'all',device:'video',enabled:false},403)
 await post('chat',{...guest,message:'test'},403)
 await post('ice',guest,403)
 assert.equal(calls,0)
 await post('hand',{...guest,enabled:true},403)
 await post('chat',{...host,message:'Merhaba'})
 assert.equal((await post('state',guest)).messages,undefined)
 await post('lock',guest,403)
 await post('lock',host)
 await post('join',invite,400)
 const {people:[{id}]}=await post('lock',host)
 await post('allow',{...host,id})
 assert.equal((await post('state',guest)).active,true)
 assert.equal((await post('state',guest)).messages[0].text,'Merhaba')
 await post('chat',{...guest,message:'Yanıt'})
 assert.equal((await post('state',host)).messages[1].name,'B')
 await post('hand',{...guest,enabled:true})
 assert.deepEqual((await post('state',host)).hands,['B'])
 await post('hand',{...host,id})
 assert.equal((await post('state',guest)).hand,false)
 const ice=await post('ice',guest)
 assert.equal(ice.mode,'ready')
 assert.deepEqual(ice.iceServers[0].urls,['turns:example.org:443'])
 await post('ice',guest)
 assert.equal(calls,1)
 assert.equal(JSON.stringify(await post('state',host)).includes('temporary'),false)
 const a={...host,instance:'a'},b={...guest,instance:'b'}
 await post('presence',a)
 const peer=(await post('presence',b)).peer
 assert.equal(peer.instance,'a')
 await post('signal',{...host,id,instance:'b',attempt:'run1',description:{type:'offer',sdp:'test'}})
 const offer=(await post('presence',b)).inbox[0]
 assert.equal(offer.attempt,'run1')
 assert.equal(offer.description.sdp,'test')
 await post('signal',{...guest,id:peer.id,instance:'a',description:{type:'answer',sdp:'reply'}})
 assert.equal((await post('presence',a)).inbox[0].description.sdp,'reply')
 for(const device of ['video','audio','screen']){
 await post('policy',{...host,id:'all',device,enabled:false})
 assert.equal((await post('presence',b)).rules[device],false)
 await post('policy',{...host,id,device,enabled:true})
 assert.equal((await post('presence',b)).rules[device],true)
 }
 const results=await Promise.all(Array.from({length:100},()=>post('join',invite,0)))
 assert.equal(results.filter(x=>x.status===200).length,98)
 assert.equal(results.filter(x=>x.status===409).length,2)
 await post('join',invite,409)
 await post('remove',{...host,id})
 await post('state',guest,401)
 await post('join',invite)
 await post('leave',host)
 await post('state',host,401)
})
test('Hosted creation requires a server secret',async t=>{
 assert.throws(()=>createApp('test.invalid','short'))
 const key='x'.repeat(32)
 const server=createApp('test.invalid',key).listen(0,'127.0.0.1')
 t.after(()=>server.close())
 await new Promise(r=>server.once('listening',r))
 const {request}=await import('node:http')
 function create(adminKey){return new Promise((resolve,reject)=>{
 const req=request({hostname:'127.0.0.1',port:server.address().port,path:'/api',method:'POST',headers:{Host:'test.invalid',Origin:'https://test.invalid','Content-Type':'application/json'}},r=>{r.resume();resolve(r.statusCode)})
 req.on('error',reject)
 req.end(JSON.stringify({action:'create',name:'Test',title:'Test',adminKey}))
 })}
 assert.equal(await create('wrong'),403)
 assert.equal(await create(key),200)
})
import {createBridge} from './bridge.mjs'
test('LiveKit admission, permissions and room limit with simulated SDK',async t=>{
 let limit,grant,changed,removed
 const bridge=createBridge({LIVEKIT_URL:'wss://test.livekit.cloud',LIVEKIT_API_KEY:'mock',LIVEKIT_API_SECRET:'mock'},async()=>({
 TrackSource:{CAMERA:1,MICROPHONE:2,SCREEN_SHARE:3},
 RoomServiceClient:class{
 async createRoom(o){limit=o.maxParticipants}
 async updateParticipant(name,id,o){changed=o.permission}
 async removeParticipant(name,id){removed=id}
 },
 AccessToken:class{addGrant(g){grant=g}async toJwt(){return 'mock-ticket'}}
 }))
 const server=createApp(null,null,{},fetch,bridge).listen(0,'127.0.0.1')
 t.after(()=>server.close())
 await new Promise(r=>server.once('listening',r))
 const origin='http://127.0.0.1:'+server.address().port
 async function post(action,data={},status=200){
 const r=await fetch(origin+'/api',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 assert.equal(r.status,status);return r.json()
 }
 const host=await post('create',{name:'A',title:'Test'})
 const {code,pin}=await post('state',host)
 const guest=await post('join',{code,pin,name:'B'})
 await post('ticket',guest,403)
 const {people:[{id}]}=await post('state',host)
 await post('allow',{...host,id})
 assert.equal((await post('ticket',guest)).jwt,'mock-ticket')
 assert.equal(limit,100)
 assert.equal(grant.roomJoin,true)
 await post('policy',{...host,id,device:'video',enabled:false})
 assert.deepEqual(changed.canPublishSources,[2,3])
 await post('remove',{...host,id})
 assert.equal(removed,id)
 await post('ticket',guest,401)
})
test('Yönetici oturumu, tek kullanımlık kod, çoklu oda ve bekleme tercihi',async t=>{
 const key='y'.repeat(32)
 const server=createApp(null,key,{}).listen(0,'127.0.0.1')
 t.after(()=>server.close())
 await new Promise(r=>server.once('listening',r))
 const origin='http://127.0.0.1:'+server.address().port
 let cookie=''
 async function send(action,data={},admin=false,status=200){
 const r=await fetch(origin+'/api',{method:'POST',headers:{origin,cookie:admin?cookie:'','Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 const body=await r.json()
 assert.equal(r.status,status,action+' '+body.error)
 if(action==='login')cookie=r.headers.get('set-cookie').split(';')[0]
 return body
 }
 for(const path of ['/','/meeting.css','/meeting.js'])assert.equal((await fetch(origin+path)).status,200)
 const info={title:'Ders',name:'Hoca',waiting:false}
 await send('create',info,false,403)
 await send('login',{adminKey:key})
 const a=await send('create',info,true)
 const req=await send('ask',info)
 assert.equal(req.otp,undefined)
 assert.equal((await send('desk')).requests,undefined)
 const {requests:[{otp}]}=await send('desk',{},true)
 await send('create',{...req,otp:'000000'},false,403)
 const b=await send('create',{...req,otp,title:'Changed'})
 await send('create',{...req,otp},false,403)
 const state=await send('state',b)
 assert.equal(state.title,'Ders')
 assert.equal(state.waiting,false)
 const invite={code:state.code,pin:state.pin,name:'Test'}
 const guest=await send('join',invite)
 assert.equal((await send('state',guest)).active,true)
 await send('chat',{...guest,message:'selam'})
 assert.equal((await send('state',a)).messages.length,0)
 await send('lobby',guest,false,403)
 await send('lobby',b)
 const guest2=await send('join',invite)
 assert.equal((await send('state',guest2)).active,false)
 await send('leave',b)
 await send('state',guest,false,401)
 assert.equal((await send('state',a)).count,1)
 await send('logout',{},true)
 await send('create',info,true,403)
})
