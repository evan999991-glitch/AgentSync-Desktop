// Opt-in integration check with the installed desktop binary. Its auth/config,
// database, user profile, and project roots all live under fresh test folders.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {snapshot} from '../docs/archive.js'
import {desktopBinary,createCodexProject} from '../tools/codex.mjs'
import {localReceive} from '../tools/receive.mjs'
import {dbFile,discover} from '../tools/projects.mjs'

test('desktop Codex project API persists two isolated roots across processes without a thread',async t=>{
  const binary=await desktopBinary()
  if(!binary)return t.skip('No supported Codex desktop executable')
  await fs.mkdir('dist',{recursive:true})
  const tempRoot=await fs.mkdtemp(path.resolve('dist/codex-test-'))
  t.after(()=>fs.rm(tempRoot,{recursive:true,force:true,maxRetries:3}))
  const home=path.join(tempRoot,'Test Profile')
  const catalog=path.join(home,'.codex'),previous=path.join(home,'Previous')
  for(const dir of [home,catalog,previous])await fs.mkdir(dir)
  assert.equal(await createCodexProject({binary,catalog,root:previous,tempRoot}),true)
  const run=localReceive({home,tempRoot,driveLookup:()=>null})
  const data=snapshot({name:'合成示例 Project',mode:'personal',note:'for testing only',files:[{path:'demo.js',data:new Blob(['synthetic'])}]})
  const {root,registered}=await run('restoreCodex',Buffer.from(await data.arrayBuffer()))
  assert.equal(registered,true)
  assert.equal(root,path.join(home,'AgentSync','Projects','合成示例 Project'))
  const projects=await discover(home,catalog)
  assert.deepEqual(projects.map(p=>p.kind),['sidebar','sidebar'])
  assert.deepEqual(projects.map(p=>p.root).sort(),[root,previous].sort())
  const db=new DatabaseSync(await dbFile(catalog),{readOnly:true})
  try{
    assert.equal(db.prepare('SELECT count(*) AS n FROM threads').get().n,0)
  }finally{db.close()}
})
