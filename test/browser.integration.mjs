// Optional, dependency-free UI checks. Only run against disposable profiles and
// loopback servers that use test project catalogs, Drive folders and registrars.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {createApp} from '../tools/server.mjs'
import {unseal} from '../docs/archive.js'

const browsers=[process.env.AGENTSYNC_TEST_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome']
let browser
for(const file of browsers)if(file&&path.isAbsolute(file)&&await fs.stat(file).catch(()=>null)){browser=file;break}

async function launch(t,base){
  const child=spawn(browser,[
    '--headless=new','--no-first-run','--no-default-browser-check','--disable-sync','--disable-extensions',
    '--disable-background-networking','--disable-component-update','--remote-debugging-port=0',
    '--user-data-dir='+path.join(base,'profile'),'about:blank'
  ],{windowsHide:true,stdio:['ignore','ignore','pipe']})
  const exit=once(child,'exit')
  let socket,seq=0
  t.after(async()=>{
    if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({id:++seq,method:'Browser.close'}))
    const timeout=setTimeout(()=>child.kill(),3000)
    try{await exit}finally{clearTimeout(timeout)}
  })
  const port=await new Promise((ok,no)=>{
    child.stderr.on('data',chunk=>{
      const match=String(chunk).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)
      if(match)ok(match[1])
    })
    child.on('error',no)
    setTimeout(()=>no(Error('Timed out starting a test browser')),12000).unref()
  })
  const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  const tab=targets.find(row=>row.type==='page'&&row.url==='about:blank')
  socket=new WebSocket(tab.webSocketDebuggerUrl)
  await once(socket,'open')
  const pending=new Map(),errors=[]
  socket.onmessage=({data})=>{
    const msg=JSON.parse(data)
    if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text)
    if(msg.id){pending.get(msg.id)?.(msg);pending.delete(msg.id)}
  }
  const send=async(method,params={})=>{
    const answer=await new Promise(ok=>{
      pending.set(++seq,ok)
      socket.send(JSON.stringify({method,params,id:seq}))
    })
    if(answer.error)throw Error(answer.error.message)
    return answer.result
  }
  await send('Page.enable')
  await send('Runtime.enable')
  // Downloads are disabled except in the test with an explicit disposable path.
  await send('Browser.setDownloadBehavior',{behavior:'deny'})
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
  const run=async expression=>{
    const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(exceptionDetails)throw Error(exceptionDetails.text)
    return result.value
  }
  const until=async expression=>{
    for(let i=0;i<120;i++){
      if(await run(expression).catch(()=>false))return
      await wait(50)
    }
    assert.fail('UI condition not met: '+expression)
  }
  const go=async url=>{
    await send('Page.navigate',{url})
    await until('location.href==='+JSON.stringify(url)+' && document.body?.dataset.stage==="new"')
  }
  const click=async(...selectors)=>{
    for(const selector of selectors)await run('document.querySelector('+JSON.stringify(selector)+').click()')
  }
  const fill=(selector,value)=>run("(()=>{const el=document.querySelector("+JSON.stringify(selector)+");el.value="+JSON.stringify(value)+";el.dispatchEvent(new Event('input'))})()")
  const resize=(width,height,mobile=false)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile})
  const reduce=value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:value?'reduce':'no-preference'}]})
  return {run,go,click,fill,until,resize,reduce,errors,send}
}

async function fixture(base){
  const drive=path.join(base,'Mock Drive')
  const alice=path.join(base,'A'),bob=path.join(base,'B')
  const demo=path.join(alice,'流光'),config=path.join(alice,'.codex')
  for(const p of [drive,config,demo,bob])await fs.mkdir(p,{recursive:true})
  await fs.writeFile(path.join(config,'config.toml'),'[projects.'+JSON.stringify(demo)+']')
  await fs.writeFile(path.join(demo,'a.txt'),'files stay local')
  await fs.writeFile(path.join(demo,'b.txt'),'omitted')
  await fs.writeFile(path.join(demo,'.env'),'excluded')
  const requests=[],servers=[]
  async function listen(home,driveLookup=()=>drive){
    const app=createApp({home,tempRoot:base,driveLookup,register:async()=>false})
    servers.push(app)
    app.on('request',req=>{if(req.method==='POST')requests.push(req.url)})
    app.listen(0,'127.0.0.1')
    await once(app,'listening')
    return 'http://127.0.0.1:'+app.address().port+'/'
  }
  return {alice,bob,drive,listen,requests,servers}
}

