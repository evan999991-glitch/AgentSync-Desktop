import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {createApp} from '../tools/server.mjs'
import {localProjects,discover} from '../tools/projects.mjs'
import {seal,unseal} from '../docs/archive.js'

// Never depend on the user's home, real Codex catalog, or mounted drives.
async function fixture(t){
  await fs.mkdir('dist',{recursive:true})
  const home=await fs.mkdtemp(path.resolve('dist/test-'))
  t.after(()=>fs.rm(home,{recursive:true,force:true}))
  const base=path.join(home,'.codex'),drive=path.join(home,'Fake Drive')
  const root=path.join(home,'小站'),other=path.join(home,'other')
  for(const p of [base,drive,root,other])await fs.mkdir(p)
  await fs.writeFile(path.join(base,'.codex-global-state.json'),JSON.stringify({
    'local-projects':[{rootPaths:[root],name:'<demo>'},{hostId:'remote',rootPaths:[other]}],
    'electron-saved-workspace-roots':[home,base,path.join(home,'.ssh'),root]
  }))
  await fs.writeFile(path.join(base,'config.toml'),[root,other].map(p=>'[projects.'+JSON.stringify(p)+']').join('\n'))
  await fs.writeFile(path.join(other,'other.txt'),'other')
  for(const [file,data] of Object.entries({'a.txt':'hello','b.bin':Buffer.from([0,255]),'empty.md':'','.env':'omit','notes.jsonl':'omit','login.json':'omit'}))
    await fs.writeFile(path.join(root,file),data)
  return {home,base,root,other,drive,driveLookup:()=>drive}
}

test('read-only SQLite catalog takes priority, deduplicates TOML and skips unsafe roots',async t=>{
  const {home,base,root}=await fixture(t)
  const db=new DatabaseSync(path.join(base,'state_12.sqlite'))
  db.exec('CREATE TABLE projects(id, name, position);CREATE TABLE project_roots(project_id,path,position);')
  db.exec("INSERT INTO projects VALUES(1,'测试',0)")
  for(const p of [home,base,root,path.parse(root).root,path.join(home,'.claude','projects')])
    db.prepare('INSERT INTO project_roots VALUES(1,?,0)').run(p)
  db.close()
  const rows=await discover(home,base)
  assert.deepEqual(rows.map(p=>[p.kind,p.name]),[['sidebar','测试'],['known','other']])
})

test('grant is lazy, ordered read rejects stale, duplicate and revoked selections',async t=>{
  const opts=await fixture(t)
  let calls=0
  const run=localProjects({home:opts.home,driveLookup:()=>{calls++;return null}})
  await assert.rejects(run('scan',{id:opts.root}))
  assert.equal(calls,0)
  const {projects,drive}=await run('grant')
  assert.equal(drive,null)
  assert.deepEqual(projects.map(p=>[p.kind,p.name]),[['sidebar','<demo>'],['known','other']])
  const {items,skipped}=await run('scan',projects[0])
  assert.equal(skipped,3)
  assert.equal(items.length,3)
  const id=name=>items.find(f=>f.path===name).id
  const ids=[id('b.bin'),id('empty.md'),id('a.txt')]
  assert.deepEqual(await run('read',{ids}),Buffer.from([0,255,...Buffer.from('hello')]))
  await assert.rejects(run('read',{ids:[ids[0],ids[0]]}))
  await assert.rejects(run('read',{ids:['a.txt']}))
  await fs.writeFile(path.join(opts.root,'a.txt'),'new contents')
  await assert.rejects(run('read',{ids}))
  await run('scan',projects[1])
  await assert.rejects(run('read',{ids:[ids[0]]}))
  await run('forget')
  await assert.rejects(run('scan',projects[0]))
  await assert.rejects(run('save',Buffer.alloc(56)))
})

