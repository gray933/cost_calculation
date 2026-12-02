import { z } from 'zod'
import { dataSchema, type Data } from './budget'

export type CloudConfig = {url:string, key:string}
export type Session = {config:CloudConfig, token:string, email:string}
const envelope = z.object({revision:z.number().int().positive(),updated_at:z.iso.datetime({offset:true})})
const auth = z.object({access_token:z.string().min(1),user:z.object({email:z.string().email()})})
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
  if(path.startsWith('/auth/')) throw new Error('ログインできません。プロジェクト・メールアドレス・パスワードを確認してください。')
  if(response.status===401 || response.status===403) throw new Error('アクセス権を確認できません。ログインし直してください。')
  const error=await response.json().catch(()=>null)
  if(error?.code==='40001') throw new Error('クラウドの内容が更新されました。内容を再確認してから送信してください。')
  throw new Error('同期を完了できません。クラウドの設定とデータのサイズを確認してください。')
}

export async function signIn(config:CloudConfig,email:string,password:string) {
  const result=auth.parse(await request(config,'/auth/v1/token?grant_type=password',{body:{email,password}}))
  return {config,token:result.access_token,email:result.user.email}
}
export async function readCloud(session:Session,withDocument:boolean,signal?:AbortSignal) {
  const fields=withDocument?'revision,updated_at,document':'revision,updated_at'
  const result=z.array(envelope.extend({document:dataSchema.optional()})).max(1)
    .parse(await request(session.config,'/rest/v1/household_snapshots?select='+fields+'&limit=2',{token:session.token,signal}))
  const entry=result[0]
  if(entry && withDocument && entry.document?.step!==3) throw new Error('閲覧用データの保存形式を確認できません。')
  return entry
}
export async function publishCloud(session:Session,expected:number,data:Data) {
  if(data.step!==3) throw new Error('Windows版で最初の設定を完了してください。')
  const payload=dataSchema.parse({...data,periodArchive:undefined,transactions:data.transactions.filter(t=>!t.deletedAt)})
  if(new TextEncoder().encode(JSON.stringify(payload)).length>bytes) throw new Error('家計データが同期可能なサイズを超えています。')
  return z.number().int().positive().parse(await request(session.config,'/rest/v1/rpc/publish_household_snapshot',{
    token:session.token,body:{expected_revision:expected,payload},
  }))
}
