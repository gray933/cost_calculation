import { useEffect, useRef, useState } from 'react'
import { CloudLogin, cloudDate, cloudError } from './CloudPanel'
import { CloudReauthentication, readCloud, renewSession } from './cloud'
import { loadSyncState, saveSyncState, syncSaved, type Local, type SyncState } from './sync'
import { openData } from './store'

export function WindowsSync({local,settings,home}:{local:Local,settings:boolean,home:boolean}) {
  const [state,setState]=useState<SyncState|null>()
  const current=useRef<SyncState|null>(null)
  const pending=useRef(false)
  const [busy,setBusy]=useState(false)
  const [authRequired,setAuthRequired]=useState(false)
  const reauth=useRef(false)
  const [error,setError]=useState('')
  const [offline,setOffline]=useState(!navigator.onLine)
  const [review,setReview]=useState<{revision:number,at:string}>()

  async function commit(next:SyncState|null) {
    await saveSyncState(next)
    current.current=next
    setState(next)
  }
  async function perform(work:()=>Promise<void>) {
    if(pending.current) return
    pending.current=true
    setBusy(true);setError('')
    try { await work() }
    catch(e) {
      setError(cloudError(e))
      if(e instanceof CloudReauthentication) {
        reauth.current=true
        setAuthRequired(true)
      }
    } finally {
      pending.current=false
      setBusy(false)
    }
  }

  function run() {
    const saved=current.current
    if(!saved?.enabled || saved.conflict || reauth.current || !navigator.onLine) return
    void perform(async()=>{
      await syncSaved(saved,await openData(),commit)
    })
  }
  const kick=useRef(run)
  kick.current=run
  useEffect(()=>{
    let active=true
    void loadSyncState().then(saved=>{
      if(active) {current.current=saved;setState(saved)}
    }).catch(e=>{if(active) setError(cloudError(e))})
    const wake=()=>{setOffline(!navigator.onLine);kick.current()}
    const disconnect=()=>setOffline(true)
    const timer=window.setInterval(wake,30_000)
    window.addEventListener('online',wake)
    window.addEventListener('offline',disconnect)
    window.addEventListener('focus',wake)
    return ()=>{
      active=false
      window.clearInterval(timer)
      window.removeEventListener('online',wake)
      window.removeEventListener('offline',disconnect)
      window.removeEventListener('focus',wake)
    }
  },[])
  useEffect(()=>{kick.current()},[local.revision,state?.enabled,state?.conflict,authRequired])

  function setEnabled(enabled:boolean) {
    const saved=current.current
    if(!saved) return
    setReview(undefined)
    void perform(async()=>{
      if(!enabled || (saved.remoteRevision!==null && !saved.conflict)) {
        await commit({...saved,enabled})
        return
      }
      const session=await renewSession(saved.session)
      const next={...saved,session}
      if(session!==saved.session) await commit(next)
      const remote=await readCloud(session,false)
      if(remote) setReview({revision:remote.revision,at:remote.updated_at})
      else if(saved.conflict) setReview({revision:0,at:''})
      else await commit({...next,enabled:true,remoteRevision:0})
    })
  }
  function confirmReview() {
    const saved=current.current
    if(!saved||!review) return
    void perform(async()=>{
      await commit({...saved,enabled:true,conflict:false,pending:undefined,remoteRevision:review.revision,syncedLocal:null})
      setReview(undefined)
    })
  }
  if(!settings && (!state?.enabled || (!home && !state.conflict && !authRequired))) return null
  let status='自動同期オフ'
  if(state?.conflict) status='競合を検出 · 自動同期を停止'
  else if(authRequired) status='ログインが必要 · 同期待ち'
  else if(state?.enabled) {
    status=busy?'同期中':offline?'オフライン · 同期待ち':
      error || state.pending || state.syncedLocal!==local.revision?'同期待ち':'同期済み'
  }
  return <section aria-label="iPhone用クラウド同期">
    {settings&&<h2>iPhone用クラウド同期</h2>}
    <p role="status">{status}{state?.lastSyncAt&&<> · 最終同期 {cloudDate(state.lastSyncAt)}（日本時間）</>}</p>
    {error&&<p className="notice" role="alert">{error}</p>}
    {state?.conflict&&<p className="notice">クラウドが別の端末で変更されました。Windowsの記録は保存済みです。設定から内容を確認できます。</p>}
    {settings&&<>
      {state?.session&&<p className="muted">{state.session.email}</p>}
      {(state===null||authRequired)&&<CloudLogin busy={busy} login={load=>void perform(async()=>{
        const session=await load()
        const saved=current.current
        if(saved && (session.accountId!==saved.session.accountId || session.config.url!==saved.session.config.url)) {
          throw new Error('前と同じ同期先とアカウントでログインしてください。別のアカウントに切り替える場合は、先にこの端末でログアウトしてください。')
        }
        await commit(saved?{...saved,session}:{session,enabled:false,remoteRevision:null,syncedLocal:null,lastSyncAt:null})
        reauth.current=false
        setAuthRequired(false)
        window.setTimeout(()=>kick.current(),0)
      })}/>}
      {state&&<>
        <label className="check"><input type="checkbox" checked={state.enabled} disabled={busy||authRequired&&!state.enabled}
          onChange={e=>setEnabled(e.target.checked)}/>家計データの自動同期を有効にする</label>
        <p className="muted">有効にすると、保存後に給与・予算・支出履歴をこのアカウントへ送信します。</p>
        <div className="actions">
          {state.conflict&&<button disabled={busy||authRequired} onClick={()=>setEnabled(true)}>クラウドの変更を確認</button>}
          <button className="subtle" disabled={busy} onClick={()=>void perform(async()=>{
            await commit(null)
            setReview(undefined);reauth.current=false;setAuthRequired(false)
          })}>この端末でログアウト</button>
        </div>
        {review&&<div className="notice">
          <p>{review.at?`クラウドの最終更新 ${cloudDate(review.at)}。Windowsの記録で置き換えて自動同期を開始しますか？`:'クラウドのコピーがありません。Windowsの記録から自動同期を再開しますか？'}</p>
          <button disabled={busy} onClick={confirmReview}>Windowsの記録で自動同期を開始</button>
          <button className="subtle" disabled={busy} onClick={()=>setReview(undefined)}>取り消す</button>
        </div>}
      </>}
      {state===undefined&&!error&&<p>Windowsの同期設定を確認しています…</p>}
    </>}
  </section>
}