test('revoking a pending grant prevents it from restoring access',async t=>{
  const opts=await fixture(t)
  const pending=Promise.withResolvers(),entered=Promise.withResolvers()
  const run=localProjects({...opts,driveLookup:()=>{entered.resolve();return pending.promise}})
  const grant=run('grant')
  await entered.promise
  await run('forget')
  pending.resolve(opts.drive)
  await assert.rejects(grant,/授权已更改/)
})

test('Git ignored, linked and hidden entries are excluded from native scans',async t=>{
  const opts=await fixture(t)
  const cwd=opts.root
  try{execFileSync('git',['--version'],{cwd})}catch{return t.skip('Git unavailable')}
  execFileSync('git',['init','-q'],{cwd})
  await fs.writeFile(path.join(cwd,'.gitignore'),'a.txt\n')
  await fs.link(path.join(opts.other,'other.txt'),path.join(cwd,'linked.txt'))
  await fs.symlink(opts.other,path.join(cwd,'elsewhere'),'junction')
  const run=localProjects(opts)
  const {projects}=await run('grant')
  const {items}=await run('scan',projects[0])
  assert.deepEqual(items.map(f=>f.path).sort(),['b.bin','empty.md'])
})

test('a redirected Drive destination cannot receive a saved pack',async t=>{
  const opts=await fixture(t)
  const run=localProjects(opts)
  const {projects}=await run('grant')
  await run('scan',projects[0])
  await fs.symlink(opts.other,path.join(opts.drive,'AgentSync'),'junction')
  const blob=await seal({mode:'personal',name:'test',note:'synthetic'},'synthetic-only-password')
  await assert.rejects(run('save',Buffer.from(await blob.arrayBuffer())))
  assert.deepEqual(await fs.readdir(opts.other),['other.txt'])
})

test('loopback HTTP sessions isolate catalogs, require origin and round-trip ciphertext',async t=>{
  const opts=await fixture(t)
  const server=createApp(opts)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  const page=async()=>{
    const html=await (await fetch(origin)).text()
    assert.ok(html.includes("connect-src 'self'"))
    return html.match(/name="agentsync-local" content="([a-f0-9]+)"/)[1]
  }
  const token=await page(),second=await page()
  assert.notEqual(token,second)
  const post=(action,body={},extra={})=>fetch(origin+'/api/'+action,{
    method:'POST',body:action==='save'?body:JSON.stringify(body),
    headers:{origin,'X-AgentSync':token,'Content-Type':action==='save'?'application/octet-stream':'application/json',...extra}
  })
  assert.equal((await fetch(origin+'/tools/server.mjs')).status,404)
  for(const override of [{origin:'null'},{'X-AgentSync':''},{'Content-Type':'text/plain'},{'Sec-Fetch-Site':'cross-site'}])
    assert.equal((await post('grant',{},override)).status,403)
  const {projects,drive}=await (await post('grant')).json()
  assert.equal(drive,path.join(opts.drive,'AgentSync','Personal'))
  const {id}=projects[0]
  assert.equal((await post('scan',{id},{'X-AgentSync':second})).status,400)
  const {items}=await (await post('scan',{id})).json()
  const row=items.find(r=>r.path==='b.bin')
  assert.deepEqual(Object.keys(row).sort(),['id','path','size'])
  const raw=await (await post('read',{ids:[row.id]})).blob()
  assert.equal(raw.type,'application/octet-stream')
  assert.equal((await post('save',Buffer.alloc(64))).status,400)
  const key='synthetic-only-password'
  const blob=await seal({name:'Example',mode:'personal',files:[{path:row.path,data:raw}]},key)
  const {location}=await (await post('save',blob)).json()
  assert.equal(path.dirname(location),drive)
  const stored=await fs.readFile(location)
  assert.deepEqual(stored,Buffer.from(await blob.arrayBuffer()))
  const result=await unseal(new Blob([stored]),key)
  assert.deepEqual(result.files[0].data,Uint8Array.of(0,255))
  assert.equal((await post('forget')).status,200)
  assert.equal((await post('read',{ids:[row.id]})).status,400)
  assert.equal((await post('save',blob)).status,400)
})
