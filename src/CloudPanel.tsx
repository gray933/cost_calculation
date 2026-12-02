import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { cloudConfig, publishCloud, readCloud, signIn, type Session } from './cloud'
import type { Data } from './budget'
import { isTauri, openData } from './store'

const dateTime=(iso:string)=>new Intl.DateTimeFormat('ja-JP',{
  timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'medium',
}).format(new Date(iso))
type Snapshot=NonNullable<Awaited<ReturnType<typeof readCloud>>>

export function CloudPanel({local,viewer}:{local?:{data:Data,revision:number},viewer?:(data:Data,summary:ReactNode)=>ReactNode}) {
  const [session,setSession]=useState<Session>()
  const [snapshot,setSnapshot]=useState<Snapshot>()
  const [lastUpload,setLastUpload]=useState<number>()
  const [checkedAt,setCheckedAt]=useState('')
  const [prepared,setPrepared]=useState<{cloudRevision:number; localRevision:number}>()
  const [enabled,setEnabled]=useState(false)
  const [busy,setBusy]=useState(false)
  const [stale,setStale]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const pending=useRef(false)
  const mounted=useRef(true)
  useEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  useEffect(()=>{
    const offline=()=>setStale(true)
    window.addEventListener('offline',offline)
    return ()=>window.removeEventListener('offline',offline)
  },[])

  async function perform(work:()=>Promise<void>) {
    if(pending.current) return
    pending.current=true
    setBusy(true);setError('');setNotice('')
    try { await work() }
    catch(e) {
      if(mounted.current) {
        setError(e instanceof Error && e.name!=='ZodError'?e.message:'クラウドの応答形式を確認できません。')
        setStale(true)
      }
    } finally {
      pending.current=false
      if(mounted.current) setBusy(false)
    }
  }

  async function refresh(account:Session) {
    const result=await readCloud(account,!!viewer)
    if(!mounted.current) return undefined
    setSnapshot(result);setStale(false);setCheckedAt(new Date().toISOString())
    return result
  }

  function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const values=new FormData(form)
    const password=String(values.get('password'))
    const passwordInput=form.elements.namedItem('password')
    if(passwordInput instanceof HTMLInputElement) passwordInput.value=''
    void perform(async()=>{
      const config=cloudConfig(String(values.get('url')),String(values.get('key')))
      const account=await signIn(config,String(values.get('email')).trim(),password)
      if(!mounted.current) return
      setSession(account)
      await refresh(account)
    })
  }

  const canPublish=!!(session && local && enabled && !busy)
  const prepare=()=>session&&local&&perform(async()=>{
    setPrepared(undefined)
    const cloud=await refresh(session)
    if(mounted.current) setPrepared({cloudRevision:cloud?.revision ?? 0,localRevision:local.revision})
  })
  const publish=()=>{
    if(!session||!local||!canPublish||prepared?.localRevision!==local.revision) return
    const expected=prepared.cloudRevision
    setPrepared(undefined)
    void perform(async()=>{
      const saved=isTauri()?await openData():local
      if(saved.revision!==local.revision) throw new Error('Windowsの記録が変更されました。画面を開き直してから送信してください。')
      await publishCloud(session,expected,saved.data)
      if(!mounted.current) return
      setLastUpload(local.revision)
      setNotice('Windowsのデータを送信しました。')
      await refresh(session)
    })
  }
  const summary=<section className="cloud-panel" aria-label="クラウド同期">
    <h2>{viewer?'クラウド閲覧':'iPhone用クラウド同期'}</h2>
    {session && <>
      <p className="muted">{session.email}</p>
      {busy&&<p role="status">クラウドを確認しています…</p>}
      {stale&&<p className="notice">クラウドを確認できていません。表示中のデータは古い可能性があります。</p>}
      {snapshot?<p>Windowsからの最終送信 {dateTime(snapshot.updated_at)}（日本時間）</p>:<p>{checkedAt&&!stale?'同期済みのデータはありません。':'同期状態を確認できていません。'}</p>}
      {checkedAt&&<p className="muted">最後にクラウドを確認 {dateTime(checkedAt)}。Windowsの未送信の変更は反映されません。</p>}
      {local&&lastUpload!==undefined&&lastUpload!==local.revision&&<p className="notice">このWindowsに未送信の変更があります。</p>}
      {local&&<>
        <label className="check"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>{setEnabled(e.target.checked);setPrepared(undefined)}}/>このセッションでクラウド同期を有効にする</label>
        <p className="muted">送信を確定したときだけ、給与・予算・支出履歴をこのアカウントに送ります。Windowsの記録はそのまま利用できます。</p>
        <button type="button" disabled={!canPublish} onClick={()=>void prepare()}>送信内容を確認</button>
        {prepared&&<div className="notice">
          <p>{prepared.cloudRevision?'表示日時のクラウドデータを、このWindowsの記録で置き換えます。':'このWindowsの記録を初めてクラウドに送信します。'}</p>
          {prepared.localRevision!==local.revision&&<p>Windowsの記録が変更されました。送信内容を再確認してください。</p>}
          <button type="button" disabled={!canPublish||prepared.localRevision!==local.revision} onClick={publish}>送信を確定</button>
          <button type="button" className="subtle" disabled={busy} onClick={()=>setPrepared(undefined)}>取り消す</button>
        </div>}
      </>}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={()=>void perform(async()=>{setPrepared(undefined);await refresh(session)})}>クラウドを再確認</button>
        <button type="button" className="subtle" disabled={busy} onClick={()=>{
          setSession(undefined);setSnapshot(undefined);setCheckedAt('');setPrepared(undefined)
          setLastUpload(undefined);setEnabled(false);setNotice('');setStale(false);setError('')
        }}>ログアウト</button>
      </div>
    </>}
    {!session&&<form onSubmit={login} autoComplete="off">
      <p>{viewer?'Windowsと同じアカウントでログインします。':'同期先のSupabaseアカウントでログインします。'}</p>
      <div className="fields">
        <label>Supabase プロジェクトURL<input name="url" type="url" required placeholder="https://example.supabase.co"/></label>
        <label>公開用キー<input name="key" required placeholder="sb_publishable_…"/></label>
        <label>メールアドレス<input name="email" type="email" required autoComplete="username"/></label>
        <label>パスワード<input name="password" type="password" required autoComplete="current-password"/></label>
      </div>
      <button disabled={busy}>ログイン</button>
    </form>}
    {error&&<p className="notice" role="alert">{error}</p>}
    {notice&&<p className="status" role="status">{notice}</p>}
    {viewer&&!session&&<p className="muted">iPhoneのSafariで共有メニューを開き、「ホーム画面に追加」を選べます。</p>}
  </section>
  if(viewer && session && snapshot?.document) return viewer(snapshot.document,summary)
  if(viewer) return <main className="shell"><h1>おかね配分</h1>{summary}</main>
  return summary
}
