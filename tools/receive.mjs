import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { excluded, contextText, limits, parseSnapshot } from '../docs/archive.js'
import { ProjectError, safeDir, checkCandidate, readChecked, findDrive } from './projects.mjs'
import { registerProject } from './codex.mjs'

const packPattern=/^AgentSync-(?:\d{4}-\d{2}-\d{2}|personal)-[0-9a-f-]{8,40}\.agsync$/i
async function scanInbox(drive){
  if(!drive||!await safeDir(drive))throw new ProjectError('未识别到唯一的 Google Drive 目录。可直接选择交接包。')
  let dir=drive
  for(const part of ['AgentSync','Personal']){
    dir=path.join(dir,part)
    if(!await safeDir(dir))return []
  }
  const matches=[]
  const directory=await fs.opendir(dir)
  for await(const entry of directory){
    if(!entry.isFile()||!packPattern.test(entry.name))continue
    const file=await checkCandidate(dir,entry.name).catch(()=>null)
    if(!file||file.size<56||file.size>limits.archive)continue
    matches.push({id:randomUUID(),filename:entry.name,...file})
    if(matches.length===1000)break
  }
  return matches.sort((a,b)=>b.mtime-a.mtime)
}

function folderName(name){
  const clean=Array.from(name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ._()+#-]/gu,' ')).slice(0,60).join('').replace(/^[. ]+|[. ]+$/g,'')
  return !clean||excluded(clean)?'Project':clean
}
async function ensureDirectory(dir){
  try{await fs.mkdir(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  if(!await safeDir(dir))throw new ProjectError('保存目录无效或包含链接，请改用 ZIP。')
}
async function newFolder(home,name){
  if(!await safeDir(home))throw new ProjectError('主目录无法验证，请使用 ZIP。')
  const base=path.join(home,'AgentSync')
  await ensureDirectory(base)
  const parent=path.join(base,'Projects')
  await ensureDirectory(parent)
  const safe=folderName(name)
  for(let i=1;i<=1000;i++){
    const root=path.join(parent,i===1?safe:safe+' ('+i+')')
    try{
      await fs.mkdir(root,{mode:0o700})
      return root
    }catch(e){if(e.code!=='EEXIST')throw e}
  }
  throw new ProjectError('同名目录过多，请改用 ZIP。')
}

// No absolute destinations, shell commands, symlinks or overwrites from the package.
// Reserve the sidecar for handoff text, keeping it out of future project exports.
async function restoreFiles(home,body){
  let info
  try{info=parseSnapshot(body)}catch{throw new ProjectError('文件清单或数据校验失败，未写入项目。')}
  if(info.files.some(f=>/^\.agentsync(?:\/|$)/i.test(f.path)))throw new ProjectError('交接目录重名，请使用 ZIP 恢复。')
  const root=await newFolder(home,info.name)
  const written=[],dirs=new Set()
  try{
    for(const {path:relative,data} of [...info.files,{path:'.agentsync/HANDOFF.md',data:contextText(info)}]){
      let dir=root
      const parts=relative.split('/')
      const leaf=parts.pop()
      for(const part of parts){
        dir=path.join(dir,part)
        if(!dirs.has(dir)){
          await ensureDirectory(dir)
          dirs.add(dir)
        }
      }
      if(!await safeDir(dir))throw new ProjectError('目标目录已变更，已停止写入。')
      const file=path.join(dir,leaf)
      const handle=await fs.open(file,'wx',0o600)
      written.push(file)
      try{await handle.writeFile(data)}finally{await handle.close()}
    }
    return root
  }catch{
    // Only undo this import's creations. Never remove unrelated directory contents.
    for(const file of written)if(await safeDir(path.dirname(file)).catch(()=>false))await fs.unlink(file).catch(()=>{})
    for(const dir of [...dirs].reverse())if(await safeDir(dir).catch(()=>false))await fs.rmdir(dir).catch(()=>{})
    await fs.rmdir(root).catch(()=>{})
    throw new ProjectError('本机写入失败。请检查空间和路径长度，或使用 ZIP。')
  }
}

export function localReceive({home=os.homedir(),codexHome=path.join(home,'.codex'),driveLookup=findDrive,
  register=registerProject,tempRoot}={}){
  let inbox=new Map(),generation=0,writing=false
  return async function receive(action,payload){
    if(action==='clearInbox'||action==='inbox'){
      const stamp=++generation
      inbox.clear()
      if(action==='clearInbox')return {ok:true}
      const rows=await scanInbox(await driveLookup(home))
      if(stamp!==generation)throw new ProjectError('列表已关闭。')
      inbox=new Map(rows.map(f=>[f.id,f]))
      return {items:rows.map(({id,filename,mtime,size})=>({id,filename,mtime,size}))}
    }
    if(action==='receive'){
      const file=inbox.get(payload?.id)
      if(!file)throw new ProjectError('请重新查找交接包。')
      const data=await readChecked(file)
      if(!inbox.has(file.id))throw new ProjectError('列表已关闭。')
      return data
    }
    if((action==='restore'||action==='restoreCodex')&&Buffer.isBuffer(payload)){
      if(writing)throw new ProjectError('项目正在保存，请稍候。')
      writing=true
      try{
        const root=await restoreFiles(home,payload)
        let registered=false
        if(action==='restoreCodex'){
          try{registered=await register({root,catalog:codexHome,tempRoot})===true}catch{}
        }
        return {root,registered}
      }finally{writing=false}
    }
    throw new ProjectError('未知操作。')
  }
}
