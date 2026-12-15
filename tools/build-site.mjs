import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Publish only the landing page and the code needed for its in-memory example.
export const siteFiles=['index.html','site.js','site.css','archive.js','ribbon.js','emblem.svg','glass-folder.svg','.nojekyll']
const dir=new URL('../dist/site/',import.meta.url)
await mkdir(dir,{recursive:true})
for(const name of siteFiles){
  const from=name.startsWith('site.')||name==='index.html'?'site':'docs'
  const source=new URL('../'+from+'/'+name,import.meta.url)
  const text=name==='.nojekyll'?'':await readFile(source,'utf8')
  await writeFile(new URL(name,dir),text.replaceAll('\r\n','\n'))
}
console.log('Static download page: dist/site/ ('+siteFiles.length+' files)')
