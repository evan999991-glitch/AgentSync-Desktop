import { spawn } from 'node:child_process'
import { isSea as packaged } from 'node:sea'
import { createApp } from './server.mjs'

const server=createApp()
server.listen(packaged()?0:Number(process.env.PORT||4781),'127.0.0.1',()=>{
  const url='http://127.0.0.1:'+server.address().port+'/'
  console.log('AgentSync '+url+'\nKeep this window open while you work. Press Ctrl+C to stop.')
  if(!packaged()||process.argv.includes('--no-open'))return
  const cmd=process.platform==='win32'?'C:\\Windows\\explorer.exe':'/usr/bin/open'
  const launcher=spawn(cmd,[url],{windowsHide:true,stdio:'ignore'})
  launcher.on('error',()=>console.log('Open the address above in your browser.'))
  launcher.unref()
})
