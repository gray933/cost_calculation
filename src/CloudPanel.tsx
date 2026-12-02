import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { cloudConfig, readCloud, renewSession, signIn, type Session } from './cloud'
import type { Data } from './budget'

export const cloudDate=(iso:string)=>new Intl.DateTimeFormat('ja-JP',{
  timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'medium',
}).format(new Date(iso))

export function CloudLogin({busy,login}:{busy:boolean,login:(load:()=>Promise<Session>)=>void}) {
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const values=new FormData(form)
    const password=String(values.get('password'))
    const input=form.elements.namedItem('password')
    if(input instanceof HTMLInputElement) input.value=''
    login(async()=>signIn(cloudConfig(String(values.get('url')),String(values.get('key'))),String(values.get('email')).trim(),password))
  }
  return <form onSubmit={submit} autoComplete="off">
    <div className="fields">
      <label>Supabase プロジェクトURL<input name="url" type="url" required placeholder="https://example.supabase.co"/></label>
      <label>公開用キー<input name="key" required placeholder="sb_publishable_…"/></label>
      <label>メールアドレス<input name="email" type="email" required autoComplete="username"/></label>
      <label>パスワード<input name="password" type="password" required autoComplete="current-password"/></label>
    </div>
    <button disabled={busy}>ログイン</button>
  </form>
}

export const cloudError=(e:unknown)=>typeof e==='string' ? e : e instanceof Error && e.name!=='ZodError'?e.message:'クラウドの応答形式を確認できません。'

export function CloudPanel({viewer}:{viewer:(data:Data,summary:ReactNode)=>ReactNode}) {
  const [session,setSession]=useState<Session>()
  const [snapshot,setSnapshot]=useState<Awaited<ReturnType<typeof readCloud>>>()
  const [checkedAt,setCheckedAt]=useState('')
  const [busy,setBusy]=useState(false)
  const [stale,setStale]=useState(false)
  const [error,setError]=useState('')
  const pending=useRef(false)
  const current=useRef<Session|undefined>(undefined)
  const mounted=useRef(true)

  async function perform(work:()=>Promise<void>) {
    if(pending.current) return
    pending.current=true
    setBusy(true);setError('')
    try { await work() }
    catch(e) {
      if(mounted.current) {setError(cloudError(e));setStale(true)}
    } finally {
      pending.current=false
      if(mounted.current) setBusy(false)
    }
  }
  async function refresh(account:Session) {
    const renewed=await renewSession(account)
    if(!mounted.current) return
    current.current=renewed
    setSession(renewed)
    const result=await readCloud(renewed,true)
    if(!mounted.current) return
    setSnapshot(result);setStale(false);setCheckedAt(new Date().toISOString())
  }
  function reload() {
    const account=current.current
    if(account) void perform(()=>refresh(account))
  }
  const onWake=useRef(reload)
  onWake.current=reload
  useEffect(()=>{
    mounted.current=true
    const wake=()=>{if(document.visibilityState!=='hidden') onWake.current()}
    const offline=()=>setStale(true)
    window.addEventListener('pageshow',wake)
    window.addEventListener('focus',wake)
    window.addEventListener('online',wake)
    window.addEventListener('offline',offline)
    document.addEventListener('visibilitychange',wake)
    return ()=>{
      mounted.current=false
      window.removeEventListener('pageshow',wake)
      window.removeEventListener('focus',wake)
      window.removeEventListener('online',wake)
      window.removeEventListener('offline',offline)
      document.removeEventListener('visibilitychange',wake)
    }
  },[])

  const summary=<section className="cloud-panel" aria-label="クラウド同期">
    <h2>クラウド閲覧</h2>
    {session ? <>
      <p className="muted">{session.email}</p>
      {busy&&<p role="status">クラウドを確認しています…</p>}
      {stale&&<p className="notice">クラウドを確認できていません。表示中のデータは古い可能性があります。</p>}
      {snapshot?<p>Windowsからの最終送信 {cloudDate(snapshot.updated_at)}（日本時間）</p>:<p>{checkedAt&&!stale?'同期済みのデータはありません。':'同期状態を確認できていません。'}</p>}
      {checkedAt&&<p className="muted">最後にクラウドを確認 {cloudDate(checkedAt)}。Windowsの未送信の変更は反映されません。</p>}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={reload}>クラウドを再確認</button>
        <button type="button" className="subtle" disabled={busy} onClick={()=>{
          current.current=undefined
          setSession(undefined);setSnapshot(undefined);setCheckedAt('');setStale(false);setError('')
        }}>ログアウト</button>
      </div>
    </> : <>
      <p>Windowsと同じアカウントでログインします。</p>
      <CloudLogin busy={busy} login={load=>void perform(async()=>{const account=await load();await refresh(account)})}/>
      <p className="muted">iPhoneのSafariで共有メニューを開き、「ホーム画面に追加」を選べます。</p>
    </>}
    {error&&<p className="notice" role="alert">{error}</p>}
  </section>
  if(session && snapshot?.document) return viewer(snapshot.document,summary)
  return <main className="shell"><h1>おかね配分</h1>{summary}</main>
}
