import { createRoot } from 'react-dom/client'
import { App } from './App'
import { CloudPanel } from './CloudPanel'
import './style.css'

const root = createRoot(document.getElementById('root')!)
if (import.meta.env.MODE==='pwa') {
  root.render(<CloudPanel viewer={(snapshot,syncStatus)=><App snapshot={snapshot} syncStatus={syncStatus}/>}/>)
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load',()=>{void navigator.serviceWorker.register('./sw.js').catch(()=>{})})
  }
} else {
  root.render(<App/>)
}
