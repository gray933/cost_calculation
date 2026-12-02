/// <reference types="node" />
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { initial } from './budget'
import { cloudConfig } from './cloud'
import { CloudPanel } from './CloudPanel'
import { WindowsSync } from './WindowsSync'
import { webcrypto } from 'node:crypto'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn(),isTauri:()=>true}))

const url='https://fictional.supabase.co'
const key='sb_publishable_fictional'
const stamp='2026-12-02T00:00:00Z'
const auth={access_token:'fictional-user-token',refresh_token:'fictional-refresh',expires_in:3600,user:{id:'00000000-0000-4000-8000-000000000001',email:'test@example.test'}}
const data={...initial(),step:3}
const fetchMock=()=>vi.fn<typeof fetch>().mockImplementation(async(input)=>{
  const path=new URL(String(input)).pathname
  if(path.startsWith('/auth/')) return Response.json(auth)
  if(path.startsWith('/rest/v1/rpc/')) return Response.json(3)
  return Response.json([{revision:2,updated_at:stamp,document:data}])
})

async function login(user:ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Supabase プロジェクトURL'),url)
  await user.type(screen.getByLabelText('公開用キー'),key)
  await user.type(screen.getByLabelText('メールアドレス'),auth.user.email)
  await user.type(screen.getByLabelText('パスワード'),'fictional-password')
  await user.click(screen.getByRole('button',{name:'ログイン'}))
  await screen.findByText(/Windowsからの最終送信/)
}

afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks()})

it('設定先はHTTPSとSupabase公開用キーに限定する',()=>{
  for(const value of ['http://fictional.supabase.co','https://supabase.co.example.test','https://fictional.supabase.co/rest']) {
    expect(()=>cloudConfig(value,key)).toThrow()
  }
  expect(()=>cloudConfig(url,'sb_secret_do_not_send')).toThrow()
  expect(cloudConfig(url+'/',key)).toEqual({url,key})
})

it('Windows側は有効化と確認の両方がそろうまで家計を送信しない',async()=>{
  const fetcher=fetchMock()
  vi.stubGlobal('fetch',fetcher)
  vi.stubGlobal('crypto',webcrypto)
  let protectedRecord:string|null=null
  vi.mocked(invoke).mockImplementation(async(command,args)=>{
    if(command==='load_sync_state') return protectedRecord as never
    if(command==='save_sync_state') {protectedRecord=String((args as {body:string}).body);return undefined as never}
    if(command==='load') return {revision:7,body:JSON.stringify(data)} as never
    throw new Error(command)
  })
  const user=userEvent.setup()
  render(<WindowsSync local={{data,revision:7}} settings home={false}/>)
  await user.type(await screen.findByLabelText('Supabase プロジェクトURL'),url)
  await user.type(screen.getByLabelText('公開用キー'),key)
  await user.type(screen.getByLabelText('メールアドレス'),auth.user.email)
  await user.type(screen.getByLabelText('パスワード'),'fictional-password')
  await user.click(screen.getByRole('button',{name:'ログイン'}))
  const enabled=await screen.findByRole('checkbox')
  expect((enabled as HTMLInputElement).checked).toBe(false)
  expect(fetcher.mock.calls.filter(([path])=>String(path).includes('/rest/'))).toHaveLength(0)
  await user.click(enabled)
  const send=await screen.findByRole('button',{name:'Windowsの記録で自動同期を開始'})
  expect(screen.getByText(/Windowsの記録で置き換えて/)).toBeDefined()
  expect(fetcher.mock.calls.filter(([path])=>String(path).includes('/rpc/'))).toHaveLength(0)
  await user.click(send)
  await screen.findByText(/同期済み · 最終同期/)
  expect(protectedRecord).toContain('fictional-refresh')
  expect(protectedRecord).not.toContain('fictional-password')
  const [request]=fetcher.mock.calls.filter(([path])=>String(path).includes('/rpc/'))
  expect(JSON.parse(String(request[1]?.body))).toEqual({expected_revision:2,payload:data})
  expect(request[1]).toMatchObject({redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+auth.access_token}})
})

it('PWAは閲覧専用で、通信失敗時は古い可能性を明示しログアウトで家計を消す',async()=>{
  const fetcher=fetchMock()
  vi.stubGlobal('fetch',fetcher)
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{})
  const user=userEvent.setup()
  render(<CloudPanel viewer={(snapshot,syncStatus)=><App snapshot={snapshot} syncStatus={syncStatus}/>}/>)
  await login(user)
  expect(screen.getByText('自由に使えるお金')).toBeDefined()
  expect(screen.queryByRole('button',{name:'支出を追加'})).toBeNull()
  expect(screen.queryByRole('button',{name:'設定'})).toBeNull()
  expect(screen.queryByRole('button',{name:/送信を/})).toBeNull()
  const readsBefore=fetcher.mock.calls.length
  window.dispatchEvent(new Event('focus'))
  await waitFor(()=>expect(fetcher.mock.calls.length).toBe(readsBefore+1))
  await user.click(screen.getByRole('button',{name:'履歴'}))
  expect(screen.getByRole('heading',{name:'取引'})).toBeDefined()
  fetcher.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByRole('button',{name:'クラウドを再確認'}))
  await screen.findByText(/古い可能性があります/)
  await user.click(screen.getByRole('button',{name:'ログアウト'}))
  await waitFor(()=>expect(screen.queryByRole('heading',{name:'取引'})).toBeNull())
  expect(screen.queryByText(/最終送信/)).toBeNull()
})
