import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { isSea, getAsset } from 'node:sea'
import { limits } from '../docs/archive.js'
import { localProjects, ProjectError } from './projects.mjs'
import { localReceive } from './receive.mjs'

export const assets=[
  'index.html','archive.js','app.js','icons.js','transcript.js','motion.js','ribbon.js',
  'style.css','projects.css','studio.css','dialogs.css','desktop.css','emblem.svg','glass-folder.svg',
  'mark.svg','transfer.svg'
]
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}
const getPage=name=>isSea()?getAsset(name,'utf8'):readFile(new URL('../docs/'+name,import.meta.url),'utf8')
const ttl=60*60*1000
export function createApp(options){
  const sessions=new Map()
  const drop=token=>{
    sessions.get(token)?.run('forget')
    sessions.get(token)?.receive('clearInbox')
    sessions.delete(token)
  }
  const prune=()=>{for(const [token,session] of sessions)if(Date.now()-session.last>ttl)drop(token)}
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port
    const headers={'Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}
    function send(code,data,type='application/json; charset=utf-8'){
      res.writeHead(code,{'Content-Type':type,...headers})
      res.end(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data))
    }
    const deny=()=>send(403,{error:'请求无效或本页已过期，请刷新页面重新授权。'})
    try{
      if(req.headers.host!==host)return deny()
      const site=req.headers['sec-fetch-site']
      // Permit a clicked link to open a fresh, ungranted page. Keep APIs same-origin.
      const navigate=req.method==='GET'&&req.url==='/'&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document'
      if(site&&site!=='none'&&site!=='same-origin'&&!navigate)return deny()
      prune()
      if(req.method==='GET'||req.method==='HEAD'){
        const name=req.url==='/'?'index.html':req.url.slice(1)
        if(!assets.includes(name))return send(404,{error:'不存在'})
        let data=await getPage(name)
        if(name==='index.html'){
          const token=randomBytes(32).toString('hex')
          while(sessions.size>=32)drop(sessions.keys().next().value)
          sessions.set(token,{last:Date.now(),run:localProjects(options),receive:localReceive(options)})
          data=data.replace("connect-src 'none'","connect-src 'self'").replace('</head>','<meta name="agentsync-local" content="'+token+'"></head>')
        }
        return send(200,data,mime[extname(name)]+'; charset=utf-8')
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||!/^\/api\/(grant|scan|forget|read|save|inbox|clearInbox|receive|restore|restoreCodex)$/.test(req.url))return deny()
      const session=sessions.get(req.headers['x-agentsync'])
      if(!session)return deny()
      const action=req.url.slice(5)
      session.last=Date.now()
      const binary=['save','restore','restoreCodex'].includes(action)
      if(req.headers['content-type']!==(binary?'application/octet-stream':'application/json'))return deny()
      const max=binary?limits.archive:96000
      const sizeLimit=()=>send(413,{error:'请求过大。'})
      if(Number(req.headers['content-length'])>max)return sizeLimit()
      const chunks=[]
      let n=0
      for await(const chunk of req){
        if((n+=chunk.length)>max)return sizeLimit()
        chunks.push(chunk)
      }
      const body=Buffer.concat(chunks)
      if(!sessions.has(req.headers['x-agentsync']))return deny()
      const dispatch=['grant','scan','forget','read','save'].includes(action)?session.run:session.receive
      const encoded=req.headers['x-agentsync-label']
      let label
      if(action==='save'&&encoded&&encoded.length<=200){
        try{label=decodeURIComponent(encoded)}catch{}
      }
      const value=await dispatch(action,binary?body:JSON.parse(body.toString()),label)
      if(action==='restore'||action==='restoreCodex')value.entry=await session.run('addReceived',value)
      return send(200,value,Buffer.isBuffer(value)?'application/octet-stream':undefined)
    }catch(e){
      send(400,{error:e instanceof ProjectError?e.message:'本机操作失败。请检查文件权限，或改用手动选择和下载。'})
    }
  })
  const timer=setInterval(prune,60000)
  timer.unref()
  server.on('close',()=>{clearInterval(timer);for(const key of sessions.keys())drop(key)})
  return server
}
