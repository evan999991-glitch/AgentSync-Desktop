import {createRibbon} from './ribbon.js'

// Both curves converge behind the glass loop. Only the glints change direction.
function drawFibers(svg){
  function add(parent,name,attributes){
    const node=document.createElementNS('http://www.w3.org/2000/svg',name)
    for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value)
    parent.append(node)
    return node
  }
  const defs=add(svg,'defs',{})
  const ink=add(defs,'linearGradient',{id:'flowInk',x1:'0%',y1:'0%',x2:'100%',y2:'0%'})
  const colors=['#939eff','#4ab8ff','#728cff','#c7beff','#9382ff','#7bd0ff']
  colors.forEach((color,i)=>add(ink,'stop',{offset:i/(colors.length-1),'stop-color':color}))
  const lines=add(svg,'g',{stroke:'url(#flowInk)','stroke-width':.84,fill:'none'})
  const glints=add(svg,'g',{fill:'none','stroke-linecap':'round'})
  for(let i=0;i<42;i++){
    const u=i/41
    const bow=Math.sin(Math.PI*u)
    const d='M-20 '+(66+u*171)+' C290 '+(62+300*u)+' 434 '+(368-u*248)+' 800 205 S1280 '+(38+u*280)+' 1620 '+(225+u*145-bow*179)
    add(lines,'path',{d,opacity:(.12+.17*bow).toFixed(2)})
    if(i%8===0)add(glints,'path',{d,pathLength:1000,class:'glint'})
  }
}

export function startMotion(){
  const $=id=>document.getElementById(id)
  const body=document.body,toggle=$('motionToggle')
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const sculpture=$('ribbon').parentElement
  const playing=new Map(),pending=new Set()
  const ease='cubic-bezier(.19,1,.25,1)'
  let ribbon,manualPause=false,paused=false,previous
  drawFibers($('fibers'))
  // A lost GL context or an unavailable observer must not block file controls.
  try{ribbon=createRibbon($('ribbon'))}catch{sculpture.classList.add('no-gpu')}
  function cancel(node){
    playing.get(node)?.cancel()
    playing.delete(node)
  }
  function animate(node,frames,ms,delay=0,easing=ease){
    if(paused||!node.animate||node.hidden)return
    cancel(node)
    const animation=node.animate(frames,{duration:ms,delay,easing,fill:'backwards'})
    playing.set(node,animation)
    animation.onfinish=animation.oncancel=()=>{
      if(playing.get(node)===animation)playing.delete(node)
    }
  }
  function configure(){
    paused=manualPause||reduce.matches
    body.classList.toggle('paused',paused)
    toggle.setAttribute('aria-pressed',String(!paused))
    toggle.disabled=reduce.matches
    toggle.title=reduce.matches?'已遵循系统的减少动态效果设置':paused?'开启动效':'暂停动效'
    if(paused)for(const node of playing.keys())cancel(node)
    ribbon?.pause(paused)
  }
  toggle.onclick=()=>{manualPause=!manualPause;configure()}
  reduce.addEventListener('change',configure)
  configure()

  function reveal(node,delay=0,side=0){
    animate(node,[{opacity:0,transform:'translate('+side+'px,14px) scale(.982)'},{opacity:1,transform:'none'}],510,delay)
  }
  function rows(list){
    if(paused)return
    let count=0
    for(const row of list.children){
      if(row.tagName==='H3')continue
      reveal(row,36+count*28)
      if(++count===7)break
    }
  }
  for(const dialog of document.querySelectorAll('dialog')){
    new MutationObserver(()=>{
      ribbon?.cover(!!document.querySelector('dialog[open]'))
      if(!dialog.open){cancel(dialog);return}
      animate(dialog,[{opacity:.12,transform:'translateY(18px) scale(.925)'},{opacity:1,transform:'none'}],
        395,0,'cubic-bezier(.18,1.24,.3,1)')
    }).observe(dialog,{attributes:true,attributeFilter:['open']})
  }
  function done(value){
    if(body.classList.contains('complete')===value)return
    body.classList.toggle('complete',value)
    ribbon?.set({done:Number(value)})
  }
  function stage(next,team,complete){
    const receive=next==='receive'||next==='unlock'||next==='preview'
    const compact=next==='edit'||next==='unlock'||next==='preview'||next==='sent'
    ribbon?.set({direction:Number(receive),team:Number(team)})
    done(complete)
    if(next===previous)return
    const first=!previous,changeSize=compact!==body.classList.contains('expanded')
    const from=changeSize&&!paused?sculpture.getBoundingClientRect():null
    previous=next
    body.classList.toggle('expanded',compact)
    body.dataset.stage=next
    const panel=$(receive?'restore':'create')
    if(first){
      animate(sculpture,[{opacity:0,transform:'translateY(18px) scale(.75) rotate(-8deg)'},{opacity:1,transform:'none'}],980,0,'cubic-bezier(.17,.92,.21,1.08)')
      animate($('fibers'),[{opacity:0,transform:'scaleX(.25)'},{opacity:1,transform:'none'}],1250)
    }else if(from){
      // Use the current in-flight geometry if another switch interrupts this one.
      cancel(sculpture)
      const to=sculpture.getBoundingClientRect()
      const dx=from.left-to.left+(from.width-to.width)/2
      const dy=from.top-to.top+(from.height-to.height)/2
      const scale=from.height/Math.max(to.height,1)
      animate(sculpture,[{transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')'},{transform:'none'}],730,0,'cubic-bezier(.23,.87,.23,1)')
    }
    const offset=first?95:0
    reveal($('title'),offset)
    reveal($('subtitle'),offset+46)
    reveal(panel,offset+82,first||changeSize?0:receive?22:-22)
    if(next==='preview')reveal($('continuePanel'),140,14)
  }
  function work(button){
    const entry={button}
    pending.add(entry)
    button.setAttribute('aria-busy','true')
    body.classList.add('working')
    ribbon?.set({busy:1})
    return ()=>{
      pending.delete(entry)
      if(![...pending].some(item=>item.button===button))button.removeAttribute('aria-busy')
      if(!pending.size){
        body.classList.remove('working')
        ribbon?.set({busy:0})
      }
    }
  }
  return {stage,reveal,rows,done,work}
}
