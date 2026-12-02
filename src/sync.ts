import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import { cloudConfig, CloudConflict, publishCloud, readCloud, renewSession, sessionSchema, snapshotPayload } from './cloud'
import type { Data } from './budget'

const revision=z.number().int().nonnegative()
const syncSchema=z.object({
  session:sessionSchema,enabled:z.boolean(),remoteRevision:revision.nullable(),
  syncedLocal:revision.nullable(),lastSyncAt:z.iso.datetime({offset:true}).nullable(),
  pending:z.object({revision,digest:z.string().regex(/^[a-f0-9]{64}$/)}).optional(),
  conflict:z.boolean().optional(),
})
export type SyncState=z.infer<typeof syncSchema>
export type Local={data:Data,revision:number}

export async function loadSyncState() {
  const body=await invoke<string|null>('load_sync_state')
  const state=syncSchema.nullable().parse(body===null?null:JSON.parse(body))
  if(state) cloudConfig(state.session.config.url,state.session.config.key)
  return state
}
export async function saveSyncState(state:SyncState|null) {
  await invoke('save_sync_state',{body:JSON.stringify(state && syncSchema.parse(state))})
}

function ordered(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(ordered)
  if(value && typeof value==='object') {
    const values=value as Record<string,unknown>
    return Object.fromEntries(Object.keys(values).sort().map(key=>[key,ordered(values[key])]))
  }
  return value
}
async function digest(data:Data) {
  const bytes=new TextEncoder().encode(JSON.stringify(ordered(data)))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

const services={renew:renewSession,read:readCloud,publish:publishCloud}

export async function syncSaved(initial:SyncState,local:Local,commit:(state:SyncState)=>Promise<void>,api=services) {
  if(!initial.enabled || initial.conflict || initial.remoteRevision===null || local.data.step!==3) return
  if(!initial.pending && initial.syncedLocal===local.revision) return

  let state=initial
  const persist=async(next:SyncState)=>{
    await commit(next)
    state=next
  }
  const session=await api.renew(state.session)
  if(session!==state.session) await persist({...state,session})
  let expected=initial.remoteRevision
  if(state.pending) {
    // Recover a committed request whose response was lost before the local checkpoint was saved.
    const cloud=await api.read(session,true)
    if(cloud && cloud.revision===expected+1 && cloud.document && await digest(cloud.document)===state.pending.digest) {
      expected=cloud.revision
      await persist({...state,remoteRevision:expected,syncedLocal:state.pending.revision,lastSyncAt:cloud.updated_at,pending:undefined})
      if(state.syncedLocal===local.revision) return
    } else if((cloud?.revision ?? 0)!==expected) {
      await persist({...state,conflict:true})
      return
    }
  }

  const payload=snapshotPayload(local.data)
  await persist({...state,pending:{revision:local.revision,digest:await digest(payload)}})
  let sent:number
  try {
    sent=await api.publish(session,expected,payload)
  } catch(e) {
    if(!(e instanceof CloudConflict)) throw e
    await persist({...state,conflict:true,pending:undefined})
    return
  }
  await persist({...state,remoteRevision:sent,syncedLocal:local.revision,lastSyncAt:new Date().toISOString(),pending:undefined})
}
