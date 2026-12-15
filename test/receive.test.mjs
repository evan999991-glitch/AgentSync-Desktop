import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {seal,unseal,snapshot,limits} from '../docs/archive.js'
import {createApp} from '../tools/server.mjs'
import {localProjects,ProjectError} from '../tools/projects.mjs'
import {localReceive,packPattern} from '../tools/receive.mjs'

const password='synthetic handoff fixture'
const demo={name:'天气 Demo',mode:'personal',note:'Synthetic note',chat:'Personal transcript',source:'codex',
  files:[{path:'空/empty.txt',data:new Blob()},{path:'img/data.bin',data:new Blob([Uint8Array.of(0,9,255)])},
    {path:'HANDOFF.md',data:new Blob(['original README'])}]}
const encode=async input=>Buffer.from(await snapshot(input).arrayBuffer())
const exampleName='AgentSync-2026-09-07-58ee0a41-776b-4f6b-88bb-dfe9dc05b0dc.agsync'
async function homes(t){
  await fs.mkdir('dist',{recursive:true})
  const base=await fs.mkdtemp(path.resolve('dist/receive-'))
  t.after(()=>fs.rm(base,{recursive:true,force:true}))
  const a=path.join(base,'A'),b=path.join(base,'B'),drive=path.join(base,'Fake Drive')
  for(const p of [a,b,drive])await fs.mkdir(p)
  const dir=path.join(drive,'AgentSync','Personal')
  return {a,b,drive,dir,options:{home:b,driveLookup:()=>drive,tempRoot:base,register:async()=>false}}
}
async function client(t,options){
  const server=createApp(options)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  const html=await (await fetch(origin)).text()
  const token=html.match(/name="agentsync-local" content="([a-f0-9]+)"/)[1]
  return (action,body={},override={})=>{
    const binary=body instanceof Blob||Buffer.isBuffer(body)
    return fetch(origin+'/api/'+action,{method:'POST',body:binary?body:JSON.stringify(body),
      headers:{origin,'X-AgentSync':token,'Content-Type':binary?'application/octet-stream':'application/json',...override}})
  }
}

test('two homes, selective send, explicit inbox, decrypt, one-click restore and re-discovery',async t=>{
  const {a,b,options,dir}=await homes(t)
  const source=path.join(a,'Source')
  await fs.mkdir(path.join(a,'.codex'));await fs.mkdir(source)
  await fs.writeFile(path.join(a,'.codex','config.toml'),'[projects.'+JSON.stringify(source)+']')
  await fs.writeFile(path.join(source,'selected.js'),'hello')
  await fs.writeFile(path.join(source,'other.js'),'excluded by user')
  const send=await client(t,{...options,home:a})
  const {projects}=await (await send('grant')).json()
  const {items}=await (await send('scan',{id:projects[0].id})).json()
  const file=items.find(f=>f.path==='selected.js')
  const data=await (await send('read',{ids:[file.id]})).blob()
  const blob=await seal({...demo,files:[{path:file.path,data}]},password)
  const {location}=await (await send('save',blob)).json()
  assert.equal(path.dirname(location),dir)
  let calls=0
  const receive=await client(t,{...options,register:async({root,catalog})=>{
    calls++
    assert.equal(catalog,path.join(b,'.codex'))
    assert.equal(await fs.readFile(path.join(root,'selected.js'),'utf8'),'hello')
    return true
  }})
  assert.equal((await receive('receive',{id:location})).status,400)
  const listing=await (await receive('inbox')).json()
  assert.equal(listing.items.length,1)
  const row=listing.items[0]
  assert.deepEqual(Object.keys(row).sort(),['filename','id','mtime','size'])
  assert.equal(row.filename,path.basename(location))
  assert.ok(!JSON.stringify(row).includes(demo.name))
  assert.equal((await send('receive',{id:row.id})).status,400)
  const remote=await (await receive('receive',{id:row.id})).blob()
  assert.deepEqual(await remote.arrayBuffer(),await blob.arrayBuffer())
  await assert.rejects(unseal(remote,password+'x'))
  const result=await unseal(remote,password)
  assert.deepEqual(await fs.readdir(b),[])
  assert.equal(calls,0)
  assert.equal((await receive('grant')).status,200)
  const {root,registered,entry}=await (await receive('restoreCodex',snapshot(result))).json()
  assert.equal(root,path.join(b,'AgentSync','Projects',demo.name))
  assert.equal(calls,1)
  assert.equal(registered,true)
  assert.equal(entry.kind,'sidebar')
  assert.deepEqual((await fs.readdir(root)).sort(),['.agentsync','selected.js'])
  assert.match(await fs.readFile(path.join(root,'.agentsync','HANDOFF.md'),'utf8'),/Personal transcript/)
  const again=await (await receive('scan',{id:entry.id})).json()
  assert.deepEqual(again.items.map(f=>f.path),['selected.js'])
  await receive('clearInbox')
  assert.equal((await receive('receive',{id:row.id})).status,400)
  assert.equal((await receive('addReceived',{root:source})).status,403)
})

