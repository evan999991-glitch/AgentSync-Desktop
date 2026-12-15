import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createHash } from 'node:crypto'
import { contextText, limits, parseSnapshot } from '../docs/archive.js'
import { ProjectError, safeDir, checkCandidate, checkedChunks, readChecked, findDrive, cleanDirectory, catalogHasRoot } from './projects.mjs'
import { normalized, withLinks, sha256, reservedPath, atomicWrite, folderName, localTimestamp, ensureDirectory } from './projects.mjs'
import { registerProject } from './codex.mjs'

export const packPattern=/^AgentSync-(?:(?:\d{4}-\d{2}-\d{2}|personal|team)-[0-9a-f-]{8,40}|[\p{L}\p{M}\p{N} ._()+#-]{1,40}-\d{8}-\d{4}-[0-9a-f]{8})\.agsync$/iu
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

async function newFolder(home,kind,safe){
  if(!await safeDir(home))throw new ProjectError('主目录无法验证，请使用 ZIP。')
  const base=path.join(home,'AgentSync')
  await ensureDirectory(base)
  const parent=path.join(base,kind)
  await ensureDirectory(parent)
  for(let i=1;i<=1000;i++){
    const root=path.join(parent,i===1?safe:safe+' ('+i+')')
    try{
      await fs.mkdir(root,{mode:0o700})
      return root
    }catch(e){if(e.code!=='EEXIST')throw e}
  }
  throw new ProjectError('同名目录过多，请改用 ZIP。')
}

const handoff='.agentsync/HANDOFF.md'
const unsafe=()=>{throw new ProjectError('目标路径包含链接、目录冲突或已变更，已停止写入。')}
async function exists(file){
  try{await fs.lstat(file);return true}catch(e){if(e.code==='ENOENT')return false;throw e}
}

// Only ENOENT means missing. Never follow an intermediate link even if the
// leaf doesn't exist. Check the sidecar and removals just like incoming files.
async function target(root,relative){
  let dir=root
  if(!await safeDir(dir))unsafe()
  for(const part of relative.split('/').slice(0,-1)){
    dir=path.join(dir,part)
    if(!await exists(dir))return null
    if(!await safeDir(dir))unsafe()
  }
  if(!await exists(path.join(root,relative)))return null
  const file=await checkCandidate(root,relative)
  if(!file)unsafe()
  return file
}
async function checkCurrent(root,{relative,prior}){
  const now=await target(root,relative)
  if(!prior||!now){if(prior!==now)unsafe();return}
  if(now.dev!==prior.dev||now.ino!==prior.ino||now.mtime!==prior.mtime||now.size!==prior.size)unsafe()
}
async function destination(root,relative,created){
  let dir=root
  if(!await safeDir(dir))unsafe()
  for(const part of relative.split('/').slice(0,-1)){
    dir=path.join(dir,part)
    if(await ensureDirectory(dir))created?.push(dir)
  }
  return path.join(root,relative)
}
async function fileHash(file){
  const hash=createHash('sha256')
  for await(const chunk of checkedChunks(file))hash.update(chunk)
  return hash.digest('hex')
}

async function planUpdate(link,info,manifest,counts){
  const {root}=link
  const previous=new Map(Object.entries(link.manifest).map(([p,h])=>[normalized(p),h]))
  const incoming=new Set(info.files.map(f=>normalized(f.path)))
  const liveFiles=new Set()
  const identity=(p,file)=>file.dev+':'+file.ino+':'+p.normalize('NFC').toLowerCase()
  const writes=[],removals=[]
  for(const {path:relative,data} of info.files){
    const prior=await target(root,relative)
    if(!prior)counts.added++
    else{
      if(prior.ino)liveFiles.add(identity(relative,prior))
      const hash=await fileHash(prior)
      if(hash===manifest[relative]){counts.unchanged++;continue}
      if(hash!==previous.get(normalized(relative)))counts.localEdits++
      counts.changed++
    }
    writes.push({relative,prior,data})
  }
  for(const relative of Object.keys(link.manifest)){
    if(incoming.has(normalized(relative)))continue
    const prior=await target(root,relative)
    // A case or Unicode spelling change can still resolve to the very same
    // file on a case-insensitive volume. Never subsequently remove it.
    if(!prior||liveFiles.has(identity(relative,prior)))continue
    if(await fileHash(prior)!==link.manifest[relative])counts.localEdits++
    counts.removed++
    removals.push({relative,prior})
  }
  const prior=await target(root,handoff)
  const sidecar={relative:handoff,prior,data:contextText(info)}
  // The generated handoff isn't a project file. Keep its previous bytes only
  // until the registry commit, in case that final step fails.
  if(prior)sidecar.original=await readChecked(prior)
  return [...writes,...removals,sidecar]
}

async function applyPlan(home,link,plan,result,commit){
  const {root,updated}=result
  const applied=[],created=[]
  try{
    if(result.changed||result.removed){
      result.backup=await newFolder(home,'Backups',folderName(link.name)+' '+localTimestamp())
      for(const item of plan){
        if(!item.prior||item.relative===handoff)continue
        const copy=await destination(result.backup,item.relative)
        await fs.writeFile(copy,checkedChunks(item.prior),{flag:'wx',mode:0o600})
      }
    }
    for(const item of plan){
      const {relative,prior,data}=item
      if(data===undefined){
        await checkCurrent(root,item)
        await fs.unlink(prior.full)
      }else{
        const file=await destination(root,relative,created)
        await atomicWrite(file,data,prior?.mode,()=>checkCurrent(root,item))
      }
      applied.push(item)
    }
    await commit()
    return result
  }catch{
    // Undo only completed operations. Never recursively remove a project or a
    // user-created directory, even if another process has written there.
    let recovered=true
    for(const {relative,prior,original} of applied.reverse()){
      try{
        const current=await target(root,relative)
        if(!prior){
          if(current)await fs.unlink(current.full)
        }else{
          const bytes=original??checkedChunks(await target(result.backup,relative))
          await atomicWrite(prior.full,bytes,prior.mode)
        }
      }catch{recovered=false}
    }
    for(const dir of created.reverse())if(await safeDir(dir).catch(()=>false))await fs.rmdir(dir).catch(()=>{})
    if(!updated){
      if(await safeDir(root).catch(()=>false))await fs.rmdir(root).catch(()=>{})
      throw new ProjectError('本机写入失败。请检查空间和路径长度，或使用 ZIP。')
    }
    if(!recovered)throw new ProjectError('更新失败，未能完全恢复原文件。请检查权限及 AgentSync 备份。')
    throw new ProjectError('更新失败，已恢复原文件。请检查空间和文件权限。')
  }
}

async function restoreFiles(home,codexHome,body){
  let info
  try{info=parseSnapshot(body)}catch{throw new ProjectError('文件清单或数据校验失败，未写入项目。')}
  if(info.files.some(f=>reservedPath(f.path)))throw new ProjectError('交接目录重名，请使用 ZIP 恢复。')
  async function restore(links,save){
    const link=links.find(l=>l.id===info.project)
    const existing=link&&cleanDirectory(link.root,home,codexHome)
    const updated=Boolean(existing&&await safeDir(existing).catch(()=>false))
    if(updated&&link.lastIncoming&&Date.parse(info.created)<=Date.parse(link.lastIncoming))
      throw new ProjectError('这个交接包不比本机上次收到的新，已停止，没有改动任何文件。')
    const manifest=info.project&&Object.fromEntries(info.files.map(f=>[f.path,sha256(f.data)]))
    const root=updated?existing:await newFolder(home,'Projects',folderName(info.name))
    const result={root,registered:false,updated,added:0,changed:0,removed:0,unchanged:0,localEdits:0,backup:null}
    let plan
    if(updated){
      try{plan=await planUpdate(link,info,manifest,result)}
      catch(e){if(e instanceof ProjectError)throw e;unsafe()}
    }else{
      result.added=info.files.length
      plan=info.files.map(f=>({relative:f.path,data:f.data,prior:null}))
      plan.push({relative:handoff,data:contextText(info),prior:null})
    }
    return applyPlan(home,link,plan,result,async()=>{
      if(info.project)await save({id:info.project,root,name:updated?link.name:info.name,manifest,lastIncoming:info.created})
    })
  }
  return info.project?withLinks(home,restore):restore([])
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
        const result=await restoreFiles(home,codexHome,payload)
        if(action==='restoreCodex'){
          const {root}=result
          result.registered=await catalogHasRoot(codexHome,root).catch(()=>false)
          if(!result.registered){
            try{result.registered=await register({root,catalog:codexHome,tempRoot})===true}catch{}
          }
        }
        return result
      }finally{writing=false}
    }
    throw new ProjectError('未知操作。')
  }
}
