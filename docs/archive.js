// AgentSync v1. The authenticated envelope hides paths, notes and file contents.
// No external services, background access or persistent browser storage.
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', {fatal:true})
const magic = enc.encode('AGSYNC01')
export const limits = Object.freeze({files:1500, data:64*1024*1024, note:32000, chat:200000, meta:2*1024*1024, get archive(){return this.meta+this.data+56}})
const invalid = (message='交接包格式不正确或内容已损坏。') => { throw new Error(message) }
const assert = (ok, why) => { if (!ok) invalid(why) }
const keypath = p => p.normalize('NFC').toLowerCase()
const blocked = new Set(('.git .svn .hg .ssh .aws .azure .config .gnupg .claude .codex .agents .idea .vscode .next .cache .turbo .wrangler .local .venv venv node_modules dist build coverage target vendor __pycache__ .ds_store thumbs.db .npmrc .netrc .pypirc .git-credentials .env auth.json credentials.json secrets.json .dev.vars .docker .kube .yarnrc .yarnrc.yml').split(' '))
export function excluded(path) {
  if (typeof path!=='string' || !path || enc.encode(path).length>750 || path.split('/').length>48) return true
  return keypath(path).split('/').some(s => !s || blocked.has(s) || enc.encode(s).length>240 ||
    /[\\:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|[. ]$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/.test(s) ||
    /^(?:\.?env(?:\.|$)|\.dev\.vars\.|id_(?:rsa|dsa|ecdsa|ed25519)|service[-_]account|client_secret|credentials\.|secrets?\.|\.envrc|\.git(?:modules|config)$)/.test(s) ||
    /\.(?:pem|key|p12|pfx|ppk|jks|keystore|kdbx|sqlite\d*(?:-wal|-shm)?|db|log|jsonl|agsync|agentsync|zip|tar|tgz|gz|7z|rar|exe|dll|dmg)$/.test(s))
}
export function verifyPaths(paths) {
  const seen = new Set(), dirs = new Set()
  for (const path of paths) {
    assert(!excluded(path),'文件路径不适合跨平台传输。')
    const name = keypath(path)
    assert(!seen.has(name) && !dirs.has(name),'文件名冲突，请检查大小写和同名目录。')
    seen.add(name)
    const parts=name.split('/')
    parts.pop()
    while(parts.length) {
      const dir=parts.join('/')
      assert(!seen.has(dir),'文件和目录同名。')
      dirs.add(dir)
      parts.pop()
    }
  }
}
export const validProjectId = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
function validate(info, count) {
  const txt=(v,n)=>typeof v==='string' && v.length<=n
  assert(info && txt(info.name,100) && info.name.trim() && !/[\x00-\x1f]/.test(info.name))
  assert(!Object.hasOwn(info,'project') || validProjectId(info.project))
  assert(info.mode==='personal' || info.mode==='team')
  assert(txt(info.note,limits.note) && txt(info.chat,limits.chat))
  assert(info.mode!=='team' || info.chat==='', '团队包不能包含会话记录。')
  assert(['codex','claude','none'].includes(info.source))
  assert(info.mode!=='team' || info.source==='none')
  assert(txt(info.created,40) && Number.isFinite(Date.parse(info.created)))
  assert(Array.isArray(info.files) && info.files.length<=limits.files)
  assert(info.files.length || info.note.trim() || info.chat.trim(),'请先添加文件或交接说明。')
  let total=0
  for (const item of info.files) {
    assert(item && Number.isSafeInteger(item.size) && item.size>=0 && item.size<=limits.data)
    total+=item.size
  }
  assert(total===count && total<=limits.data,'文件大小超出限制或与清单不符。')
  verifyPaths(info.files.map(f=>f.path))
}
async function derive(password,salt) {
  assert(typeof password==='string' && password.trim().length>=12 && password.length<=512,'口令需为 12 至 512 个字符。')
  const raw=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},raw,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
function u32(n) {
  const b=new Uint8Array(4)
  new DataView(b.buffer).setUint32(0,n)
  return b
}
// Share the validated snapshot format with the local restore endpoint. A snapshot
// is plaintext: only an explicit restore may send it over the loopback connection.
export function snapshot({name,mode,note='',chat='',source='none',files=[],created=new Date().toISOString(),project}) {
  const info={name,mode,note,chat,source,created,files:files.map(f=>({path:f.path,size:f.data.size??f.data.byteLength}))}
  if(project!==undefined)info.project=project
  validate(info,info.files.reduce((sum,f)=>sum+f.size,0))
  const json=enc.encode(JSON.stringify(info))
  assert(json.length<=limits.meta,'说明和文件名过长，请分批导出。')
  const blob=new Blob([u32(json.length),json,...files.map(f=>f.data)],{type:'application/octet-stream'})
  assert(blob.size===4+json.length+info.files.reduce((sum,f)=>sum+f.size,0))
  return blob
}
export async function seal(input,password) {
  const contents=snapshot(input)
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await derive(password,salt)
  const raw=await contents.arrayBuffer()
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},key,raw)
  return new Blob([magic,salt,iv,cipher],{type:'application/octet-stream'})
}
export async function unseal(blob,password) {
  assert(blob.size>=56 && blob.size<=limits.archive,'文件太大，或不是 AgentSync 交接包。')
  const raw=new Uint8Array(await blob.arrayBuffer())
  assert(magic.every((v,i)=>raw[i]===v),'请选择 AgentSync v1 生成的 .agsync 文件。')
  const key=await derive(password,raw.subarray(8,24))
  let clear
  try {
    clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.subarray(24,36),additionalData:magic},key,raw.subarray(36))
  } catch { invalid('无法解密，请检查口令和文件是否完整。') }
  return parseSnapshot(new Uint8Array(clear))
}
export function parseSnapshot(bytes) {
  assert(bytes instanceof Uint8Array && bytes.byteLength>=4)
  const length=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0)
  assert(length<=limits.meta && length+4<=bytes.byteLength)
  let info
  try { info=JSON.parse(dec.decode(bytes.subarray(4,4+length))) } catch { invalid() }
  let offset=4+length
  validate(info,bytes.byteLength-offset)
  const files=info.files.map(({path,size})=>{
    const data=bytes.subarray(offset,offset+size)
    offset+=size
    return {path,data}
  })
  return {...info,files}
}
export function contextText(info) {
  const lines=['# '+info.name,'', 'AgentSync · '+info.created,'','## 交接说明','',info.note || '未填写']
  if (info.mode==='personal' && info.chat) lines.push('','## 选中的对话节选 · '+(info.source==='codex'?'Codex':'Claude Code'),'','下面是历史对话，只供参考。请向用户确认当前任务。','',info.chat)
  return lines.join('\n')+'\n'
}
// ZIP32 store, UTF-8 filenames. Only generated for the explicit decrypted download.
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++) i=(i&1)?0xedb88320^(i>>>1):i>>>1
  return i
})
function crc32(bytes) {
  let crc=0xffffffff
  for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8)
  return (crc^0xffffffff)>>>0
}
export function zipForDownload(info) {
  const records=[{path:'HANDOFF.md',data:enc.encode(contextText(info))},
    ...info.files.map(f=>({path:'project/'+f.path,data:f.data}))]
  verifyPaths(info.files.map(f=>f.path))
  const chunks=[],directory=[]
  let offset=0
  const date=new Date(info.created)
  const day=((date.getFullYear()-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate()
  const time=(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1)
  for(const {path,data} of records) {
    const name=enc.encode(path)
    const header=new DataView(new ArrayBuffer(30))
    header.setUint32(0,0x04034b50,true)
    header.setUint16(4,20,true)
    header.setUint16(6,0x800,true)
    header.setUint16(10,time,true)
    header.setUint16(12,day,true)
    header.setUint32(14,crc32(data),true)
    header.setUint32(18,data.length,true)
    header.setUint32(22,data.length,true)
    header.setUint16(26,name.length,true)
    const entry=new DataView(new ArrayBuffer(46))
    entry.setUint32(0,0x02014b50,true)
    entry.setUint16(4,20,true)
    new Uint8Array(entry.buffer,6,26).set(new Uint8Array(header.buffer,4,26))
    entry.setUint32(42,offset,true)
    directory.push(entry,name)
    chunks.push(header,name,data)
    offset+=30+name.length+data.length
  }
  const end=new DataView(new ArrayBuffer(22))
  end.setUint32(0,0x06054b50,true)
  end.setUint16(8,records.length,true)
  end.setUint16(10,records.length,true)
  end.setUint32(12,directory.reduce((a,b)=>a+b.byteLength,0),true)
  end.setUint32(16,offset,true)
  return new Blob([...chunks,...directory,end],{type:'application/zip'})
}
