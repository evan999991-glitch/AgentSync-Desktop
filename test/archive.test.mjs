import {test} from 'node:test'
import assert from 'node:assert/strict'
import {seal,unseal,snapshot,parseSnapshot,excluded,limits,zipForDownload,verifyPaths,contextText} from '../docs/archive.js'

const pw='synthetic test passphrase for v1'
const photo=Uint8Array.of(0,1,2,10,64,127,128,255)
const demo={mode:'personal',name:'测试 example',note:'Update the hero',source:'claude',chat:'Visible summary only',
 files:[{path:'src/二进制.bin',data:new Blob([photo])},{path:'empty.txt',data:new Blob()}]}

test('UTF-8 paths, binary, zero bytes and selected conversation round trip', async()=>{
 const encrypted=await seal(demo,pw)
 const result=await unseal(encrypted,pw)
 assert.equal(result.name,demo.name)
 assert.equal(result.files[0].path,demo.files[0].path)
 assert.deepEqual(result.files[0].data,photo)
 assert.equal(result.files[1].data.length,0)
 assert.ok(contextText(result).includes('Claude Code'))
 assert.ok(contextText(result).includes(demo.chat))
 assert.equal((await encrypted.text()).includes('Visible summary'),false)
})
test('optional project ID survives encryption, invalid IDs fail both serialization and parsing',async()=>{
 const project='4170177f-583e-47db-a0fa-71bca02cec0e'
 const result=await unseal(await seal({...demo,project},pw),pw)
 assert.equal(result.project,project)
 assert.equal(Object.hasOwn(parseSnapshot(new Uint8Array(await snapshot(demo).arrayBuffer())),'project'),false)
 for(const id of [project.toUpperCase(),project+'0','',null,[project],123,'../secret'])
   assert.throws(()=>snapshot({...demo,project:id}))
 const bytes=Buffer.from(await snapshot(result).arrayBuffer())
 bytes[bytes.indexOf(project)]=90
 assert.throws(()=>parseSnapshot(bytes))
})
test('randomized sealing, wrong key and tampering',async()=>{
 const a=await seal(demo,pw), b=await seal(demo,pw)
 assert.notDeepEqual(await a.arrayBuffer(),await b.arrayBuffer())
 await assert.rejects(unseal(a,pw+'x'),/无法解密/)
 for(const index of [0,9,28,50,a.size-1]) {
   const bytes=new Uint8Array(await a.arrayBuffer())
   bytes[index]^=1
   await assert.rejects(unseal(new Blob([bytes]),pw))
 }
})
test('team boundary enforced in serialization layer, even with UI bypassed', async()=>{
 for(const values of [{chat:'sensitive',source:'none'},{chat:'',source:'claude'}]){
  await assert.rejects(seal({...demo,mode:'team',...values},pw))
 }
 const result=await unseal(await seal({mode:'team',name:'notes',note:'Publish this'},pw),pw)
 assert.equal(result.source,'none')
 assert.equal(result.files.length,0)
 assert.equal(result.chat,'')
 assert.ok(!contextText(result).includes('对话节选'))
})
test('wrong version, invalid lengths and empty archive refused',async()=>{
 await assert.rejects(unseal(new Blob(['AGSYNC02']),pw))
 await assert.rejects(unseal({size:limits.archive+1},pw))
 await assert.rejects(seal({name:'a',mode:'personal'},pw))
 await assert.rejects(seal(demo,'short'))
 await assert.rejects(seal({...demo,chat:'a'.repeat(limits.chat+1)},pw))
 await assert.rejects(seal({...demo,files:[{path:'x',data:{size:limits.data+1}}]},pw))
 await assert.rejects(seal({...demo,files:Array(limits.files+1).fill(demo.files[0])},pw))
})
test('skip common private material, generated folders and raw transcript logs',()=>{
 for(const path of ['.env.local','x/.env','x/.GIT/HEAD','.claude/settings.json','.codex/a.txt','id_rsa','client_secret_123.json','auth.json','thing.sqlite-wal','A.pEm','sessions/t.jsonl','node_modules/a.js','private.pfx','x/.npmrc','dist/code.js','test.zip']){
  assert.equal(excluded(path),true,path)
 }
 assert.equal(excluded('src/hello world.jsx'),false)
})
test('reject non-portable, duplicate and traversing paths',()=>{
 for(const path of ['a//b','a/./b','../secret','foo/../a','C:/x','~/.ssh/t','\\host\\test','/test','x\\fake','COM1.txt','a/CON','b.','a ','abc\x00.js','x\u202egp.exe.txt']){
  assert.throws(()=>verifyPaths([path]),path)
 }
 for(const pair of [['Résumé','Re\u0301sume\u0301'],['App','app'],['a/file','A'],['dir','dir/a']])assert.throws(()=>verifyPaths(pair))
})
test('generated ZIP has independent entries for handoff and project files',async()=>{
 const info=await unseal(await seal(demo,pw),pw)
 const zip=await zipForDownload(info).arrayBuffer()
 const view=new DataView(zip)
 const end=zip.byteLength-22
 assert.equal(view.getUint32(end,true),0x06054b50)
 assert.equal(view.getUint16(end+10,true),3)
 let pos=view.getUint32(end+16,true)
 for(const name of ['HANDOFF.md','project/src/二进制.bin','project/empty.txt']){
   assert.equal(view.getUint32(pos,true),0x02014b50)
   assert.equal(view.getUint32(view.getUint32(pos+42,true),true),0x04034b50)
   const len=view.getUint16(pos+28,true)
   assert.equal(new TextDecoder().decode(new Uint8Array(zip,pos+46,len)),name)
   pos+=46+len
 }
 assert.equal(pos,end)
})
