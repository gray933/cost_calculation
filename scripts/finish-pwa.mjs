import { createHash } from 'node:crypto'
import { copyFile, readFile, readdir, writeFile } from 'node:fs/promises'

const output = new URL('../dist-pwa/',import.meta.url)
const file = (name)=>new URL(name,output)
const index = file('index.html')
const meta = [
  '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\'; img-src \'self\' data:; connect-src https://*.supabase.co; base-uri \'none\'; form-action \'none\'; object-src \'none\'; worker-src \'self\'">',
  '<meta name="referrer" content="no-referrer">',
  '<meta name="theme-color" content="#204f3f">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<link rel="manifest" href="./manifest.webmanifest">',
  '<link rel="apple-touch-icon" href="./apple-touch-icon.png">',
].join('\n')
await writeFile(index,(await readFile(index,'utf8')).replace('<meta charset="UTF-8">','<meta charset="UTF-8">\n'+meta))
const icons = [180,192,512]
for(const size of icons) {
  const source = new URL(`../pwa/icon-${size}.png`,import.meta.url)
  await copyFile(source,file(size===180?'apple-touch-icon.png':`icon-${size}.png`))
}
await writeFile(file('manifest.webmanifest'),JSON.stringify({
  id:'./',start_url:'./',scope:'./',name:'おかね配分',short_name:'おかね配分',lang:'ja',
  display:'standalone',theme_color:'#204f3f',background_color:'#f4f6ef',
  icons:[192,512].map(size=>({src:`./icon-${size}.png`,sizes:`${size}x${size}`,type:'image/png'})),
}))
const shell = ['index.html','manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png',
  ...(await readdir(file('assets/'))).map(name=>'assets/'+name)]
const digest = createHash('sha256')
for(const name of shell) digest.update(await readFile(file(name)))
const worker = `
const prefix = 'okane-shell:' + self.registration.scope + ':'
const cacheName = prefix + ${JSON.stringify(digest.digest('hex').slice(0,16))}
const index = new URL('index.html',self.registration.scope).href
const paths = ${JSON.stringify(shell)}.map(path=>new URL(path,self.registration.scope).href)
self.addEventListener('install',event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(paths))))
self.addEventListener('activate',event=>event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(prefix)&&key!==cacheName).map(key=>caches.delete(key))))
))
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET') return
  const url=new URL(event.request.url)
  if(url.origin!==self.location.origin) return
  if(event.request.mode==='navigate' && (url.href===index || url.href===self.registration.scope)) {
    event.respondWith(fetch(event.request).catch(()=>caches.open(cacheName).then(cache=>cache.match(index))))
  } else if(paths.includes(url.href)) {
    event.respondWith(caches.open(cacheName).then(cache=>cache.match(event.request)).then(saved=>saved??fetch(event.request)))
  }
})
`
await writeFile(file('sw.js'),worker)
