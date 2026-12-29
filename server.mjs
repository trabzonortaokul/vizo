import {access,database} from './access.mjs'
import {createApp} from './app.mjs'
const domain=process.env.RENDER_EXTERNAL_HOSTNAME
if(process.env.RENDER && !domain)throw Error('RENDER_EXTERNAL_HOSTNAME gerekli')
const port=domain?Number(process.env.PORT||10000):4173
const host=domain?'0.0.0.0':'127.0.0.1'
const db=process.env.DATABASE_URL
if(domain&&(!db||!process.env.LIVEKIT_URL))throw Error('Özel sürüm için DATABASE_URL ve LiveKit eksiksiz olmalı.')
const gate=db?access(await database(db),process.env.VIZO_ADMIN_KEY):null
createApp(domain,process.env.VIZO_ADMIN_KEY,process.env,fetch,undefined,gate).listen(port,host,()=>console.log('VİZO',domain?'https://'+domain:'http://127.0.0.1:4173'))
