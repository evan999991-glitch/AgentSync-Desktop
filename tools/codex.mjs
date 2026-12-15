// Only the desktop app's own executable may communicate with its project catalog.
// Never launch a thread, submit a prompt, edit the database or mark a folder trusted.
import { execFile } from 'node:child_process'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { safeDir, dbFile } from './projects.mjs'

export async function desktopBinary(){
  if(process.platform==='win32'){
    const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const cmd='[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'
    const dir=await new Promise(resolve=>execFile(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',cmd],
      {timeout:6000,windowsHide:true},(err,stdout)=>resolve(err?'':stdout.trim())))
    if(!/^[A-Z]:\\Program Files\\WindowsApps\\OpenAI\.Codex_[^\\\r\n]+__2p2nqsd0c76g0$/i.test(dir))return
    const binary=path.join(dir,'app','resources','codex.exe')
    if((await fs.lstat(binary).catch(()=>null))?.isFile())return binary
  }else if(process.platform==='darwin'){
    for(const name of ['Codex','ChatGPT']){
      const binary='/Applications/'+name+'.app/Contents/Resources/codex'
      if((await fs.lstat(binary).catch(()=>null))?.isFile())return binary
    }
  }
}

// Keep the subprocess separate from any signed-in account and from the imported
// project's config. Only the SQLite location is shared with the desktop app.
export async function createCodexProject({binary,catalog,root,tempRoot=os.tmpdir()}){
  const scratch=await fs.mkdtemp(path.join(tempRoot,'agentsync-'))
  const env={USERPROFILE:scratch,HOME:scratch,LOCALAPPDATA:scratch,APPDATA:scratch,
    TEMP:scratch,TMP:scratch,TMPDIR:scratch,CODEX_HOME:scratch,
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  if(process.platform==='win32'){
    env.SystemRoot=process.env.SystemRoot||'C:\\Windows'
    env.PATH=path.join(env.SystemRoot,'System32')
  }else env.PATH='/usr/bin:/bin'
  const args=['app-server','--stdio','-c','sqlite_home='+JSON.stringify(catalog),
    '-c','cli_auth_credentials_store="ephemeral"','-c','analytics.enabled=false','-c','check_for_update_on_startup=false']
  const name=path.basename(root)
  try{
    return await new Promise(resolve=>{
      const child=spawn(binary,args,{env,cwd:scratch,windowsHide:true,stdio:['pipe','pipe','ignore']})
      let verified=false,projectId,finished=false
      const timer=setTimeout(()=>child.kill(),12000)
      child.on('error',()=>{clearTimeout(timer);resolve(false)})
      child.on('close',()=>{clearTimeout(timer);resolve(verified)})
      child.stdin.on('error',()=>child.kill())
      const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n')
      const stop=()=>{finished=true;child.stdin.end()}
      const lines=createInterface({input:child.stdout})
      lines.on('line',line=>{
        if(finished)return
        try{
          const {id,error,result}=JSON.parse(line)
          if(error)return stop()
          if(id===1){
            send('initialized',{})
            send('project/create',{idempotencyKey:randomUUID(),name,roots:[{path:root}]},2)
          }else if(id===2){
            projectId=result.project.id
            if(!projectId)return stop()
            send('project/read',{projectId},3)
          }else if(id===3){
            const project=result.project
            verified=project.id===projectId&&project.name===name&&project.roots.length===1&&
              path.relative(project.roots[0].path,root)===''
            stop()
          }
        }catch{stop()}
      })
      send('initialize',{clientInfo:{name:'agentsync',version:'0.3.1'},capabilities:{experimentalApi:true}},1)
    })
  }finally{
    await fs.rm(scratch,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
  }
}

export async function registerProject({catalog,root,tempRoot}){
  // Don't initialize a new desktop profile on a computer that has never used Codex.
  if(!await safeDir(catalog)||!await safeDir(root))return false
  const file=await dbFile(catalog)
  if(!file||(await fs.lstat(file)).nlink!==1)return false
  const binary=await desktopBinary()
  if(!binary)return false
  if(!await createCodexProject({binary,catalog,root,tempRoot}))return false
  // A managed configuration may override sqlite_home. Only report success if
  // the same catalog used by discovery also contains the new project.
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false})
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;')
    const row=db.prepare('SELECT 1 AS found FROM projects p JOIN project_roots r ON r.project_id=p.id WHERE p.name=? AND r.path=? LIMIT 1').get(path.basename(root),root)
    return row?.found===1
  }finally{db.close()}
}
