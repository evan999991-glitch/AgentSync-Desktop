import { createRibbon } from './ribbon.js'
import { seal, unseal } from './archive.js'

const get=id=>document.getElementById(id)
const toggle=get('animation')
const reduce=matchMedia('(prefers-reduced-motion: reduce)')
let ribbon,manual=false
try{ribbon=createRibbon(get('ribbon'))}catch{get('ribbon').parentElement.classList.add('no-gpu')}
function motion(){
  const paused=manual||reduce.matches
  document.body.classList.toggle('paused',paused)
  toggle.hidden=!ribbon||reduce.matches
  toggle.title=paused?'开启动效':'暂停动效'
  toggle.setAttribute('aria-label',toggle.title)
  ribbon?.pause(paused)
}
toggle.onclick=()=>{manual=!manual;motion()}
reduce.addEventListener('change',motion)
motion()

// This public demo has no file picker, storage, service API or user text input.
const demo=get('demo'), go=get('go'), text=get('demoText'), heading=get('demoHeading')
const original=[heading.textContent,text.textContent,go.textContent]
if(crypto.subtle){
  go.hidden=false
  get('demoHelp').hidden=true
  get('try').onclick=event=>{
    event.preventDefault()
    demo.scrollIntoView({block:'center',behavior:reduce.matches||manual?'instant':'smooth'})
    go.focus({preventScroll:true})
  }
}else{
  text.textContent='当前浏览器无法使用网页加密功能。请使用新版浏览器通过 HTTPS 打开，或在桌面版中点「试用示例」。'
}
go.onclick=async()=>{
  if(go.disabled)return
  if(demo.classList.contains('received')){
    demo.classList.remove('received')
    ribbon?.set({done:0,direction:0})
    ;[heading.textContent,text.textContent,go.textContent]=original
    return
  }
  go.disabled=true
  go.setAttribute('aria-busy','true')
  go.textContent='正在本页加密…'
  ribbon?.set({busy:1})
  try{
    const password=crypto.randomUUID()
    const files=[
      ['index.html','<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="sky.css"><h1>晴天 · 22°C</h1>'],
      ['README.md','# Sky Notes\nA small weather card demo.'],
      ['sky.css','body { background: #ebf5ff; color: #234168; padding: 2em; }']
    ].map(([path,body])=>({path,data:new Blob([body])}))
    const payload=await seal({mode:'personal',name:'Sky Notes',files,note:'首页配色已定。请先检查文件，再把天气卡片改成适合电脑宽屏的双栏布局。'},password)
    go.textContent='正在解密预览…'
    const restored=await unseal(payload,password)
    heading.textContent='已接收 '+restored.name+' · '+restored.files.length+' 个文件'
    text.textContent='交接说明「'+restored.note+'」'
    demo.classList.add('received')
    ribbon?.set({done:1,direction:1})
    go.textContent='返回示例'
  }catch{
    heading.textContent='示例未完成'
    text.textContent='请使用支持 Web Crypto 的新版桌面浏览器重试，也可以下载桌面版。'
    go.textContent='重新试用'
  }finally{
    go.disabled=false
    go.removeAttribute('aria-busy')
    ribbon?.set({busy:0})
  }
}
