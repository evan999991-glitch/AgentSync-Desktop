import {icon} from './icons.js'
import {seal,unseal,snapshot,excluded,verifyPaths,limits,zipForDownload} from './archive.js'
import {parseTranscript} from './transcript.js'
import {startMotion} from './motion.js'

const $=id=>document.getElementById(id)
const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB'
const sum=rows=>rows.reduce((n,row)=>n+row.data.size,0)
const selected=()=>files.filter(f=>f.include)
const isTeam=()=>mode==='team'
const local=document.querySelector('meta[name="agentsync-local"]')?.content
const repository='https://github.com/evan999991-glitch/AgentSync-Desktop'
// Only explicit links leave the page. No project names, paths or content enter a URL.
$('repoLink').href=repository
$('ratingLink').href=repository+'/issues/new?template=rating.yml'
$('manualLink').href=repository+'/blob/main/GUIDE.md'
$('feedbackLink').href=$('ratingLink').href
$('bugLink').href=repository+'/issues/new?template=bug.yml'
$('edition').textContent=local?'本机工作台':'离线工作台'
let catalog=null,project=null,lookupId=0,sourceId=0,generated=false
const quick=()=>Boolean(project&&catalog&&!isTeam())
const packCode=name=>name.replace(/\.agsync$/i,'').replaceAll('-','').slice(-8).toUpperCase()
// Package names carry the project name and send time so several packs stay distinguishable.
const packLabel=value=>{
  const name=value.split(/[\\/]/).pop()
  const m=/^AgentSync-(.+)-\d{4}(\d{2})(\d{2})-(\d{2})(\d{2})-([0-9a-f]{4})[0-9a-f]{4}\.agsync$/i.exec(name)
  // The short code tells apart two packs of one project sent in the same minute.
  return m?m[1]+' · '+m[2]+'-'+m[3]+' '+m[4]+':'+m[5]+' 发出 · '+m[6].toUpperCase():packCode(name)
}
const nameLabel=n=>Array.from(n.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ._()+#-]/gu,' ').replace(/\s+/g,' ')).slice(0,40).join('').replace(/^[. ]+|[. ]+$/g,'')||'Project'
// The local server accepts at most 200 encoded characters for the Drive file label.
const labelHeader=n=>{
  let label=Array.from(nameLabel(n))
  while(encodeURIComponent(label.join('')).length>200)label.pop()
  return encodeURIComponent(label.join(''))
}
const packName=n=>{
  const d=new Date(),p=v=>String(v).padStart(2,'0')
  return 'AgentSync-'+nameLabel(n)+'-'+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes())+'-'+crypto.randomUUID().replaceAll('-','').slice(0,8)+'.agsync'
}
let mode='personal',files=[],skipped=0,log=null,pack=null,opened=null,ready=null,exportId=0,importId=0
let settingsOpen=false,example=false,moreOpen=false,exampleChanged=false
const motion=startMotion()
const sendTitle=$('title').firstChild.nodeValue,sendSubtitle=$('subtitle').textContent
const trial=()=>example&&$('destination').value==='trial'
const password=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('').match(/.{8}/g).join('-')
function summarize(){
  const count=log?.messages.filter(m=>m.include).length||0
  const summary=[]
  if($('note').value.trim())summary.push('已附说明')
  if(count)summary.push('对话 '+count+' 条')
  if($('pass').value&&!trial())summary.push(generated?'随机口令':'自定义口令')
  $('optionsSummary').textContent=summary.join(' · ')||(trial()?'查看示例说明':'说明、口令、团队')
  $('keyNote').textContent=$('pass').value?'请单独保存口令，接收时需要用到。':'自动生成口令，完成后请单独保存。'
  $('projectName').textContent=$('name').value.trim()||'未命名项目'
}
function bringIntoView(node){
  node.scrollIntoView({block:'nearest',behavior:document.body.classList.contains('paused')?'instant':'smooth'})
}
function showSource(){
  const receiving=$('create').hidden
  $('direction').textContent=receiving?'接收项目':'发送项目'
  $('localState').textContent=receiving?(opened?'已解密':pack?'待解密':'等待交接包'):
    trial()?'示例模式':isTeam()?'团队协作':project?'本机项目':files.length?'手动添加':
    catalog?'已授权项目列表':local?'尚未授权':'仅手动添加'
}
function layout(){
  const receive=$('create').hidden
  const chosen=!!files.length,editing=settingsOpen||chosen||isTeam(),sent=!!ready
  const expanded=editing&&!sent&&(moreOpen||!chosen)
  $('sourcePanel').hidden=sent
  $('settings').hidden=!editing&&!sent
  $('sourceHead').hidden=!editing||chosen
  const modes=$('modePicker')
  // If someone opened settings first, let them pick team mode before choosing files.
  if(editing&&!chosen&&!sent){
    if(modes.parentElement!==$('sourcePanel'))$('sourceHead').after(modes)
  }else if(modes.parentElement!==$('options'))$('options').prepend(modes)
  $('setup').hidden=editing
  $('fold').hidden=isTeam()
  $('finder').hidden=!local||chosen
  $('manual').hidden=!local||chosen
  $('sample').hidden=chosen
  const permissionTools=chosen?$('options'):$('sourcePanel').querySelector('.sourceTools')
  if($('revoke').parentElement!==permissionTools)permissionTools.append($('revoke'))
  $('switchProject').hidden=example
  $('optionsToggle').hidden=!chosen||sent
  $('optionsToggle').setAttribute('aria-expanded',String(expanded))
  $('options').hidden=!expanded
  $('delivery').hidden=sent||(trial()&&!expanded)
  $('teamNotice').hidden=!isTeam()||sent
  $('keyArea').hidden=trial()||(!expanded&&!sent)
  $('keyNote').hidden=trial()||sent||expanded
  $('generate').hidden=sent
  $('pass').readOnly=sent
  $('finishActions').hidden=!sent
  $('finish').textContent=trial()?'选择自己的项目':'完成并返回首页'
  $('finish').className=trial()?'primary':'subtle'
  $('editAgain').textContent=trial()?'返回示例':'返回修改'
  $('make').hidden=sent
  $('ready').hidden=!sent
  $('taskTitle').hidden=sent
  $('taskTitle').textContent=trial()?'本页体验':'保存位置'
  showSource()
  summarize()
  let title=sendTitle,subtitle=sendSubtitle,stage='new'
  if(receive){
    stage=opened?'preview':pack?'unlock':'receive'
    title=opened?'确认项目':pack?'输入口令':'接收项目'
    subtitle=opened?'检查内容，再保存到这台电脑。':pack?'使用发送时保存的口令，在这台电脑上解密。':local?'从 Google Drive 查找，或直接打开交接包。':'选择收到的交接包，在这台电脑上解密。'
    $('backToInbox').hidden=!local||!pack||!$('incoming').hidden
  }else if(sent){
    stage='sent'
    title=trial()?'示例已接收':'加密完成'
    subtitle=trial()?'这是另一台电脑可以看到的项目和进度。':'在另一台电脑上，用这个口令接收项目。'
  }else if(editing){
    stage='edit'
    title=trial()?'体验一次换机':chosen?'准备发送':'交接设置'
    subtitle=trial()?'点 Go，在本页体验发送和接收，不会写入网盘。':isTeam()?'只发送你勾选的文件，口令请单独告诉队友。':
      chosen?'确认文件和保存位置，点 Go 即可。':'可以选项目，也可以只发送一段说明。'
  }
  $('title').firstChild.nodeValue=title
  $('subtitle').textContent=subtitle
  motion.stage(stage,isTeam()&&!receive,receive?!!opened:sent)
}
$('setup').onclick=()=>{settingsOpen=true;layout();$('personal').focus({preventScroll:true})}
$('fold').onclick=()=>{settingsOpen=false;layout();$('setup').focus({preventScroll:true})}
$('optionsToggle').onclick=()=>{
  moreOpen=!moreOpen
  layout()
  if(moreOpen)motion.reveal($('options'))
  else bringIntoView($('make'))
}
$('switchProject').onclick=()=>{
  if(project)return $('browse').click()
  manual($('drop').hidden)
  if(!$('drop').hidden)motion.reveal($('drop'))
}
function status(message='',error=false,id='status'){
  $(id).textContent=message
  $(id).classList.toggle('error',error)
  if(error&&message)bringIntoView($(id))
}
function invalidate(){
  exportId++
  const wasReady=!!ready
  ready=null
  for(const id of ['demoName','demoNote','demoFiles','demoCount'])$(id).textContent=''
  $('demoPreview').hidden=true
  $('readyText').textContent=''
  $('receipt').hidden=true
  $('receiptCode').textContent=''
  $('ready').hidden=true
  $('make').hidden=false
  if(!$('create').hidden)motion.done(false)
  status()
  if(wasReady)layout()
}
function failure(err,id='status'){
  if(id==='status'&&$('settings').hidden){settingsOpen=true;layout()}
  const msg=err.name==='AbortError'?'已取消，可以重新选择。':err instanceof DOMException?'无法读取或保存文件。请检查权限，或改用浏览器下载。':err.message
  status(msg,true,id)
}
function showPass(visible){
  $('pass').type=visible?'text':'password'
  $('eye').setAttribute('aria-label',visible?'隐藏口令':'显示口令')
  icon($('eye').firstElementChild,visible?'hide':'eye')
}
function tabs(restore){
  if(restore===$('create').hidden)return
  sourceId++
  $('newTab').setAttribute('aria-pressed',!restore)
  $('openTab').setAttribute('aria-pressed',restore)
  $('create').hidden=restore
  $('restore').hidden=!restore
  showPass(false)
  if(!restore)resetRestore()
  layout()
}
$('newTab').onclick=()=>tabs(false)
$('openTab').onclick=()=>tabs(true)
for(const id of ['name','pass','note'])$(id).oninput=()=>{
  if(example)exampleChanged=true
  invalidate()
  if(id==='pass'){generated=false;passHint()}
  $('noteCount').textContent=$('note').value.length+' / 32000'
  summarize()
}
function passHint(){
  $('pass').placeholder='留空自动生成，或输入至少 12 个字符'
  $('copyPass').hidden=!generated
  $('copyPass').className=ready?'primary':'link'
  $('passTip').classList.toggle('generated',generated)
  $('passTip').textContent=generated?'请单独保存口令，遗失后无法找回。':ready?'这是你设置的口令，请单独保存。':'留空会自动生成，遗失后无法找回。'
  summarize()
}
$('copyPass').onclick=async()=>{
  const value=$('pass').value
  if(!generated||!value)return
  try{
    await navigator.clipboard.writeText(value)
    if(generated&&value===$('pass').value)$('passTip').textContent='已复制口令。请立即存入密码管理器，勿放在交接包旁。'
  }catch{
    if(generated&&value===$('pass').value){
      showPass(true)
      $('pass').select()
      $('passTip').textContent='已选中口令，请手动复制并单独保存。'
    }
  }
}
$('eye').onclick=()=>showPass($('pass').type==='password')
$('generate').onclick=()=>{
  if(ready&&!confirm('请先单独保存原口令。生成新口令会清空本页的加密包，已保存的包仍需原口令才能打开。继续吗？'))return
  invalidate()
  $('pass').value=password()
  showPass(true)
  generated=true
  passHint()
  $('pass').select()
  status('已生成新口令，请单独保存。')
}
function scope(next){
  if(mode===next)return
  invalidate()
  mode=next
  sourceId++
  generated=false
  log=null
  $('pass').value=''
  showPass(false)
  // Never inherit a personal note or a selection when crossing a trust boundary.
  $('note').value=''
  $('note').oninput()
  files.forEach(f=>{f.include=false})
  $('personal').setAttribute('aria-pressed',!isTeam())
  $('team').setAttribute('aria-pressed',isTeam())
  $('transcript').hidden=isTeam()
  $('teamNotice').hidden=!isTeam()
  $('scopeNote').textContent=isTeam()?'逐个勾选文件，下载后交给队友，或自选共享目录。':'用同一口令在另一台电脑解密。'
  setDestination()
  refresh()
  if(files.length)status('已切换模式，请重新勾选文件并填写说明。')
}
$('team').onclick=()=>changeScope('team')
$('personal').onclick=()=>changeScope('personal')
function changeScope(next){
  if(mode===next)return
  if(($('note').value||$('pass').value||log||ready)&&!confirm('切换模式会清除本页的说明、对话、口令和未保存的加密包，并取消勾选所有文件。继续吗？'))return
  scope(next)
}
function setDestination(){
  const auto=Boolean(quick()&&catalog.drive)
  $('trialTarget').disabled=$('trialTarget').hidden=!example
  $('pickDrive').disabled=$('pickDrive').hidden=typeof window.showSaveFilePicker!=='function'
  $('autoDrive').disabled=$('autoDrive').hidden=!auto
  $('destination').value=example?'trial':auto?'auto':'disk'
  drive()
  passHint()
}
function drive(){
  $('save').className='primary'
  $('save').hidden=trial()
  const sync=$('destination').value==='drive'
  const auto=$('destination').value==='auto'
  icon($('driveIcon'),sync||auto?'drive':'folder')
  $('saveTip').classList.toggle('auto',auto)
  $('goLabel').textContent=trial()?'Go · 体验发送与接收':auto?'Go · 加密并保存到 Drive':sync?'Go · 加密并选择位置':'Go · 加密并下载'
  $('saveTip').hidden=trial()
  if(trial()){$('fallback').hidden=true;return}
  if(auto){
    $('saveTip').textContent='将自动写入 '+catalog.drive
    $('save').textContent='下载加密包'
    $('fallback').hidden=true
    return
  }
  $('saveTip').textContent=sync?'可选择网盘或共享文件夹。':'下载后，把加密包传到另一台电脑。'
  $('save').textContent=sync?'选择位置并保存':'重新下载加密包'
  $('fallback').hidden=!sync||!window.showSaveFilePicker
  if(quick()&&!catalog.drive)$('saveTip').textContent='未识别到唯一的 Drive 目录。'+$('saveTip').textContent
}
$('destination').onchange=()=>{
  invalidate()
  drive()
  layout()
}
setDestination()

