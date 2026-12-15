import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {once} from 'node:events'
import {seal,unseal,snapshot,limits} from '../docs/archive.js'
import {createApp} from '../tools/server.mjs'
import {localProjects} from '../tools/projects.mjs'
import {localReceive} from '../tools/receive.mjs'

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
  assert.equal(await fs.readFile(target,'utf8'),'newer local edit')
  const next=localProjects({home:b,driveLookup:()=>null})
  const {projects}=await next('grant')
  assert.equal(projects.length,2)
  assert.ok(projects.every(p=>p.kind==='received'))
  const {items}=await next('scan',projects[0])
  assert.ok(items.every(f=>!f.path.includes('.agentsync')))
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
