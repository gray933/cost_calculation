import { expect, it, vi } from 'vitest'
import { initial } from './budget'
import { CloudConflict, CloudReauthentication } from './cloud'
import { syncSaved, type SyncState } from './sync'

const data={...initial(),step:3}
const makeState=():SyncState=>({
  session:{config:{url:'https://fictional.supabase.co',key:'sb_publishable_fictional'},email:'test@example.test',
    token:'fictional',refreshToken:'fictional-refresh',expiresAt:1,accountId:'00000000-0000-4000-8000-000000000001'},
  enabled:true,remoteRevision:2,syncedLocal:4,lastSyncAt:null,
})

function setup() {
  let state=makeState()
  const commit=vi.fn(async(next:SyncState)=>{state=structuredClone(next)})
  const api={
    renew:vi.fn(async(session:SyncState['session'])=>session),
    read:vi.fn().mockResolvedValue({revision:2}),
    publish:vi.fn().mockResolvedValue(3),
  }
  return {api,commit,get:()=>state}
}

it('同意が無効なら送信せず、ローカルリビジョンの変更だけを再起動後も同期する',async()=>{
  const {api,commit,get}=setup()
  await syncSaved({...get(),enabled:false},{data,revision:5},commit,api)
  await syncSaved(get(),{data,revision:4},commit,api)
  expect(api.publish).not.toHaveBeenCalled()
  await syncSaved(get(),{data,revision:5},commit,api)
  expect(api.publish).toHaveBeenCalledExactlyOnceWith(get().session,2,data)
  expect(get()).toMatchObject({remoteRevision:3,syncedLocal:5})
  expect(get().lastSyncAt).toBeTruthy()
  await syncSaved(get(),{data,revision:5},commit,api)
  expect(api.publish).toHaveBeenCalledTimes(1)
})

it('失敗した送信を記録して保持し、再接続で最新のSQLiteリビジョンを送る',async()=>{
  const {api,commit,get}=setup()
  api.publish.mockRejectedValueOnce(new Error('offline'))
  const local={data,revision:5}
  await expect(syncSaved(get(),local,commit,api)).rejects.toThrow('offline')
  expect(get()).toMatchObject({syncedLocal:4,pending:{revision:5},remoteRevision:2})
  await syncSaved(get(),{data,revision:6},commit,api)
  expect(get()).toMatchObject({syncedLocal:6,remoteRevision:3})
  expect(get().pending).toBeUndefined()
  expect(local).toEqual({data,revision:5})
})

it('サーバーが受理した送信の応答だけ失った場合は同じ送信を繰り返さない',async()=>{
  const {api,commit,get}=setup()
  api.publish.mockRejectedValueOnce(new Error('response lost'))
  await expect(syncSaved(get(),{data,revision:5},commit,api)).rejects.toThrow()
  api.read.mockResolvedValueOnce({revision:3,updated_at:'2026-12-02T01:02:00Z',document:JSON.parse(JSON.stringify(data))})
  await syncSaved(get(),{data,revision:5},commit,api)
  expect(api.publish).toHaveBeenCalledTimes(1)
  expect(get()).toMatchObject({remoteRevision:3,syncedLocal:5,lastSyncAt:'2026-12-02T01:02:00Z'})
})

it('クラウドの競合を永続化し、再起動後も勝手に別の版を上書きしない',async()=>{
  const {api,commit,get}=setup()
  api.publish.mockRejectedValueOnce(new CloudConflict())
  await syncSaved(get(),{data,revision:5},commit,api)
  expect(get()).toMatchObject({conflict:true,remoteRevision:2,syncedLocal:4})
  await syncSaved(get(),{data,revision:6},commit,api)
  expect(api.publish).toHaveBeenCalledTimes(1)
})

it('認証更新を先に保存し、認証に失敗した場合は送信しない',async()=>{
  const {api,commit,get}=setup()
  api.renew.mockRejectedValueOnce(new CloudReauthentication())
  await expect(syncSaved(get(),{data,revision:5},commit,api)).rejects.toBeInstanceOf(CloudReauthentication)
  expect(api.publish).not.toHaveBeenCalled()
  const refreshed={...get().session,token:'renewed',refreshToken:'rotated'}
  api.renew.mockResolvedValueOnce(refreshed)
  await syncSaved(get(),{data,revision:5},commit,api)
  expect(commit.mock.calls[0][0].session).toEqual(refreshed)
  expect(api.publish).toHaveBeenCalledWith(refreshed,2,data)
})
