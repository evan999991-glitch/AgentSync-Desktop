// Build a platform-native local launcher from a small fixed graph. Node 25.5+.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {assets} from './server.mjs'

const entry=['docs/archive.js','tools/projects.mjs','tools/codex.mjs','tools/receive.mjs','tools/server.mjs','tools/serve.mjs']
const sources=await Promise.all(entry.map(name=>readFile(name,'utf8')))
const imports=new Set()
const script=sources.map(src=>src.replace(/^import .+ from ['"](.+)['"]\s*$/gm,(line,specifier)=>{
  if(specifier.startsWith('.')||imports.has(line.trim()))return ''
  imports.add(line.trim())
  return line
})).join('\n')
const main='dist/launcher.mjs'
const output='dist/AgentSync'+(process.platform==='win32'?'.exe':'')
const config={main,mainFormat:'module',output,disableExperimentalSEAWarning:true,execArgvExtension:'none',
  assets:Object.fromEntries(assets.map(name=>[name,'docs/'+name]))}
await mkdir('dist',{recursive:true})
await writeFile(main,script)
await writeFile('dist/sea.json',JSON.stringify(config))
execFileSync(process.execPath,['--check',main],{stdio:'inherit'})
execFileSync(process.execPath,['--build-sea','dist/sea.json'],{stdio:'inherit'})
console.log('Built '+output)