async function api(action,payload={},extra={}){
  const binary=['save','restore','restoreCodex'].includes(action)
  const response=await fetch('/api/'+action,{
    method:'POST',redirect:'error',credentials:'omit',
    headers:{...extra,'X-AgentSync':local,'Content-Type':binary?'application/octet-stream':'application/json'},
    body:binary?payload:JSON.stringify(payload)
  }).catch(()=>{throw Error('无法连接 AgentSync，请检查本机程序是否仍在运行。')})
  if(!response.ok)throw Error((await response.json()).error||'本机请求失败。')
  return action==='read'||action==='receive'?response.blob():response.json()
}
const initialHint=$('finderHint').textContent
const initialTitle=$('finderTitle').textContent
function manual(open){
  $('drop').hidden=!open
  $('manual').setAttribute('aria-expanded',String(open))
  $('manualText').textContent=open?'收起手动添加':'手动添加'
}
function finder(){
  showSource()
  if(!local)return
  $('finderTitle').textContent=project?.name||(catalog?'本机 Codex · '+catalog.projects.length+' 个项目':initialTitle)
  $('finderHint').textContent=project?project.root+'\n'+$('dropTitle').textContent+' · '+$('stats').textContent:
    catalog?'可按项目名称或路径搜索。点 Go 才读取入选文件。':initialHint
  $('browseText').textContent=project?'切换项目':catalog?'选择项目':'允许并选择'
  $('revoke').hidden=!catalog
  manual(!$('drop').hidden)
}
if(local)manual(false)
$('manual').onclick=()=>{
  manual($('drop').hidden)
  if(!$('drop').hidden)motion.reveal($('drop'))
}
function renderProjects(){
  const query=$('projectSearch').value.trim().toLowerCase()
  const results=catalog.projects.filter(p=>(p.name+' '+p.root).toLowerCase().includes(query))
  const list=$('projectRows')
  list.replaceChildren()
  for(const [kind,label] of [['sidebar','Codex 侧栏'],['received','本机已恢复'],['known','其他目录']]){
    const rows=results.filter(p=>p.kind===kind)
    if(!rows.length)continue
    const title=document.createElement('h3')
    title.textContent=label+' · '+rows.length
    list.append(title)
    for(const p of rows){
      const button=document.createElement('button'),mark=document.createElement('i')
      const copy=document.createElement('span'),name=document.createElement('strong'),root=document.createElement('small')
      icon(mark,'folder')
      name.textContent=p.name
      root.textContent=p.root
      copy.append(name,root)
      button.append(mark,copy)
      button.onclick=()=>scan(p)
      list.append(button)
    }
  }
  list.scrollTop=0
  status(results.length?'选择项目以检查文件清单。':query?'没有匹配项，请换个关键词。':'没有找到项目，请关闭列表后手动添加。',false,'projectMessage')
}
$('projectSearch').oninput=renderProjects
function closeLibrary(){
  lookupId++
  if(!catalog)disconnect()
  $('library').close()
  $('projectRows').replaceChildren()
  $('projectSearch').value=''
  $('projectSearch').disabled=false
  status('',false,'projectMessage')
}
$('dismiss').onclick=closeLibrary
$('library').oncancel=e=>{e.preventDefault();closeLibrary()}
$('browse').onclick=async()=>{
  const stamp=++lookupId
  sourceId++
  $('finderError').textContent=''
  $('library').showModal()
  if(!catalog){
    $('projectSearch').disabled=true
    status('正在查找本机项目与 Drive 目录…',false,'projectMessage')
    try{
      const data=await api('grant')
      if(stamp!==lookupId)return
      catalog=data
      finder()
    }catch(e){
      if(stamp===lookupId)failure(e,'projectMessage')
      return
    }
  }
  $('projectSearch').disabled=false
  renderProjects()
  motion.rows($('projectRows'))
  $('projectSearch').focus()
}
function clearSource(){
  sourceId++
  files=[]
  project=null
  example=exampleChanged=moreOpen=false
  settingsOpen=false
  log=null
  generated=false
  $('name').value=$('pass').value=$('note').value=''
  $('note').oninput()
  showPass(false)
  manual(!local)
  setDestination()
  refresh()
}
function replaceOK(action='替换项目'){
  if(example&&!exampleChanged&&trial()&&!$('pass').value)return true
  return !($('note').value||log||$('pass').value||ready)||confirm(action+'会清除本页的说明、对话、口令和未保存的加密包。继续吗？')
}
async function scan(p){
  if((files.length||ready)&&!replaceOK())return
  if(files.length||ready)clearSource()
  const stamp=++lookupId
  $('projectSearch').disabled=true
  $('projectRows').replaceChildren()
  status('正在检查 '+p.name+' 的文件清单…',false,'projectMessage')
  try{
    const {items,skipped,project:link}=await api('scan',{id:p.id})
    if(stamp!==lookupId)return
    closeLibrary()
    useFiles(items.map(({id,path,size})=>({path,localId:id,data:{size}})),p.name,{...p,link},skipped)
  }catch(e){
    if(stamp!==lookupId)return
    $('projectSearch').disabled=false
    renderProjects()
    failure(e,'projectMessage')
  }
}
$('revoke').onclick=async()=>{
  if(project&&!replaceOK('断开授权'))return
  lookupId++
  catalog=null
  if(project)clearSource()
  finder()
  await disconnect()
}
async function disconnect(){
  $('browse').disabled=$('revoke').disabled=true
  try{await api('forget');$('finderError').textContent=''}
  catch(e){status('本页已清空，无法确认服务已断开。请关闭本机服务。',true,'finderError')}
  finally{$('browse').disabled=$('revoke').disabled=false}
}