test('mixed binary and empty files restore intact, handoff kept separate, duplicate names never overwrite',async t=>{
  const {b,options}=await homes(t)
  const run=localReceive({...options,register:async()=>{throw Error('not installed')}})
  const raw=await encode(demo)
  const first=await run('restoreCodex',raw)
  assert.equal(first.registered,false)
  const target=path.join(first.root,'img','data.bin')
  assert.deepEqual(await fs.readFile(target),Buffer.from([0,9,255]))
  assert.equal((await fs.stat(path.join(first.root,'空','empty.txt'))).size,0)
  assert.equal(await fs.readFile(path.join(first.root,'HANDOFF.md'),'utf8'),'original README')
  await fs.writeFile(target,'newer local edit')
  const second=await run('restore',raw)
  assert.equal(second.root,first.root+' (2)')
  assert.deepEqual(second,{root:second.root,registered:false,updated:false,added:3,changed:0,removed:0,unchanged:0,localEdits:0,backup:null})
  assert.deepEqual(await fs.readdir(path.join(b,'AgentSync')),['Projects'])
  assert.equal(await fs.readFile(target,'utf8'),'newer local edit')
  const next=localProjects({home:b,driveLookup:()=>null})
  const {projects}=await next('grant')
  assert.equal(projects.length,2)
  assert.ok(projects.every(p=>p.kind==='received'))
  const {items}=await next('scan',projects[0])
  assert.ok(items.every(f=>!f.path.includes('.agentsync')))
})

const registry=home=>path.join(home,'AgentSync','links.json')
const links=async home=>JSON.parse(await fs.readFile(registry(home),'utf8')).links
const readText=(dir,file)=>fs.readFile(path.join(dir,file),'utf8')
const missing=file=>assert.rejects(fs.lstat(file),{code:'ENOENT'})
const date=n=>'2020-01-0'+n+'T12:00:00.000Z'
const pack=(project,n,contents)=>encode({project,created:date(n),name:'Demo',mode:'personal',note:'Version '+n,
  files:Object.entries(contents).map(([path,content])=>({path,data:Buffer.from(content)}))})
async function sendProject(options,n){
  const send=localProjects(options)
  const {projects}=await send('grant')
  assert.equal(projects.length,1)
  const {items,project}=await send('scan',projects[0])
  if(n===1)await missing(registry(options.home))
  const selected=items.filter(f=>f.path!=='extra.txt')
  const bytes=await send('read',{ids:selected.map(f=>f.id)})
  let offset=0
  const files=selected.map(({path,size})=>{
    const data=bytes.subarray(offset,offset+size)
    offset+=size
    return {path,data}
  })
  return encode({project,name:projects[0].name,mode:'personal',created:date(n),note:'Pass '+n,files})
}

