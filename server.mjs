import {createApp} from './app.mjs'
const domain=process.env.RENDER_EXTERNAL_HOSTNAME
if(process.env.RENDER && !domain)throw Error('RENDER_EXTERNAL_HOSTNAME gerekli')
const port=domain?Number(process.env.PORT||10000):4173
const host=domain?'0.0.0.0':'127.0.0.1'
createApp(domain,process.env.VIZO_ADMIN_KEY).listen(port,host,()=>console.log('VİZO',domain?'https://'+domain:'http://127.0.0.1:4173'))
