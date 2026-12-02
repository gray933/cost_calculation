import { z } from 'zod'
import { dataSchema, type Data } from './budget'

export type CloudConfig = {url:string, key:string}
export const sessionSchema = z.object({
  config:z.object({url:z.string(),key:z.string()}), token:z.string().min(1),
  refreshToken:z.string().min(1), expiresAt:z.number().int().positive(), accountId:z.string().uuid(), email:z.string().email(),
})
export type Session = z.infer<typeof sessionSchema>
export class CloudConflict extends Error {}
export class CloudReauthentication extends Error {}
const envelope = z.object({revision:z.number().int().positive(),updated_at:z.iso.datetime({offset:true})})
const auth = z.object({access_token:z.string().min(1),refresh_token:z.string().min(1),expires_in:z.number().int().positive(),user:z.object({id:z.string().uuid(),email:z.string().email()})})
const bytes = 4_000_000

export function cloudConfig(url:string,key:string):CloudConfig {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url.trim()) || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key.trim())) {
    throw new Error('SupabaseのHTTPSプロジェクトURLと公開用キー（sb_publishable_）を入力してください。')
  }
  return {url:new URL(url.trim()).origin,key:key.trim()}
}

async function request(config:CloudConfig,path:string,options:{token?:string,body?:unknown,signal?:AbortSignal}={}) {
  const {token,body,signal}=options
  const headers:Record<string,string>={apikey:config.key}
  if(token) headers.Authorization='Bearer '+token
  if(body!==undefined) headers['Content-Type']='application/json'
  let response:Response
  try {
    response=await fetch(config.url+path,{
      method:body===undefined?'GET':'POST',headers,signal:signal ?? AbortSignal.timeout(20000),cache:'no-store',
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      body:body===undefined?undefined:JSON.stringify(body),
    })
  } catch {
    throw new Error('クラウドに接続できません。通信状況とプロジェクトを確認してください。')
  }
  if(response.ok) return response.json() as Promise<unknown>
  if(path.includes('grant_type=refresh_token') && [400,401,403].includes(response.status)) {
    throw new CloudReauthentication('ログインの有効期限が切れました。ログインし直してください。')
  }
  if(path.startsWith('/auth/')) throw new Error('ログインできません。プロジェクト・メールアドレス・パスワードを確認してください。')
  if(response.status===401 || response.status===403) throw new CloudReauthentication('アクセス権を確認できません。ログインし直してください。')
  const error=await response.json().catch(()=>null)
  if(error?.code==='40001') throw new CloudConflict('クラウドの内容が変更されました。自動同期を停止しました。')
  throw new Error('同期を完了できません。クラウドの設定とデータのサイズを確認してください。')
}

async function tokenRequest(config:CloudConfig,grant:'password'|'refresh_token',body:Record<string,string>):Promise<Session> {
  const result=auth.parse(await request(config,'/auth/v1/token?grant_type='+grant,{body}))
  return {
    config,token:result.access_token,refreshToken:result.refresh_token,
    expiresAt:Date.now()+result.expires_in*1000,accountId:result.user.id,email:result.user.email,
  }
}
export const signIn = (config:CloudConfig,email:string,password:string) =>
  tokenRequest(config,'password',{email,password})
export async function renewSession(session:Session) {
  if(session.expiresAt>Date.now()+60_000) return session
  const renewed=await tokenRequest(session.config,'refresh_token',{refresh_token:session.refreshToken})
  if(renewed.accountId!==session.accountId) throw new CloudReauthentication('同期先と同じアカウントでログインしてください。')
  return renewed
}

export async function readCloud(session:Session,withDocument:boolean,signal?:AbortSignal) {
  const fields=withDocument?'revision,updated_at,document':'revision,updated_at'
  const result=z.array(envelope.extend({document:dataSchema.optional()})).max(1)
    .parse(await request(session.config,'/rest/v1/household_snapshots?select='+fields+'&limit=2',{token:session.token,signal}))
  const entry=result[0]
  if(entry && withDocument && entry.document?.step!==3) throw new Error('閲覧用データの保存形式を確認できません。')
  return entry
}
export function snapshotPayload(data:Data) {
  if(data.step!==3) throw new Error('Windows版で最初の設定を完了してください。')
  const payload=dataSchema.parse({...data,periodArchive:undefined,transactions:data.transactions.filter(t=>!t.deletedAt)})
  if(new TextEncoder().encode(JSON.stringify(payload)).length>bytes) throw new Error('家計データが同期可能なサイズを超えています。')
  return payload
}

export async function publishCloud(session:Session,expected:number,payload:Data) {
  return z.number().int().positive().parse(await request(session.config,'/rest/v1/rpc/publish_household_snapshot',{
    token:session.token,body:{expected_revision:expected,payload},
  }))
}
