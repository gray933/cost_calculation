import { invoke, isTauri } from '@tauri-apps/api/core'
import { dataSchema, decode, initial, type Data } from './budget'

type Document = {revision:number,body:string|null}
const key = 'okane-haibun-development'
const browserDocument = ():Document => JSON.parse(localStorage.getItem(key) ?? '{"revision":0,"body":null}')

export async function openData() {
  const doc = isTauri() ? await invoke<Document>('load') : browserDocument()
  return {data:doc.body===null ? initial() : decode(doc.body),revision:doc.revision}
}
export async function writeData(data:Data,revision:number) {
  const body = JSON.stringify(dataSchema.parse(data))
  if(isTauri()) return invoke<number>('save',{body,revision})
  if(browserDocument().revision!==revision) throw new Error('別の画面で変更されました。開き直してください。')
  localStorage.setItem(key,JSON.stringify({body,revision:revision+1}))
  return revision+1
}
export async function exportBackup(data:Data,filename:string) {
  const body=JSON.stringify(dataSchema.parse(data),null,2)
  if(isTauri()) return invoke<boolean>('export_backup',{body,filename})
  const url=URL.createObjectURL(new Blob([body],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
  return true
}
export async function pickBackup() {
  return invoke<string|null>('import_backup')
}
export {isTauri}