test('desktop handoff',{skip:!browser&&'Set AGENTSYNC_TEST_BROWSER to a local Chromium executable',timeout:90000},async t=>{
  await fs.mkdir('dist',{recursive:true})
  const base=await fs.mkdtemp(path.resolve('dist/browser-'))
  const {alice,bob,drive,listen,requests,servers}=await fixture(base)
  const {run,go,click,fill,until,resize,reduce,errors,send}=await launch(t,base)
  t.after(async()=>{
    for(const server of servers)server.close()
    await fs.rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  })
  const a=await listen(alice),b=await listen(bob)
  const check=async expression=>assert.ok(await run(expression),expression)
  const password='synthetic test fixture only'
  let archive,firstCode

  await t.test('no implicit access, responsive layouts and live motion preferences',async()=>{
    await resize(1366,768)
    await go(a)
    await check('!finder.hidden && drop.hidden && revoke.hidden && !motionToggle.disabled')
    await resize(390,844,true)
    await click('#setup','#team')
    await until('document.querySelector("#team").getBoundingClientRect().height>0')
    await check('innerWidth===390 && document.documentElement.scrollWidth===390 && transcript.hidden && autoDrive.disabled')
    await click('#personal','#fold','#openTab','#newTab','#openTab','#newTab')
    await reduce(true)
    await until('motionToggle.disabled && document.getAnimations().length===0')
    await click('#openTab','#newTab')
    await check('document.body.dataset.stage==="new" && document.getAnimations().length===0')
    await reduce(false)
    await until('!motionToggle.disabled')
    await click('#motionToggle')
    await until('document.getAnimations().length===0')
    await resize(1440,900)
    await until('innerWidth===1440 && document.body.dataset.stage==="new"')
    const pos=await run('(()=>{const r=subtitle.getBoundingClientRect();return [r.left+2,r.top+r.height/2,r.right-2]})()')
    const [left,y,right]=pos
    for(const [type,x] of [['mousePressed',left],['mouseMoved',right],['mouseReleased',right]]){
      await send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
    }
    await check('getSelection().toString().includes("电脑 A")')
    assert.deepEqual(requests,[])
  })

  await t.test('desktop workbench keeps both columns usable from a small window to a wide monitor',async()=>{
    for(const [width,height] of [[860,670],[1024,720],[1280,720],[1366,768],[1440,900],[1920,1080]]){
      await resize(width,height)
      await until('innerWidth==='+width)
      await check('getComputedStyle(document.querySelector("header")).position==="fixed"')
      await check('document.querySelector("header").getBoundingClientRect().right < document.querySelector("main").getBoundingClientRect().left')
      await check('repoLink.hostname==="github.com" && ratingLink.search==="?template=rating.yml" && ratingLink.rel.includes("noreferrer")')
      await check('document.documentElement.scrollWidth===innerWidth && sample.getBoundingClientRect().bottom<=innerHeight')
      await check('[repoLink,ratingLink,motionToggle,newTab,openTab].every(b=>b.scrollWidth<=b.clientWidth+1)')
      await click('#sample')
      await check('sourcePanel.getBoundingClientRect().right<=settings.getBoundingClientRect().left+1 && make.getBoundingClientRect().bottom<=innerHeight')
      await check('fileRows.children.length===3 && !fileRows.innerText.includes(".env") && !fileRows.innerText.includes("node_modules")')
      await click('#review','#choices input','#apply')
      await check('fileRows.children.length===2 && !fileRows.innerText.includes("index.html")')
      await run('window.confirm=()=>true')
      await click('#clear')
      await run('delete window.confirm')
      await check('!fileRows.children.length && fileSummary.hidden')
      await click('#openTab')
      await check('!inbox.hidden && findPacks.getBoundingClientRect().bottom<=innerHeight')
      await click('#newTab')
    }
    await resize(1440,900)
    assert.deepEqual(requests,[])
  })
  await t.test('a single Go encrypts and previews the example with zero file access or form fields',async()=>{
    await run('window.downloads=0; HTMLAnchorElement.prototype.click=()=>{window.downloads++}')
    await resize(390,844,true)
    await click('#sample')
    await check('options.hidden && keyArea.hidden && delivery.hidden && document.querySelector("#drop").hidden')
    await check('make.getBoundingClientRect().bottom<=innerHeight && document.documentElement.scrollWidth===390')
    await click('#make')
    await until('!demoPreview.hidden')
    await check('document.body.dataset.stage==="sent" && demoName.textContent==="Sky Notes" && demoNote.textContent.includes("天气卡片")')
    await check('demoFiles.textContent.includes("index.html") && demoFiles.textContent.includes("sky.css") && demoFiles.textContent.includes("README.md")')
    await check('!demoFiles.textContent.includes(".env") && pass.value.length===0 && save.hidden && window.downloads===0')
    await click('#finish')
    await check('!finder.hidden && drop.hidden && settings.hidden && !demoFiles.textContent && note.value===""')
    assert.deepEqual(requests,[])
    await resize(1440,900)
  })
  await t.test('a trial can be closed without carrying its example messages into a personal project',async()=>{
    await click('#sample','#optionsToggle','#importLog')
    await check('document.querySelectorAll("#choices label").length===2')
    await click('#choices input','#apply')
    await check('logHint.textContent.includes("已选 1")')
    await run('window.confirm=()=>true')
    await click('#clear')
    await check('!finder.hidden && drop.hidden && note.value==="" && removeLog.hidden && settings.hidden')
    await run('delete window.confirm')
    assert.deepEqual(requests,[])
  })

  await t.test('grant, search, exclude, seal and save only the reviewed files',async()=>{
    await click('#browse')
    await until('document.querySelector("#projectRows button")')
    await fill('#projectSearch','absent')
    await check('!document.querySelector("#projectRows button")')
    await fill('#projectSearch','流光')
    await click('#projectRows button')
    await until('destination.value==="auto"')
    await check('dropTitle.textContent.includes("2 / 2") && !settings.hidden && options.hidden && keyArea.hidden')
    await check('!delivery.hidden && projectName.textContent==="流光" && saveTip.textContent.includes("Mock Drive")')
    await click('#switchProject')
    await check('document.querySelector("#library").open')
    await click('#dismiss')
    await click('#review','#choices label:nth-child(2) input','#apply')
    await click('#optionsToggle')
    await fill('#pass',password)
    await fill('#note','synthetic note')
    await click('#optionsToggle')
    await check('options.hidden && optionsSummary.textContent.includes("已附说明") && optionsSummary.textContent.includes("自定义口令")')
    assert.deepEqual(requests,['/api/grant','/api/scan'])
    await click('#make')
    await until('!ready.hidden && !receipt.hidden')
    firstCode=await run('receiptCode.textContent')
    await check('/ 发出 · [0-9A-F]{4}$/.test(receiptCode.textContent) &&document.querySelector("#status").getBoundingClientRect().bottom<=innerHeight')
    await check('!document.body.classList.contains("working")')
    assert.deepEqual(requests.slice(2),['/api/read','/api/save'])
    const dir=path.join(drive,'AgentSync','Personal')
    const names=await fs.readdir(dir)
    assert.equal(names.length,1)
    assert.match(names[0],/^AgentSync-.+-\d{8}-\d{4}-[0-9a-f]{8}\.agsync$/)
    assert.ok(firstCode.startsWith(names[0].slice(10,-30)+' · '),JSON.stringify([firstCode,names[0]]))
    archive=path.join(base,'manual.agsync')
    await fs.copyFile(path.join(dir,names[0]),archive)
    const packed=await fs.readFile(archive)
    for(const value of [password,'files stay local','synthetic note'])assert.equal(packed.includes(value),false)
    await run('window.confirm=()=>false')
    await click('#finish')
    await check('!ready.hidden && !receipt.hidden && pass.value.length>0')
    await run('window.confirm=()=>true')
    await click('#finish')
    await until('document.body.dataset.stage==="new" && !browse.disabled')
    await check('revoke.hidden && !finder.hidden && !receiptCode.textContent && !pass.value && !note.value')
    assert.equal(requests.at(-1),'/api/forget')
    await click('#browse')
    await until('document.querySelector("#projectRows button")')
    await click('#projectRows button')
    await until('destination.value==="auto"')
    await check('!pass.value && !note.value && options.hidden && !make.hidden')
    await click('#make')
    await until('!receipt.hidden && !ready.hidden')
    await check('pass.readOnly && pass.value.length>=32 && !copyPass.hidden && !keyArea.hidden && readyText.textContent.includes("Mock Drive")')
    await click('#editAgain')
    await check('!options.hidden && !pass.readOnly && !make.hidden && receipt.hidden && ready.hidden')
    await run('delete window.confirm')
  })

  await t.test('cancelling a delayed grant or changing tabs cannot revive stale results',async()=>{
    const pending=Promise.withResolvers()
    let calls=0
    await go(await listen(alice,()=>++calls===1?pending.promise:null))
    await click('#browse')
    await until('projectSearch.disabled')
    for(let i=0;i<100&&!calls;i++)await wait(10)
    assert.equal(calls,1)
    await click('#dismiss')
    await until('!browse.disabled')
    pending.resolve(drive)
    await click('#browse')
    await until('document.querySelector("#projectRows button")')
    await click('#projectRows button')
    await until('document.body.dataset.stage==="edit"')
    await check('autoDrive.disabled && destination.value==="disk" && saveTip.textContent.includes("未识别")')
    await click('#openTab','#findPacks','#newTab')
    await until('document.body.dataset.stage==="edit" && !document.body.classList.contains("working")')
    await check('incoming.hidden && unlockFields.hidden && !openTab.disabled')
    await click('#optionsToggle','#revoke')
    await until('revoke.hidden && !browse.disabled')
    await check('document.body.dataset.stage==="new" && projectRows.childElementCount===0')
  })

  await t.test('the receiver must unlock and confirm, with a local fallback if registration fails',async()=>{
    await go(b)
    await click('#openTab','#findPacks')
    await until('!unlockFields.hidden && document.body.dataset.stage==="unlock"')
    assert.equal(requests.at(-1),'/api/inbox')
    await check('incomingList.length===2')
    await run('incomingList.selectedIndex=[...incomingList.options].findIndex(o=>o.textContent.startsWith('+JSON.stringify(firstCode)+'));incomingList.dispatchEvent(new Event("change"))')
    await fill('#unlock','wrong fixture')
    await click('#decrypt')
    await until('restoreStatus.classList.contains("error")')
    await check('result.hidden && unlock.value.length===0')
    await fill('#unlock',password)
    await click('#decrypt')
    await until('!result.hidden')
    await check('outFiles.textContent.includes("a.txt") && !outFiles.textContent.includes("b.txt")')
    await assert.rejects(fs.stat(path.join(bob,'AgentSync')),{code:'ENOENT'})
    await check('!alternatives.open && !install.hidden && preview.textContent==="synthetic note"')
    await click('#addCodex')
    await until('!installed.hidden')
    await check('installStatus.textContent.includes("未能确认") && openCodex.protocol==="codex:"')
    await check('document.querySelector("#title").textContent.includes("已保存到本机")')
    const root=path.join(bob,'AgentSync','Projects','流光')
    assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),'files stay local')
    assert.deepEqual((await fs.readdir(root)).sort(),['.agentsync','a.txt'])
    await click('#forget')
    await check('preview.textContent==="" && unlockFields.hidden && incoming.hidden')
    await click('#newTab','#browse')
    await until('projectRows.textContent.includes("本机已恢复")')
    await click('#dismiss','#revoke')
    await until('!browse.disabled && revoke.hidden')
  })

  await t.test('an actual browser download decrypts to the two synthetic project files',async()=>{
    const folder=path.join(base,'downloads')
    await fs.mkdir(folder)
    await go(await listen(alice,()=>null))
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:folder})
    try{
      await click('#browse')
      await until('document.querySelector("#projectRows button")')
      await click('#projectRows button')
      await until('document.body.dataset.stage==="edit"')
      await click('#optionsToggle')
      await fill('#pass',password)
      await click('#optionsToggle','#make')
      await until('!ready.hidden')
      for(let i=0;i<100;i++){
        if((await fs.readdir(folder)).some(n=>n.endsWith('.agsync')))break
        await wait(40)
      }
      const names=await fs.readdir(folder)
      assert.equal(names.length,1)
      assert.match(names[0],/^AgentSync-.+-\d{8}-\d{4}-[0-9a-f]{8}\.agsync$/)
      const opened=await unseal(new Blob([await fs.readFile(path.join(folder,names[0]))]),password)
      assert.deepEqual(opened.files.map(f=>f.path),['a.txt','b.txt'])
      assert.equal(new TextDecoder().decode(opened.files[0].data),'files stay local')
      assert.equal(opened.chat,'')
    }finally{await send('Browser.setDownloadBehavior',{behavior:'deny'})}
  })

  await t.test('one Go without Drive starts one download and keeps the password available',async()=>{
    const start=requests.length
    await go(await listen(alice,()=>null))
    await run('window.downloadNames=[];HTMLAnchorElement.prototype.click=function(){downloadNames.push(this.download)}')
    await click('#browse')
    await until('document.querySelector("#projectRows button")')
    await click('#projectRows button')
    await until('document.body.dataset.stage==="edit"')
    await check('destination.value==="disk" && options.hidden && keyArea.hidden && goLabel.textContent.includes("下载")')
    await click('#make')
    await until('!ready.hidden && !make.disabled')
    await check('window.downloadNames.length===1 && downloadNames[0].endsWith(".agsync") && !copyPass.hidden && pass.readOnly && pass.value.length>=32')
    assert.deepEqual(requests.slice(start),['/api/grant','/api/scan','/api/read'])
    await click('#editAgain')
    await fill('#pass','too short')
    await click('#optionsToggle','#make')
    await check('!options.hidden && !keyArea.hidden && document.activeElement===pass && window.downloadNames.length===1')
    await fill('#pass',password)
    await click('#make')
    await until('!ready.hidden')
    await check('window.downloadNames.length===2 && copyPass.hidden && pass.type==="password"')
  })

  await t.test('manual files open in the same simple flow, cancelled custom save can be retried',async()=>{
    const start=requests.length
    await go(a)
    await run('window.showSaveFilePicker=async()=>{throw new DOMException("cancel","AbortError")}')
    await click('#manual')
    const {root}=await send('DOM.getDocument')
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#files'})
    await send('DOM.setFileInputFiles',{nodeId,files:[path.join(alice,'流光','a.txt')]})
    await until('document.body.dataset.stage==="edit"')
    await check('options.hidden && destination.value==="disk" && autoDrive.disabled && projectName.textContent==="a"')
    await run('destination.value="drive";destination.dispatchEvent(new Event("change"))')
    await click('#make')
    await until('!ready.hidden && document.querySelector("#status").classList.contains("error")')
    await check('!save.hidden && !fallback.hidden && !copyPass.hidden && pass.value.length>=32')
    await run('window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async blob=>{window.written=blob.size},close:async()=>{window.closedWriter=true}})})')
    await click('#save')
    await until('window.closedWriter')
    await check('window.written>56 && !document.querySelector("#status").classList.contains("error")')
    assert.equal(requests.length,start)
  })

  await t.test('a team download only includes the checked file and no conversation',async()=>{
    await go(a)
    const start=requests.length
    await run('window.downloadLog=[];HTMLAnchorElement.prototype.click=function(){window.downloadLog.push(this.download)}')
    await click('#setup')
    await check('document.querySelector("#sourcePanel #modePicker") && !team.hidden')
    await click('#team','#browse')
    await until('document.querySelector("#projectRows button")')
    await click('#projectRows button')
    await until('document.querySelector("#modal").open')
    await check('!document.querySelector("#choices input:checked") && transcript.hidden && destination.value==="disk" && autoDrive.disabled')
    await click('#choices input','#apply')
    await run('window.confirm=()=>false')
    await click('#make')
    await check('!pass.value && ready.hidden && !window.downloadLog.length')
    assert.deepEqual(requests.slice(start),['/api/grant','/api/scan'])
    await run('window.confirm=()=>true')
    await click('#make')
    await until('!ready.hidden && !make.disabled')
    await check('pass.readOnly && !copyPass.hidden && downloadLog.length===1 && downloadLog[0].startsWith("AgentSync-") && downloadLog[0].endsWith(".agsync") &&readyText.textContent.includes("1 个文件")')
    assert.deepEqual(requests.slice(start),['/api/grant','/api/scan','/api/read'])
    await click('#finish')
    await until('!browse.disabled && !finder.hidden && settings.hidden')
    await check('!pass.value && revoke.hidden && personal.getAttribute("aria-pressed")==="true"')
  })

  await t.test('a note can be shared with no project, permission, name, or preset passphrase',async()=>{
    await go(a)
    const start=requests.length
    await run('window.downloads=0; HTMLAnchorElement.prototype.click=()=>{window.downloads++}')
    await click('#setup')
    await fill('#note','notes only, no real data')
    await click('#make')
    await until('!ready.hidden')
    await check('downloads===1 && !copyPass.hidden && pass.readOnly && receipt.hidden')
    assert.equal(requests.length,start)
  })

  await t.test('Drive failure still offers an encrypted download and a copyable key',async()=>{
    await go(a)
    await click('#setup','#team','#browse')
    await until('document.querySelector("#projectRows button")')
    await click('#projectRows button')
    await until('document.querySelector("#modal").open')
    await check('autoDrive.disabled && transcript.hidden && !document.querySelector("#choices input:checked")')
    await click('#choices input','#apply','#optionsToggle','#personal')
    await check('dropTitle.textContent.includes("0 / 2") && !transcript.hidden')
    await click('#review','#choices input','#apply')
    // Simulate a vanished mount with no access to the actual machine's Drive.
    await fs.rename(drive,drive+'-detached')
    await click('#make')
    await until('!ready.hidden')
    await check('pass.value.length>=32 && !copyPass.hidden && receipt.hidden && !save.disabled')
    await check('!keyArea.hidden && pass.readOnly && !finishActions.hidden')
    await check('document.querySelector("#status").classList.contains("error")')
  })

  await t.test('standalone file opens offline with a static visual when WebGL is unavailable',async()=>{
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'HTMLCanvasElement.prototype.getContext=()=>null'})
    const count=requests.length
    await go(pathToFileURL(path.resolve('dist/AgentSync.html')).href)
    await check('["finder","manual","inbox"].every(id=>document.getElementById(id).hidden) && !document.getElementById("drop").hidden')
    await check('getComputedStyle(document.querySelector(".still")).display!=="none"')
    await click('#sample')
    await check('!settings.hidden && dropTitle.textContent.includes("3 / 3")')
    await click('#make')
    await until('!demoPreview.hidden')
    await click('#openTab')
    await check('!loadPack.hidden && inbox.hidden && unlockFields.hidden')
    const {root}=await send('DOM.getDocument')
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#pack'})
    await send('DOM.setFileInputFiles',{nodeId,files:[archive]})
    await until('!unlockFields.hidden')
    await fill('#unlock',password)
    await click('#decrypt')
    await until('!result.hidden')
    await check('install.hidden && alternatives.open && unzip.getBoundingClientRect().height>0 && onlyFiles.hidden && outFiles.textContent.includes("a.txt")')
    assert.equal(requests.length,count)
  })
  assert.deepEqual(errors,[])
})