// Mirror only the selected metadata. Local file contents still require Go.
function fileSummary(active){
  const rows=$('fileRows')
  rows.replaceChildren()
  $('fileSummary').hidden=!files.length
  $('listCount').textContent=active.length>5?'显示前 5 个，共 '+active.length+' 个':active.length+' 个'
  for(const file of active.slice(0,5)){
    const row=document.createElement('li'),mark=document.createElement('i')
    const name=document.createElement('bdi'),size=document.createElement('small')
    icon(mark,'file')
    name.title=name.textContent=file.path
    size.textContent=bytes(file.data.size)
    row.append(mark,name,size)
    rows.append(row)
  }
  if(files.length&&!active.length){
    const empty=document.createElement('li')
    empty.textContent='点击「选择要发送的文件」逐个勾选。'
    rows.append(empty)
  }
}
function refresh(){
  const active=selected()
  fileSummary(active)
  $('name').placeholder=files.length?'填写项目名称':'留空将使用「交接说明」'
  $('dropTitle').textContent=files.length?'已选 '+active.length+' / '+files.length+' 个文件':'将项目文件夹拖到这里'
  $('stats').textContent=files.length?bytes(sum(active))+' · 自动排除 '+skipped+' 项':'最多 1,500 个文件，合计 64 MiB'
  $('selected').hidden=!files.length
  $('projectStats').textContent=(example?'示例 · ':'')+(active.length===files.length?files.length:active.length+' / '+files.length)+' 个文件 · '+bytes(sum(active))+(skipped?' · 排除 '+skipped+' 项':'')
  $('projectName').title=project?.root||''
  $('review').textContent=files.length&&!active.length?'选择要发送的文件':'查看文件'
  $('clear').textContent=example?'退出示例':project?'返回':'清空文件'
  $('folderBtn').textContent=files.length?'更换文件夹':'选择文件夹'
  $('filesBtn').textContent=files.length?'重新选文件':'选择文件'
  $('logHint').textContent=log?(log.source==='codex'?'Codex':'Claude Code')+' · 已选 '+log.messages.filter(m=>m.include).length+' 条消息':'可选 · 只加入你勾选的消息'
  $('importLog').textContent=log?'选择对话':'选择对话文件'
  $('removeLog').hidden=!log
  finder()
  layout()
}
function modal(title,help){
  $('modalTitle').textContent=title
  $('help').hidden=!help
  $('chooser').hidden=help
  $('modal').showModal()
  if(!help)motion.rows($('choices'))
}
$('guide').onclick=()=>modal('使用指南',true)
$('close').onclick=()=>$('modal').close()
$('modal').onclose=()=>{
  $('choices').replaceChildren()
  $('search').value=''
  $('apply').onclick=$('none').onclick=$('search').oninput=null
}
function chooseRows(rows,kind){
  const chat=kind==='chat'
  const draft=rows.map(r=>Boolean(r.include))
  const list=$('choices')
  const count=()=>{$('number').textContent='已选 '+draft.filter(Boolean).length+' / '+rows.length}
  function render(){
    const query=$('search').value.toLowerCase()
    const fragment=document.createDocumentFragment()
    rows.forEach((r,i)=>{
      const text=chat?(r.role==='user'?'你':'助手')+' · '+r.text:r.path+'  ·  '+bytes(r.data.size)
      if(!text.toLowerCase().includes(query))return
      const label=document.createElement('label'),box=document.createElement('input')
      box.type='checkbox'
      box.checked=draft[i]
      box.onchange=()=>{draft[i]=box.checked;count()}
      label.append(box,document.createTextNode(text))
      fragment.append(label)
    })
    list.replaceChildren(fragment)
    if(!list.children.length)list.textContent='没有匹配项'
    count()
  }
  $('search').value=''
  $('search').oninput=render
  $('none').onclick=()=>{draft.fill(false);render()}
  $('chooseHint').textContent=chat?'只勾选需要的消息，注意密钥和个人信息。':'自动排除 .git、node_modules、.env 等。最多 1,500 个文件、共 64 MiB，请核对内容。'
  if(!chat&&project)$('chooseHint').textContent=project.root+'\n'+$('chooseHint').textContent
  $('apply').onclick=()=>{
    rows.forEach((r,i)=>{r.include=draft[i]})
    invalidate()
    refresh()
    $('modal').close()
  }
  render()
  modal(chat?'选择对话节选':'检查文件清单',false)
}
function useFiles(items,name,origin=null,ignored=0,isExample=false){
  const valid=items.filter(f=>!excluded(f.path)&&!/(^|\/)\.agentsync(?:\/|$)/i.test(f.path))
  if(!valid.length)throw new Error('没有可打包的文件，请检查选择范围或排除规则。')
  verifyPaths(valid.map(f=>f.path))
  if(files.length||ready){
    if(!replaceOK())return
    clearSource()
  }
  sourceId++
  invalidate()
  project=origin
  example=isExample
  moreOpen=false
  manual(false)
  setDestination()
  skipped=ignored+items.length-valid.length
  files=valid.sort((a,b)=>a.path.localeCompare(b.path))
  const initial=!isTeam()&&files.length<=limits.files&&sum(files)<=limits.data
  files.forEach(f=>{f.include=initial})
  if(name)$('name').value=name.slice(0,100)
  refresh()
  if(!initial)chooseRows(files,'file')
}
function inputFiles(input){
  const data=Array.from(input.files)
  if(input instanceof HTMLInputElement)input.value=''
  if(!data.length)return
  const directory=data[0].webkitRelativePath?.split('/')[0]
  if(directory&&(excluded(directory)||directory.toLowerCase()==='.agentsync'))throw Error('该目录包含敏感数据或属于排除范围，请重新选择。')
  useFiles(data.map(f=>({data:f,path:f.webkitRelativePath?.split('/').slice(1).join('/')||f.name})),directory||data[0].name.split('.')[0]||'Project')
}
for(const id of ['folder','files']){
  $(id+'Btn').onclick=()=>$(id).click()
  $(id).onchange=()=>{try{inputFiles($(id))}catch(e){failure(e)}}
}
$('review').onclick=()=>chooseRows(files,'file')
$('clear').onclick=()=>{
  if(project||example){
    if(!replaceOK(example?'退出示例':'返回首页'))return
    clearSource()
  }else{
    sourceId++
    files=[]
    settingsOpen=true
    invalidate()
    refresh()
    status('已清空文件。可保留说明单独导出，选择其他项目时请核对内容。')
  }
  manual(!local)
}
function droppable(node,handler,target){
  node.ondragover=e=>{e.preventDefault();node.classList.add('over')}
  node.ondragleave=()=>node.classList.remove('over')
  node.ondrop=async e=>{
    e.preventDefault();node.classList.remove('over')
    try{await handler(e.dataTransfer)}catch(err){failure(err,target)}
  }
}
droppable($('drop'),async transfer=>{
  const stamp=++sourceId
  const entries=Array.from(transfer.items||[],t=>t.webkitGetAsEntry?.()).filter(Boolean)
  if(!entries.length)return inputFiles(transfer)
  if(entries.length===1&&entries[0].isDirectory&&(excluded(entries[0].name)||entries[0].name.toLowerCase()==='.agentsync'))throw Error('不能打包此目录。')
  const items=[]
  async function visit(entry,prefix,depth){
    if(depth>40||items.length>5000)throw new Error('所选目录太大，请选择一个子目录。')
    const path=prefix+entry.name
    if(entry.isFile){
      if(excluded(path)){items.push({path});return}
      items.push({path,data:await new Promise((ok,no)=>entry.file(ok,no))})
    }else if(entry.isDirectory){
      if(depth&&excluded(path)){items.push({path});return}
      const reader=entry.createReader()
      for(;;){
        const sub=await new Promise((ok,no)=>reader.readEntries(ok,no))
        if(!sub.length)break
        for(const child of sub)await visit(child,depth===0?'':path+'/',depth+1)
      }
    }
  }
  for(const entry of entries)await visit(entry,'',entries.length===1?0:1)
  if(stamp!==sourceId||$('create').hidden||$('make').disabled)return
  useFiles(items,entries.length===1?entries[0].name:'Project')
})
$('sample').onclick=()=>{
  if((files.length||log||$('note').value||$('pass').value||ready)&&!confirm('载入示例将替换当前内容，继续吗？'))return
  clearSource()
  $('note').value='首页配色已定。请先检查文件，再把天气卡片改成适合电脑宽屏的双栏布局。'
  $('note').oninput()
  const exampleFiles=[
    ['index.html','<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="sky.css"><h1>晴天 · 22°C</h1>'],
    ['sky.css','body { background: #ebf5ff; color: #234168; padding: 2em; }'],
    ['README.md','# Sky Notes\nA small weather card demo.'],['.env','EXAMPLE_ONLY'],['node_modules/demo/index.js','']
  ]
  useFiles(exampleFiles.map(([path,text])=>({path,data:new Blob([text])})),'Sky Notes',null,0,true)
  if(!isTeam()){
    log={source:'codex',messages:[{role:'user',text:'给天气卡片加一点蓝色。',include:false},{role:'assistant',text:'已修改 sky.css，背景为淡蓝色。',include:false}]}
    refresh()
  }
  status()
}
$('importLog').onclick=()=>{
  if(log)return chooseRows(log.messages,'chat')
  $('log').click()
}
$('log').onchange=async()=>{
  const file=$('log').files[0]
  $('log').value=''
  if(!file||isTeam())return
  const stamp=++sourceId
  try{
    if(file.size>16*1024*1024)throw Error('对话文件超过 16 MiB，请选较小的文件或手动填写摘要。')
    const result=parseTranscript(await file.text())
    if(isTeam()||stamp!==sourceId||$('create').hidden||$('make').disabled)return
    if(!result.messages.length)throw Error('未识别到可用的 Codex 或 Claude Code 消息。')
    if(result.messages.length>4000)throw Error('消息超过 4,000 条，请选择较短的对话。')
    invalidate()
    if(example)exampleChanged=true
    log=result;refresh();chooseRows(log.messages,'chat')
  }catch(e){failure(e)}
}
$('removeLog').onclick=()=>{log=null;invalidate();refresh()}
function download(blob,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
async function materialize(active){
  const raw=await api('read',{ids:active.map(f=>f.localId)})
  if(raw.type!=='application/octet-stream'||raw.size!==sum(active))throw Error('文件大小与清单不符，请重新选择。')
  let offset=0
  return active.map(({path,data})=>{
    const start=offset
    offset+=data.size
    return {path,data:raw.slice(start,offset)}
  })
}
function invalidOption(field,message){
  moreOpen=true
  layout()
  $(field).focus()
  status(message,true)
}
function previewExample(result){
  $('demoName').textContent=result.name
  $('demoNote').textContent=[result.note,result.chat].filter(Boolean).join('\n\n')
  $('demoCount').textContent='查看已解密的 '+result.files.length+' 个文件'
  $('demoFiles').textContent=result.files.map(f=>f.path+' · '+bytes(f.data.length)).join('\n')
  $('demoPreview').querySelector('details').open=false
  $('demoPreview').hidden=false
}
$('make').onclick=async()=>{
  const active=selected(),name=$('name').value.trim()||(!files.length?'交接说明':''),note=$('note').value.trim()
  const chat=isTeam()?'':(log?.messages||[]).filter(m=>m.include).map(m=>(m.role==='user'?'用户':'助手')+'\n'+m.text).join('\n\n')
  if(!name)return invalidOption('name','请填写项目名称。')
  if(files.length&&!active.length)return chooseRows(files,'file')
  if(!active.length&&!note&&!chat)return status('请先选择项目文件或填写交接说明。',true)
  if(active.length>limits.files)return status('最多选择 1,500 个文件，请在清单中减少文件。',true)
  if(sum(active)>limits.data)return status('文件合计超过 64 MiB，请在清单中减少文件。',true)
  if(chat.length>limits.chat)return status('对话节选超过 20 万字符，请减少所选消息。',true)
  if(!window.crypto?.subtle)return status('请通过本机 localhost 或 HTTPS 打开本工具。',true)
  const demo=trial(),automatic=!$('pass').value
  if(!demo&&!automatic&&$('pass').value.trim().length<12)return invalidOption('pass','请设置至少 12 个字符的口令，或清空后自动生成。')
  if(isTeam()&&!demo&&!confirm('将发送 '+active.length+' 个文件和交接说明，不含对话。确认内容适合分享吗？'))return
  // Trial keys stay in memory only and never become part of a real transfer.
  const key=demo||automatic?password():$('pass').value
  const stamp=++exportId
  sourceId++
  const auto=quick()&&catalog.drive&&$('destination').value==='auto'
  const finish=motion.work($('make'))
  $('make').disabled=$('browse').disabled=$('openTab').disabled=$('review').disabled=true
  status(project?'正在读取入选文件…':'正在本机加密…')
  try{
    const data=project?await materialize(active):active
    if(stamp!==exportId)return
    status('正在本机加密…')
    const blob=await seal({name,mode,note,chat,source:chat?log.source:'none',files:data,...(project?.link?{project:project.link}:{})},key)
    if(stamp!==exportId)return
    let message=active.length+' 个文件 · '+bytes(blob.size)+'。'
    status()
    if(demo){
      status('正在本页解密示例…')
      const result=await unseal(blob,key)
      if(stamp!==exportId)return
      previewExample(result)
      message='已在本页解密 '+result.files.length+' 个文件，没有上传或写入磁盘。'
      status()
    }else if(auto){
      $('create').inert=true
      status('正在写入 Drive 同步目录…')
      try{
        const {location}=await api('save',blob,{'X-AgentSync-Label':labelHeader(name)})
        message='已保存到 '+location
        $('receiptCode').textContent=packLabel(location)
        $('receipt').hidden=false
        $('save').textContent='下载备用副本'
        $('save').className='link full'
        status('请在 Drive 客户端确认同步完成后再关机。')
      }catch{
        status('未能确认 Drive 写入成功，请下载加密包并检查同步目录。',true)
      }
    }
    if(stamp!==exportId)return
    ready=demo?{demo:true}:{blob,filename:packName(name)}
    if(!demo&&automatic){
      $('pass').value=key
      generated=true
    }
    $('readyText').textContent=message
    passHint()
    showPass(generated&&!demo)
    layout()
    window.scrollTo(0,0)
    if(!demo&&!auto){
      if($('destination').value==='drive')await saveAs()
      else saveLocal()
    }
  }catch(e){if(stamp===exportId)failure(e)}
  finally{
    finish()
    $('create').inert=false
    $('make').disabled=$('openTab').disabled=$('review').disabled=false
    $('browse').disabled=$('revoke').disabled
  }
}
function saveLocal(){
  if(!ready?.blob)return
  download(ready.blob,ready.filename)
  $('save').className='link full'
  $('save').textContent='重新下载加密包'
  status('已请求下载，请将 .agsync 文件传到另一台电脑。')
}
$('fallback').onclick=saveLocal
async function saveAs(){
  if(!ready?.blob)return
  if($('destination').value!=='drive'||!window.showSaveFilePicker)return saveLocal()
  const item=ready
  try{
    const handle=await window.showSaveFilePicker({id:mode,suggestedName:item.filename,types:[{description:'AgentSync',accept:{'application/octet-stream':['.agsync']}}]})
    if(item!==ready)return
    const writer=await handle.createWritable()
    await writer.write(item.blob)
    await writer.close()
    if(ready===item){
      $('save').textContent='另存一份'
      $('save').className='link full'
      status('已保存到所选目录。使用网盘时请确认同步进度。')
    }
  }catch(e){if(ready===item)failure(e)}
}
$('save').onclick=saveAs
$('editAgain').onclick=()=>{
  if(!ready)return
  moreOpen=generated
  invalidate()
  drive()
  passHint()
  window.scrollTo(0,0)
}
$('finish').onclick=async()=>{
  if(!ready)return
  const confirmed=trial()?replaceOK('退出示例'):confirm('已单独保存口令了吗？返回首页会清除本页内容并断开授权，已保存的文件不会删除。')
  if(!confirmed)return
  const wasGranted=!!catalog
  catalog=null
  clearSource()
  if(isTeam())scope('personal')
  window.scrollTo(0,0)
  if(wasGranted)await disconnect()
}
let inboxId=0,loadedPacks=[],savingProject=false
const filePrompt=$('fileTitle').textContent
if(local){
  $('inbox').hidden=false
  $('manualReceive').hidden=true
  $('receiveStep').textContent='查找 Drive 已同步的交接包，或手动选择团队共享的文件。'
  $('saveStep').textContent='点击「保存并加入 Codex」，无需选择目录。只想用文件也可单独保存。'
  $('unzip').className='outline full'
}else{
  $('alternatives').open=true
  $('alternatives').querySelector('summary').hidden=true
}
function clearResult(){
  importId++
  opened=null
  $('decrypt').disabled=false
  for(const id of ['restoredName','restoredStats','preview','outFiles','installedName','installedPath','openHint'])$(id).textContent=''
  $('openCodex').removeAttribute('href')
  $('copyPath').textContent='复制文件夹路径'
  $('copyPrompt').textContent='复制这句话'
  $('unlock').value=''
  $('steps').hidden=$('receivePanel').hidden=false
  $('result').hidden=$('continuePanel').hidden=$('installed').hidden=true
  status('',false,'installStatus')
  $('installStatus').classList.remove('warning')
  status('',false,'restoreStatus')
}
function clearInbox(){
  inboxId++
  if(loadedPacks.length||$('findPacks').disabled)api('clearInbox').catch(()=>{})
  loadedPacks=[]
  $('incomingList').replaceChildren()
  $('incoming').hidden=true
  $('findPacks').disabled=false
  $('findText').textContent='允许并查找'
  status('',false,'inboxStatus')
}
function resetRestore(){
  clearInbox()
  clearResult()
  pack=null
  $('unlockFields').hidden=true
  $('fileTitle').textContent=filePrompt
  layout()
}
$('closeInbox').onclick=resetRestore
$('backToInbox').onclick=resetRestore
function selectIncoming(){
  clearResult()
  pack=loadedPacks[$('incomingList').selectedIndex]
  $('unlockFields').hidden=!pack
  $('steps').hidden=true
  $('fileTitle').textContent='或手动选择其他交接包'
  layout()
  $('unlock').focus({preventScroll:true})
  bringIntoView($('decrypt'))
}
$('incomingList').onchange=selectIncoming
$('findPacks').onclick=async()=>{
  const stamp=++inboxId
  clearResult()
  pack=null
  $('unlockFields').hidden=true
  layout()
  loadedPacks=[]
  $('fileTitle').textContent=filePrompt
  $('incoming').hidden=true
  $('incomingList').replaceChildren()
  $('findPacks').disabled=true
  const finish=motion.work($('findPacks'))
  status('正在查找同步目录…',false,'inboxStatus')
  try{
    const {items}=await api('inbox')
    if(stamp!==inboxId)return
    loadedPacks=items
    $('findText').textContent='刷新列表'
    if(!items.length)return status('还没有交接包，请检查 Drive 同步进度，或手动选择文件。',false,'inboxStatus')
    for(const row of items){
      const when=new Date(row.mtime).toLocaleString('zh-CN',{hour12:false})
      const option=document.createElement('option')
      option.textContent=packLabel(row.filename)+' · '+when+' · '+bytes(row.size)
      option.value=row.id
      $('incomingList').append(option)
    }
    $('incoming').hidden=false
    motion.reveal($('incoming'))
    status('',false,'inboxStatus')
    selectIncoming()
  }catch(e){if(stamp===inboxId)failure(e,'inboxStatus')}
  finally{finish();if(stamp===inboxId)$('findPacks').disabled=false}
}
function loadFile(file){
  if(!file)return
  resetRestore()
  pack=file
  $('unlockFields').hidden=false
  $('steps').hidden=true
  $('fileTitle').textContent=file.name+' · '+bytes(file.size)
  layout()
  $('unlock').focus({preventScroll:true})
  bringIntoView($('decrypt'))
}
$('loadPack').onclick=()=>$('pack').click()
$('pack').onchange=()=>{loadFile($('pack').files[0]);$('pack').value=''}
droppable($('loadPack'),t=>loadFile(t.files[0]),'restoreStatus')
$('unlock').onkeydown=e=>{if(e.key==='Enter')$('decrypt').click()}
$('decrypt').onclick=async()=>{
  if(!pack)return status('请先选择 .agsync 文件。',true,'restoreStatus')
  const password=$('unlock').value
  if(!password){$('unlock').focus();return status('请先输入口令。',true,'restoreStatus')}
  clearResult()
  $('steps').hidden=true
  const stamp=importId
  $('decrypt').disabled=true
  const finish=motion.work($('decrypt'))
  status('正在本机解密…',false,'restoreStatus')
  try{
    const data=pack.id?await api('receive',{id:pack.id}):pack
    if(stamp!==importId)return
    const result=await unseal(data,password)
    if(stamp!==importId)return
    opened=result
    $('steps').hidden=$('receivePanel').hidden=true
    $('result').hidden=$('continuePanel').hidden=false
    $('install').hidden=!local
    $('onlyFiles').hidden=!local
    $('alternatives').open=!local
    $('contextPreview').open=true
    $('contextPreview').hidden=!result.note&&!result.chat
    $('outFiles').parentElement.open=false
    $('restoredName').textContent=result.name
    $('restoredStats').textContent=[result.mode==='team'?'团队协作':'个人换机',result.files.length+' 个文件',new Date(result.created).toLocaleString()].join(' · ')
    $('preview').textContent=[result.note,result.chat].filter(Boolean).join('\n\n')
    $('outFiles').textContent=result.files.map(f=>f.path+' · '+bytes(f.data.length)).join('\n')||'仅交接说明'
    status('',false,'installStatus')
    layout()
    $('result').scrollIntoView({block:'nearest'})
  }catch(e){if(stamp===importId)failure(e,'restoreStatus')}
  finally{finish();if(stamp===importId)$('decrypt').disabled=false}
}
$('unzip').onclick=()=>{if(opened)download(zipForDownload(opened),'AgentSync-restored-'+crypto.randomUUID().slice(0,8)+'.zip')}
$('forget').onclick=resetRestore
async function installProject(add){
  if(!local||!opened||savingProject)return
  savingProject=true
  const finish=motion.work(add?$('addCodex'):$('onlyFiles'))
  $('newTab').disabled=$('onlyFiles').disabled=$('addCodex').disabled=$('forget').disabled=true
  status(add?'正在写入本机文件并登记 Codex 项目…':'正在写入本机文件…',false,'installStatus')
  try{
    const {root,registered,entry,updated,added=0,changed=0,removed=0,localEdits=0,backup}=await api(add?'restoreCodex':'restore',snapshot(opened))
    if(catalog&&entry&&!catalog.projects.some(p=>p.id===entry.id)){
      catalog.projects.unshift(entry)
      finder()
    }
    $('install').hidden=true
    $('onlyFiles').hidden=true
    $('alternatives').open=false
    $('installed').hidden=false
    $('title').firstChild.nodeValue=updated?'已更新到最新版本':'已保存到本机'
    $('subtitle').textContent=updated?'改动 '+changed+' 个、新增 '+added+' 个、删除 '+removed+' 个文件。':registered?'可以在 Codex 的项目列表中查找它。':'文件已就绪，可以在本机打开项目。'
    $('installedName').textContent=root.split(/[\\/]/).pop()
    $('installedPath').textContent=root
    motion.reveal($('installed'))
    $('openCodex').href='codex://threads/new?path='+encodeURIComponent(root)
    const message=updated?(localEdits?'其中 '+localEdits+' 个文件在本机改过，已换成新版本。':'')+(backup?'旧文件已备份到 '+backup:'没有文件需要改动。'):registered?'已加入本机 Codex 项目列表。':add?'未能确认已加入 Codex 列表，请用下方按钮打开。':'已保存文件，未添加到 Codex。'
    $('installStatus').classList.toggle('warning',Boolean(localEdits)||add&&!registered)
    status(message,false,'installStatus')
    $('openHint').textContent=(registered?'侧栏未刷新时可重开 Codex。':'')+'按钮无响应时，复制路径，在 Codex 用 Ctrl+O 或 ⌘O 打开文件夹。'
    bringIntoView($('installed'))
  }catch(e){failure(e,'installStatus')}
  finally{
    finish()
    savingProject=false
    $('newTab').disabled=$('onlyFiles').disabled=$('addCodex').disabled=$('forget').disabled=false
  }
}
$('addCodex').onclick=()=>installProject(true)
$('onlyFiles').onclick=()=>installProject(false)
$('copyPrompt').onclick=async()=>{
  try{await navigator.clipboard.writeText($('handoffPrompt').textContent);$('copyPrompt').textContent='已复制'}
  catch{$('copyPrompt').textContent='请手动复制上面这句'}
}
$('copyPath').onclick=async()=>{
  const root=$('installedPath').textContent
  try{
    await navigator.clipboard.writeText(root)
    if(root===$('installedPath').textContent)$('copyPath').textContent='已复制路径'
  }catch{
    if(root!==$('installedPath').textContent)return
    const range=document.createRange()
    range.selectNodeContents($('installedPath'))
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    $('copyPath').textContent='已选中，请手动复制'
  }
}
refresh()