test('A → B → A → B reuses the original catalog root, session entry and incoming folder',async t=>{
  const {a,b,options}=await homes(t)
  const root=path.join(a,'Original'),catalog=path.join(a,'.codex')
  await fs.mkdir(catalog)
  await fs.mkdir(path.join(root,'src'),{recursive:true})
  const db=new DatabaseSync(path.join(catalog,'state_10.sqlite'))
  try{
    db.exec("CREATE TABLE projects(id, name, position); CREATE TABLE project_roots(project_id,path,position); INSERT INTO projects VALUES(1,'Demo',0)")
    db.prepare('INSERT INTO project_roots VALUES(1,?,0)').run(root)
  }finally{db.close()}
  await fs.writeFile(path.join(root,'src/main.js'),'v1')
  await fs.writeFile(path.join(root,'old.txt'),'obsolete')
  await fs.writeFile(path.join(root,'same.txt'),'stable')
  let registrations=0
  const optsA={...options,home:a,register:async()=>{registrations++;return false}}
  const first=await sendProject(optsA,1)
  const [source]=await links(a)
  assert.equal(source.root,root)
  assert.equal(source.lastIncoming,null)
  assert.equal(source.manifest['src/main.js'],createHash('sha256').update('v1').digest('hex'))
  assert.match(source.id,/^[a-f0-9-]{14}4[a-f0-9-]{21}$/)
  if(process.platform!=='win32')assert.equal((await fs.stat(registry(a))).mode&0o777,0o600)
  const recvB=localReceive(options)
  const dest=path.join(b,'AgentSync','Projects','Demo')
  assert.deepEqual(await recvB('restore',first),{root:dest,registered:false,updated:false,added:3,
    changed:0,removed:0,unchanged:0,localEdits:0,backup:null})
  await fs.writeFile(path.join(dest,'src/main.js'),'v2')
  await fs.unlink(path.join(dest,'old.txt'))
  await fs.writeFile(path.join(dest,'new.txt'),'new')
  const second=await sendProject(options,2)
  const [sent]=await links(b)
  assert.equal(sent.id,source.id)
  assert.equal(sent.lastIncoming,date(1))
  // A has private, untracked files and a local edit since the initial export.
  execFileSync('git',['init','-q'],{cwd:root})
  const config=await readText(root,'.git/config')
  await fs.writeFile(path.join(root,'extra.txt'),'local only')
  await fs.writeFile(path.join(root,'.env'),'private')
  await fs.mkdir(path.join(root,'node_modules'))
  await fs.writeFile(path.join(root,'node_modules/dep'),'cached')
  await fs.writeFile(path.join(root,'src/main.js'),'local draft')
  const recvA=await client(t,optsA)
  const {projects}=await (await recvA('grant')).json()
  const result=await (await recvA('restoreCodex',second)).json()
  const {backup}=result
  assert.deepEqual(result,{root,registered:true,updated:true,added:1,changed:1,removed:1,unchanged:1,
    localEdits:1,backup,entry:projects[0]})
  assert.equal(registrations,0)
  assert.equal(path.dirname(backup),path.join(a,'AgentSync','Backups'))
  assert.match(path.basename(backup),/^Demo \d{4}-\d\d-\d\d \d{6}$/)
  assert.deepEqual((await fs.readdir(backup)).sort(),['old.txt','src'])
  assert.deepEqual(await fs.readdir(path.join(backup,'src')),['main.js'])
  assert.equal(await readText(backup,'src/main.js'),'local draft')
  assert.equal(await readText(backup,'old.txt'),'obsolete')
  for(const [file,value] of Object.entries({'src/main.js':'v2','new.txt':'new','same.txt':'stable','extra.txt':'local only',
    '.git/config':config,'.env':'private','node_modules/dep':'cached'}))assert.equal(await readText(root,file),value)
  await missing(path.join(root,'old.txt'))
  await missing(path.join(a,'AgentSync','Projects'))
  assert.match(await readText(root,'.agentsync/HANDOFF.md'),/Pass 2/)
  const [updated]=await links(a)
  assert.equal(updated.lastIncoming,date(2))
  assert.deepEqual(updated.manifest,sent.manifest)
  await fs.writeFile(path.join(root,'src/main.js'),'v3')
  const last=await recvB('restore',await sendProject(optsA,3))
  assert.deepEqual(last,{root:dest,registered:false,updated:true,added:0,changed:1,removed:0,unchanged:2,
    localEdits:0,backup:last.backup})
  assert.equal(await readText(last.backup,'src/main.js'),'v2')
  assert.equal(await readText(dest,'src/main.js'),'v3')
  assert.deepEqual(await fs.readdir(path.dirname(dest)),['Demo'])
  assert.equal((await links(a))[0].lastIncoming,date(2))
  assert.equal((await links(b))[0].lastIncoming,date(3))
})

test('equal and older incoming timestamps leave project, handoff and registry untouched',async t=>{
  const {options,b}=await homes(t)
  const run=localReceive(options),id=randomUUID()
  const {root}=await run('restore',await pack(id,2,{current:'version 2'}))
  const before=await fs.readFile(registry(b))
  const note=await readText(root,'.agentsync/HANDOFF.md')
  for(const n of [2,1]){
    await assert.rejects(run('restoreCodex',await pack(id,n,{current:'older',addition:'no'})),
      e=>e instanceof ProjectError&&e.message==='这个交接包不比本机上次收到的新，已停止，没有改动任何文件。')
    assert.deepEqual(await fs.readFile(registry(b)),before)
    assert.equal(await readText(root,'current'),'version 2')
    assert.equal(await readText(root,'.agentsync/HANDOFF.md'),note)
    await missing(path.join(root,'addition'))
    await missing(path.join(b,'AgentSync','Backups'))
  }
  const next=await run('restore',await pack(id,3,{current:'version 2',addition:'ok'}))
  assert.deepEqual(next,{root,updated:true,registered:false,added:1,changed:0,removed:0,unchanged:1,localEdits:0,backup:null})
  assert.match(await readText(root,'.agentsync/HANDOFF.md'),/Version 3/)
})

