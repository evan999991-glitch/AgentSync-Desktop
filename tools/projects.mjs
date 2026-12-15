// Local-only adapter for the desktop preview. Never accept a filesystem path from the browser.
import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { excluded, limits, verifyPaths } from '../docs/archive.js'

const exec = promisify(execFile)
export class ProjectError extends Error {}
const fail = reason => { throw new ProjectError(reason) }
const normalized = value => process.platform==='win32' ? value.toLowerCase() : value
const isUnder = (root,dir) => {
  const r=path.relative(root,dir)
  return r!=='' && r!=='..' && !r.startsWith('..'+path.sep) && !path.isAbsolute(r)
}
const samePath = (a,b) => normalized(path.resolve(a))===normalized(path.resolve(b))
const getStat = p=>fs.lstat(p).catch(()=>null)
export const safeDir = async p=>{
  const st=await getStat(p)
  return Boolean(st?.isDirectory()&&!st.isSymbolicLink()&&samePath(await fs.realpath(p),p))
}
function cleanDirectory(value,home,codexHome){
  if(typeof value!=='string')return
  const raw=value.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'')
  if(!path.isAbsolute(raw)||/^(?:\\\\|\/\/)/.test(raw)||/[\x00-\x1f]/.test(raw))return
  const full=path.resolve(raw)
  if([home,codexHome,path.parse(full).root,path.dirname(home),os.tmpdir(),...['Desktop','Documents','Downloads','Library','AppData','Pictures','OneDrive'].map(n=>path.join(home,n))].some(p=>samePath(full,p)))return
  if(isUnder(codexHome,full)||isUnder(full,codexHome)||isUnder(full,home))return
  const rel=full.slice(path.parse(full).root.length)
  if(/^(windows|program files(?: \(x86\))?|programdata|system|usr|etc|private|bin|opt|var|applications)([\\/]|$)/i.test(rel))return
  if(rel.split(path.sep).some(x=>/^(?:\.(?:ssh|claude|codex|gnupg|aws|azure|config|git|kube|docker)|codex-accounts|node_modules)$/i.test(x)))return
  if(skipNative(path.basename(full)))return
  return full
}
async function readSmall(filename,n){
  const st=await getStat(filename)
  if(!st?.isFile()||st.isSymbolicLink()||st.size>n)return ''
  return fs.readFile(filename,'utf8').catch(()=>'')
}
function withCatalog(filename,fn){
  let db
  try {
    db=new DatabaseSync(filename,{readOnly:true,allowExtension:false})
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;')
    return fn(db)
  }catch{return []}
  finally{db?.close()}
}
export async function dbFile(base){
  const names=await fs.readdir(base).catch(()=>[])
  const files=names.filter(n=>/^state_\d+\.sqlite$/.test(n)).sort((a,b)=>Number(b.slice(6,-7))-Number(a.slice(6,-7)))
  if(!files.length)return
  const p=path.join(base,files[0])
  if((await getStat(p))?.isFile())return p
}
export async function discover(home,codexHome){
  const map=new Map()
  function add(value,label,kind) {
    const root=cleanDirectory(value,home,codexHome)
    if(!root||map.has(normalized(root))||map.size>=400)return
    const name=(typeof label==='string' && label.trim()||path.basename(root)).slice(0,100)
    map.set(normalized(root),{id:randomUUID(),root,name,kind})
  }
  const db=await dbFile(codexHome)
  if(db) {
    const rows=withCatalog(db,conn=>conn.prepare('SELECT projects.name, project_roots.path FROM projects JOIN project_roots ON projects.id=project_roots.project_id ORDER BY projects.position, project_roots.position LIMIT 400').all())
    for(const row of rows)add(row.path,row.name,'sidebar')
  }
  if(!map.size){
    try{
      const state=JSON.parse(await readSmall(path.join(codexHome,'.codex-global-state.json'),12*1024*1024))
      for(const project of Object.values(state['local-projects']||{})){
        if(project.hostId&&project.hostId!=='local')continue
        if(Array.isArray(project.rootPaths))for(const p of project.rootPaths)add(p,project.name,'sidebar')
      }
      if(Array.isArray(state['electron-saved-workspace-roots']))for(const p of state['electron-saved-workspace-roots'])add(p,null,'sidebar')
    }catch{}
  }
  // Keep local-only restores discoverable even without the desktop integration.
  const received=path.join(home,'AgentSync','Projects')
  if(await safeDir(received).catch(()=>false)){
    const children=await fs.readdir(received,{withFileTypes:true}).catch(()=>[])
    for(const child of children){
      if(map.size>=400)break
      if(!child.isDirectory()||child.isSymbolicLink())continue
      const root=path.join(received,child.name)
      const marker=path.join(root,'.agentsync')
      if(await safeDir(marker).catch(()=>false)&&(await getStat(path.join(marker,'HANDOFF.md')))?.isFile())add(root,null,'received')
    }
  }
  // Only project table headers are relevant. Never pass config values to the frontend.
  const config=await readSmall(path.join(codexHome,'config.toml'),4*1024*1024)
  for(const line of config.split(/\r?\n/)){
    const m=/^\s*\[projects\.("(?:[^"\\]|\\.)*"|'[^']*')\]\s*(?:#.*)?$/.exec(line)
    if(m)try{add(m[1][0]==="'"?m[1].slice(1,-1):JSON.parse(m[1]),null,'known')}catch{}
  }
  return [...map.values()]
}
export async function findDrive(home){
  const candidates=[]
  if(process.platform==='win32'){
    for(const drive of ['G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z','D','E','F']){
      for(const dir of ['我的云端硬盘','My Drive'])candidates.push(drive+':\\'+dir)
    }
  }else if(process.platform==='darwin'){
    const cloud=path.join(home,'Library','CloudStorage')
    for(const name of await fs.readdir(cloud).catch(()=>[])){
      if(/^GoogleDrive-/i.test(name))for(const drive of ['My Drive','我的云端硬盘'])candidates.push(path.join(cloud,name,drive))
    }
  }
  const found=[]
  for(const p of candidates)if(await safeDir(p).catch(()=>false))found.push(p)
  return found.length===1?found[0]:null
}
export async function checkCandidate(root,relative){
  const full=path.resolve(root,relative)
  if(!isUnder(root,full))fail('文件路径无效。')
  const s=await getStat(full)
  if(!s?.isFile()||s.isSymbolicLink()||s.nlink!==1||!samePath(full,await fs.realpath(full)))return null
  return {full,dev:s.dev,ino:s.ino,mtime:s.mtimeMs,size:s.size}
}
export async function readChecked(file){
  const s=await getStat(file.full)
  const unchanged=st=>st?.isFile()&&st.nlink===1&&st.dev===file.dev&&st.ino===file.ino&&st.size===file.size&&st.mtimeMs===file.mtime
  const changed='文件已变更或不可读，请重新选择项目。'
  if(!unchanged(s)||!samePath(await fs.realpath(file.full),file.full))fail(changed)
  const handle=await fs.open(file.full,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
  try{
    if(!unchanged(await handle.stat()))fail(changed)
    const bytes=Buffer.alloc(file.size)
    let offset=0
    while(offset<bytes.length){
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset)
      if(!bytesRead)fail(changed)
      offset+=bytesRead
    }
    if(!unchanged(await handle.stat()))fail(changed)
    return bytes
  }finally{await handle.close()}
}
const skipNative=p=>excluded(p)||p.split('/').some(s=>/^(?:\.|cache$|temp$|venv$|__pycache__$|\.?secrets?$|\.?credentials?$)/i.test(s))||/\.(?:ndjson|bak|backup|dmp|p8|der|crt|asc|gpg|kdb|jwe|ovpn|mobileprovision|token|session|cookie|url|lnk)$/i.test(p)||/(^|\/)(?:tokens?|cookies?|service[-_]?account.*|passwords?|api[-_]?key|login|auth|secret[-_]?key)(?:\..*)?$/i.test(p)
async function scanProject(project,current){
  const root=project.root
  if(!await safeDir(root))fail('目录不存在或是链接，请改用手动选择。')
  const entries=new Map()
  let skipped=0,visited=0
  const checkCount=()=>{
    if(!current())fail('授权或项目已更改。')
    if(++visited>25000||entries.size>=6000)fail('该项目过大，请手动选择一个子目录。')
  }
  async function include(rel){
    if(skipNative(rel)){skipped++;return}
    const info=await checkCandidate(root,rel)
    if(!info||info.size>limits.data){skipped++;return}
    const id=randomUUID()
    entries.set(id,{...info,path:rel,id})
  }
  async function scan(dir){
    // Respect .gitignore at each repository boundary. Do not run any project build scripts.
    if(await getStat(path.join(dir,'.git'))){
      let output
      try {
        const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
        const opts={cwd:os.homedir(),encoding:'utf8',windowsHide:true,timeout:12000,maxBuffer:4*1024*1024,env:{...env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'}}
        output=(await exec('git',['--no-optional-locks','-C',dir,'-c','core.fsmonitor=false','ls-files','--cached','--others','--exclude-standard','-z'],opts)).stdout
      } catch {fail('Git 清单不可用，请安装 Git 或改用手动选择。')}
      const prefix=path.relative(root,dir).split(path.sep).join('/')
      for(const nm of new Set(output.split('\0'))){
        if(!nm)continue
        checkCount()
        await include(prefix?prefix+'/'+nm:nm)
      }
      return
    }
    if(await getStat(path.join(dir,'.gitignore')))fail('这个普通文件夹含 .gitignore 但没有仓库信息，请手动选择要分享的文件。')
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      checkCount()
      const full=path.join(dir,entry.name)
      const rel=path.relative(root,full).split(path.sep).join('/')
      if(entry.isSymbolicLink()||skipNative(rel)){skipped++;continue}
      if(entry.isDirectory()&&await safeDir(full))await scan(full)
      else if(entry.isFile())await include(rel)
      else skipped++
    }
  }
  await scan(root)
  const items=[...entries.values()].map(({id,path,size})=>({id,path,size}))
  if(!items.length)fail('此项目没有适合交接的普通文件，可改用手动选择。')
  try{verifyPaths(items.map(f=>f.path))}catch{fail('项目内有冲突或不支持的路径，请手动选择文件。')}
  return {entries,items,skipped}
}
async function writePack(root,buf){
  if(!root||!await safeDir(root)||buf.length<56||buf.length>limits.archive||buf.toString('ascii',0,8)!=='AGSYNC01')fail('无法保存，改用下载即可。')
  let dir=root
  for(const part of ['AgentSync','Personal']){
    dir=path.join(dir,part)
    await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
    if(!await safeDir(dir))fail('目标目录不可用，请改用下载。')
  }
  const out=path.join(dir,'AgentSync-'+new Date().toISOString().slice(0,10)+'-'+randomUUID()+'.agsync')
  await fs.writeFile(out,buf,{flag:'wx',mode:0o600})
  return out
}

// A launching IDE may export its own isolated account home. Use the desktop catalog.
export function localProjects({home=os.homedir(),codexHome=path.join(home,'.codex'),driveLookup=findDrive}={}){
  let projects=[],drive=null,selection=null,revision=0,granted=false
  function reset(){revision++;projects=[];drive=null;selection=null;granted=false}
  return async function dispatch(action,payload){
    // Internal only. The HTTP router never accepts an addReceived action or a path.
    if(action==='addReceived'&&granted){
      const entry={id:randomUUID(),root:payload.root,name:path.basename(payload.root),kind:payload.registered?'sidebar':'received'}
      projects.unshift(entry)
      return entry
    }
    if(action==='addReceived')return
    if(action==='forget'){reset();return {ok:true}}
    if(action==='grant'){
      reset()
      const rev=revision
      const list=await discover(home,codexHome)
      const location=await driveLookup(home)
      if(revision!==rev)fail('授权已更改。')
      drive=location
      projects=list
      granted=true
      return {projects,drive:drive?path.join(drive,'AgentSync','Personal'):null}
    }
    if(action==='scan'){
      const project=projects.find(p=>p.id===payload?.id)
      if(!project)fail('请先授权并选择项目。')
      const rev=++revision
      selection=null
      const result=await scanProject(project,()=>rev===revision)
      if(rev!==revision)fail('请重新选择项目。')
      selection=result.entries
      return {items:result.items,skipped:result.skipped}
    }
    if(action==='read'){
      const ids=payload?.ids
      if(!selection||!Array.isArray(ids)||!ids.length||ids.length>limits.files||new Set(ids).size!==ids.length)fail('文件清单无效，请重新选择。')
      const rows=ids.map(id=>selection.get(id))
      if(rows.some(f=>!f)||rows.reduce((n,f)=>n+f.size,0)>limits.data)fail('文件清单失效或容量超出限制。')
      const rev=revision,parts=[]
      for(const row of rows){
        parts.push(await readChecked(row))
        if(rev!==revision)fail('授权已更改。')
      }
      return Buffer.concat(parts)
    }
    if(action==='save'&&drive&&selection&&Buffer.isBuffer(payload))return {location:await writePack(drive,payload)}
    fail('操作未获授权。')
  }
}
