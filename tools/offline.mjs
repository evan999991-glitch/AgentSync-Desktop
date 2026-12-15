// Link this project's small, fixed module graph without running a package manager.
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'

const read=async filename=>(await readFile(new URL('../docs/'+filename,import.meta.url),'utf8')).replace(/\r\n/g,'\n')
const digest=str=>"'sha256-"+createHash('sha256').update(str).digest('base64')+"'"
const modules=[]
for(const [name,api] of [
  ['icons','icon'],['archive','seal,unseal,snapshot,excluded,verifyPaths,limits,contextText,zipForDownload'],
  ['transcript','parseTranscript'],['ribbon','createRibbon'],['motion','startMotion']
]){
  const src=(await read(name+'.js')).replace(/^import .+$/gm,'').replace(/^export default parseTranscript;?\s*$/gm,'').replace(/^export /gm,'')
  modules.push('const {'+api+'} = (()=>{\n'+src+'\nreturn {'+api+'}\n})();')
}
// Keep module scope in the standalone page. Names like finder and manual also
// occur as HTML IDs and shouldn't shadow the corresponding DOM elements.
const script=['(()=>{','"use strict";',...modules,(await read('app.js')).replace(/^import .+$/gm,''),'})();'].join('\n')
const styles=['style.css','projects.css','studio.css','dialogs.css','desktop.css']
const css=(await Promise.all(styles.map(read))).join('\n')
if(/<\/script/i.test(script)||/<\/style/i.test(css))throw Error('Unexpected closing tag')
let html=await read('index.html')
const policy="default-src 'none'; script-src "+digest(script)+"; style-src "+digest(css)+"; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"
html=html.replace(/content="default-src [^"]+"/,()=> 'content="'+policy+'"')
  .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+css+'</style>')
  .replace('<script src="app.js" type="module"></script>','')
  .replace('</body>',()=>'<script>'+script+'</script></body>')
for(const sheet of styles.slice(1))html=html.replace('<link rel="stylesheet" href="'+sheet+'">','')
for(const svg of ['emblem.svg','glass-folder.svg']){
  html=html.replaceAll('"'+svg+'"','"data:image/svg+xml;base64,'+Buffer.from(await read(svg)).toString('base64')+'"')
}
if(!html.includes(digest(script))||!html.includes('<script>')||/\b(?:src|href)="(?!data:|#top")/.test(html.split('<script>')[0]))throw Error('Incomplete offline build')
const dir=new URL('../dist/',import.meta.url)
await mkdir(dir,{recursive:true})
await writeFile(new URL('AgentSync.html',dir),html)
console.log('Offline build: dist/AgentSync.html')