test('preflight checks all writes, removals and the sidecar before creating backups or touching files',async t=>{
  const {options,a,b}=await homes(t)
  const run=localReceive(options),id=randomUUID()
  const {root}=await run('restore',await pack(id,1,{a:'before',gone:'old'}))
  const registryBefore=await fs.readFile(registry(b))
  const outside=path.join(a,'outside'),bad=path.join(root,'bad')
  await fs.writeFile(outside,'untouched')
  async function blocked(files){
    await assert.rejects(run('restore',await pack(id,2,{a:'after',added:'no',...files})),ProjectError)
    assert.equal(await readText(root,'a'),'before')
    assert.equal(await fs.readFile(outside,'utf8'),'untouched')
    await missing(path.join(root,'added'))
    await missing(path.join(b,'AgentSync','Backups'))
    assert.deepEqual(await fs.readFile(registry(b)),registryBefore)
  }
  await fs.mkdir(bad)
  await blocked({bad:'directory'})
  await fs.rmdir(bad)
  await fs.symlink(a,bad,'junction')
  await blocked({'bad/missing':'junction'})
  await missing(path.join(a,'missing'))
  await fs.unlink(bad)
  await fs.link(outside,bad)
  await blocked({bad:'hardlink'})
  await fs.unlink(bad)
  const removed=path.join(root,'gone')
  await fs.unlink(removed)
  await fs.link(outside,removed)
  await blocked({})
  await fs.unlink(removed)
  const note=path.join(root,'.agentsync','HANDOFF.md')
  await fs.unlink(note)
  await fs.mkdir(note)
  await blocked({})
})

test('a failed handoff rename or registry commit rolls back additions, replacements and removals',async t=>{
  const {options,b}=await homes(t)
  const run=localReceive(options),id=randomUUID()
  const {root}=await run('restore',await pack(id,1,{original:'before',remove:'old'}))
  await fs.writeFile(path.join(root,'remove'),'my edit')
  const before=await fs.readFile(registry(b))
  const sidecar=path.join(root,'.agentsync','HANDOFF.md')
  const note=await fs.readFile(sidecar)
  const incoming=await pack(id,2,{original:'after','sub/added':'new'})
  for(const failAt of [sidecar,registry(b)]){
    const rename=fs.rename
    let reached=false
    const mock=t.mock.method(fs,'rename',async(src,dest)=>{
      if(dest===failAt){
        assert.equal(await readText(root,'original'),'after')
        assert.equal(await readText(root,'sub/added'),'new')
        await missing(path.join(root,'remove'))
        reached=true
        throw Error('synthetic rename failure')
      }
      return rename(src,dest)
    })
    try{await assert.rejects(run('restore',incoming),e=>e instanceof ProjectError&&/^更新失败，已恢复原文件。/.test(e.message))}
    finally{mock.mock.restore()}
    assert.equal(reached,true)
    assert.deepEqual((await fs.readdir(root)).sort(),['.agentsync','original','remove'])
    assert.deepEqual(await fs.readdir(path.dirname(sidecar)),['HANDOFF.md'])
    assert.deepEqual((await fs.readdir(path.dirname(registry(b)))).sort(),['Backups','Projects','links.json'])
    assert.deepEqual(await fs.readFile(sidecar),note)
    assert.deepEqual(await fs.readFile(registry(b)),before)
    assert.equal(await readText(root,'original'),'before')
    assert.equal(await readText(root,'remove'),'my edit')
  }
  const success=await run('restore',incoming)
  assert.equal(success.localEdits,1)
  assert.equal(await readText(success.backup,'remove'),'my edit')
  assert.equal((await fs.readdir(path.dirname(success.backup))).length,3)
})

