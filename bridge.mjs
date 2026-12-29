export function createBridge(env,load=()=>import('livekit-server-sdk')){
 const url=env.LIVEKIT_URL?.trim(),key=env.LIVEKIT_API_KEY?.trim(),secret=env.LIVEKIT_API_SECRET?.trim()
 if(!url&&!key&&!secret)return null
 if(!/^wss:\/\/[a-z0-9-]+\.livekit\.cloud\/?$/i.test(url||'')||!key||!secret)throw Error('LIVEKIT_URL, LIVEKIT_API_KEY ve LIVEKIT_API_SECRET ayarlarını kontrol edin.')
 let sdk,api
 async function service(){
  sdk??=await load()
  return api??=new sdk.RoomServiceClient(url.replace('wss:','https:'),key,secret)
 }
 function permission(person){
  const r=person.rules||{},sources=[]
  if(r.audio!==false)sources.push(sdk.TrackSource.MICROPHONE)
  if(r.video!==false)sources.push(sdk.TrackSource.CAMERA)
  if(r.screen!==false)sources.push(sdk.TrackSource.SCREEN_SHARE)
  return {canPublish:!!sources.length,canPublishSources:sources,canSubscribe:true,canPublishData:false}
 }
 return {
  async ticket(room,person){
   const client=await service()
   room.ready??=client.createRoom({name:room.channel,maxParticipants:100,emptyTimeout:300}).catch(e=>{room.ready=null;throw e})
   await room.ready
   const jwt=new sdk.AccessToken(key,secret,{identity:person.id,name:person.name,ttl:'60s'})
   jwt.addGrant({room:room.channel,roomJoin:true,...permission(person)})
   return {url,jwt:await jwt.toJwt()}
  },
  async sync(room,p){
   if(!room.ready||!p.active)return
   const client=await service()
   try{await client.updateParticipant(room.channel,p.id,{permission:permission(p)})}
   catch(e){if(e.code!=='not_found'&&e.status!==404)throw e}
  },
  async remove(room,p){
   if(!room.ready||!p.active)return
   await (await service()).removeParticipant(room.channel,p.id)
  },
  async end(room){
   if(room.ready)await (await service()).deleteRoom(room.channel)
  }
 }
}