test('a missing linked root, unsafe root or corrupt registry cannot redirect an import',async t=>{
  const {options,b}=await homes(t)
  const run=localReceive(options),id=randomUUID()
  const raw=await pack(id,1,{file:'old'})
  const {root}=await run('restore',raw)
  const old=root+' moved'
  await fs.rename(root,old)
  const fresh=await run('restore',await pack(id,2,{file:'new'}))
  assert.equal(fresh.updated,false)
  assert.equal(fresh.root,root)
  assert.equal(await readText(old,'file'),'old')
  const [link]=await links(b)
  await fs.writeFile(registry(b),JSON.stringify({version:1,links:[{...link,root:b}]}))
  const denied=await run('restore',raw)
  assert.equal(denied.root,root+' (2)')
  assert.equal(denied.updated,false)
  await missing(path.join(b,'file'))
  const broken=JSON.stringify({version:1,links:[{...link,manifest:{'../bad':'0'.repeat(64)}}]})
  await fs.writeFile(registry(b),broken)
  assert.equal((await run('restore',raw)).root,root+' (3)')
  assert.equal(await fs.readFile(registry(b)+'.bad','utf8'),broken)
  assert.equal((await links(b)).length,1)
})

test('concurrent sessions preserve other links and bound the registry to 400 entries',async t=>{
  const {options,b}=await homes(t)
  const existing=Array.from({length:400},(_,i)=>({id:randomUUID(),root:path.join(b,'other'+i),name:'other'+i,
    manifest:{},lastIncoming:null,updated:date(1)}))
  await fs.mkdir(path.dirname(registry(b)))
  await fs.writeFile(registry(b),JSON.stringify({version:1,links:existing}))
  const ids=[randomUUID(),randomUUID()]
  const results=await Promise.all(ids.map(async id=>localReceive(options)('restore',await pack(id,1,{file:id}))))
  assert.notEqual(results[0].root,results[1].root)
  const saved=await links(b)
  assert.equal(saved.length,400)
  for(const [i,id] of ids.entries())assert.equal(saved.find(link=>link.id===id).root,results[i].root)
  assert.ok(!JSON.stringify(results).includes('other0'))
  const send=localProjects(options)
  const {projects}=await send('grant')
  assert.equal(projects.length,2)
  const entry=projects.find(p=>p.root===results[0].root)
  const scan=await send('scan',entry)
  assert.deepEqual(Object.keys(scan).sort(),['items','project','skipped'])
  assert.equal(scan.project,ids[0])
  assert.ok(!JSON.stringify(scan).includes('other0'))
})

test('a received folder named Temp remains discoverable and eligible for updates',async t=>{
  const {options}=await homes(t)
  const run=localReceive(options),project=randomUUID()
  const first=await run('restore',await encode({...demo,project,name:'Temp',created:date(1)}))
  const {projects}=await localProjects(options)('grant')
  assert.deepEqual(projects.map(p=>p.root),[first.root])
  const next=await run('restore',await encode({...demo,project,name:'Renamed',created:date(2)}))
  assert.equal(next.updated,true)
  assert.equal(next.root,first.root)
  assert.equal(next.unchanged,3)
  assert.equal(next.backup,null)
  assert.equal((await links(options.home))[0].name,'Temp')
})

test('inbox matches legacy and labeled packages, never paths or unrelated extensions',()=>{
  for(const name of [exampleName,'AgentSync-personal-593dea2a-12a.agsync','AgentSync-team-abcd1234.agsync',
    'AgentSync-天气 Demo (2)+#_a-1.2-20261215-0930-f00daabb.agsync'])assert.match(name,packPattern)
  for(const name of ['../'+exampleName,exampleName+'.exe','AgentSync-team-xyz.agsync','unrelated.agsync',
    ...['a/b','a\\b','x:','hi?','项目|a','x'.repeat(41),''].map(s=>'AgentSync-'+s+'-20261215-0930-f00daabb.agsync')])
    assert.doesNotMatch(name,packPattern)
})

test('save decodes and sanitizes project labels, falling back safely without a usable header',async t=>{
  const {options,dir}=await homes(t)
  const send=await client(t,options)
  await send('restore',await pack(randomUUID(),1,{file:'ok'}))
  const {projects}=await (await send('grant')).json()
  await send('scan',projects[0])
  const bytes=Buffer.alloc(64)
  bytes.write('AGSYNC01')
  const cases=[
    [encodeURIComponent('../天气+Demo#(1)/file?.'),'天气+Demo#(1) file'],
    ['a'.repeat(60),'a'.repeat(40)],
    ['%broken','Project'],['a'.repeat(201),'Project'],['CON','Project'],[undefined,'Project']
  ]
  for(const [label,expected] of cases){
    const headers=label?{'X-AgentSync-Label':label}:{}
    const {location}=await (await send('save',bytes,headers)).json()
    assert.equal(path.dirname(location),dir)
    const name=path.basename(location)
    assert.match(name,packPattern)
    assert.equal(name.replace(/-\d{8}-\d{4}-[a-f0-9]{8}\.agsync$/,''),'AgentSync-'+expected)
  }
  assert.equal((await (await send('inbox')).json()).items.length,cases.length)
})

test('only the fixed personal inbox is read, stale or linked files rejected, refresh revokes IDs',async t=>{
  const {options,dir,b}=await homes(t)
  const run=localReceive(options)
  assert.deepEqual((await run('inbox')).items,[])
  await fs.mkdir(dir,{recursive:true})
  const file=path.join(dir,exampleName)
  await fs.writeFile(file,Buffer.alloc(120))
  await fs.writeFile(path.join(dir,'unrelated.agsync'),Buffer.alloc(92))
  await fs.writeFile(path.join(dir,'AgentSync-personal-00001111.agsync'),Buffer.alloc(4))
  const linked=path.join(b,'outside')
  await fs.writeFile(linked,Buffer.alloc(64))
  await fs.link(linked,path.join(dir,'AgentSync-personal-11111111.agsync'))
  const {items}=await run('inbox')
  assert.equal(items.length,1)
  await fs.appendFile(file,'changed')
  await assert.rejects(run('receive',items[0]))
  const fresh=(await run('inbox')).items[0]
  await assert.rejects(run('receive',items[0]))
  assert.equal((await run('receive',fresh)).length,127)
  const pending=Promise.withResolvers()
  const slow=localReceive({...options,driveLookup:()=>pending.promise})
  const lookup=slow('inbox')
  await slow('clearInbox')
  pending.resolve(options.driveLookup())
  await assert.rejects(lookup,/关闭/)
  await assert.rejects(localReceive({...options,driveLookup:()=>null})('inbox'),/Drive/)
})

test('restore validates its own input before writing, rejects mixed paths and team chats',async t=>{
  const {options,b}=await homes(t)
  const run=localReceive(options)
  const invalid=info=>{
    const buf=Buffer.from(JSON.stringify({name:'demo',mode:'team',files:[],created:new Date().toISOString(),
      note:'test',chat:'',source:'none',...info}))
    const size=Buffer.alloc(4)
    size.writeUInt32BE(buf.length)
    return Buffer.concat([size,buf])
  }
  for(const info of [{chat:'hidden'},{files:[{path:'../../escape',size:0}]},{files:[{path:'C:/escape',size:0}]},
    {files:[{path:'cOn.txt',size:0}]},{files:[{path:'.AgentSync/handoff.md',size:0}]},
    {files:[{path:'lib',size:0},{path:'LIB/x',size:0}]},{files:[{path:'x',size:limits.data}]},
    {files:[{path:'.codex/config.toml',size:0}]}]){
    await assert.rejects(run('restore',invalid(info)))
  }
  assert.deepEqual(await fs.readdir(b),[])
  const {root}=await run('restore',invalid({name:'../../escape/CON'}))
  assert.equal(path.dirname(root),path.join(b,'AgentSync','Projects'))
})

test('links in either destination stop writes, no unrelated files touched',async t=>{
  const {options,a,b,drive}=await homes(t)
  await fs.symlink(a,path.join(b,'AgentSync'),'junction')
  await fs.symlink(a,path.join(drive,'AgentSync'),'junction')
  const run=localReceive(options)
  await assert.rejects(run('restore',await encode(demo)))
  assert.deepEqual((await run('inbox')).items,[])
  assert.deepEqual(await fs.readdir(a),[])
})

test('restore POST requires the correct page and binary type, one save per session at a time',async t=>{
  const {options}=await homes(t)
  const received=Promise.withResolvers(),finish=Promise.withResolvers()
  const clientB=await client(t,{...options,register:async()=>{received.resolve();return finish.promise}})
  const body=await encode(demo)
  for(const bad of [{origin:'null'},{'X-AgentSync':'unknown'},{'Content-Type':'application/json'}])
    assert.equal((await clientB('restoreCodex',body,bad)).status,403)
  assert.equal((await clientB('restore',Buffer.alloc(20))).status,400)
  const request=clientB('restoreCodex',body)
  await received.promise
  try{assert.equal((await clientB('restore',body)).status,400)}finally{finish.resolve(false)}
  const result=await (await request).json()
  assert.equal(result.registered,false)
  assert.ok(!result.entry)
})
