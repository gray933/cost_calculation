import { useEffect, useRef, useState, type ReactNode } from 'react'
import { activePeriod, allocate, categories, dataSchema, days, decode, hasLunchExpense, incomeTotal, isLunchDay, kinds, lastPeriodDay, lunchAllowance, migratePeriods, otherIncomeTotal, periodAnchor, salaryMonth, presets, remaining, scheduledPayments, spending, today, within, type Data, type Income, type Period, type Rules, type Transaction } from './budget'
import { WindowsSync } from './WindowsSync'
import { exportBackup, isTauri, openData, pickBackup, writeData } from './store'

const amount = (n:number) => n.toLocaleString('ja-JP')+'円'
const signed = (n:number) => (n>0?'+':'')+amount(n)
const displayDate = (d:string) => d.replaceAll('-','/')
const range = (p:Period) => displayDate(p.start)+' 〜 '+displayDate(lastPeriodDay(p))
const stamps = () => new Date().toISOString()
const snapshotFor = (data:Data,p:Period) => data.budgets.find(b=>b.period.start===p.start)
const periodAllocation = (data:Data,p:Period) => {
  const saved=snapshotFor(data,p)
  const rules=saved?.rules ?? data.rules
  return allocate(saved?.income ?? incomeTotal(data.incomes,p),{...rules,mealCount:saved?.mealOverride ?? rules.mealCount},days(p.start,p.end),p)
}
const weekdays = [{day:1,label:'月曜'},{day:2,label:'火曜'},{day:3,label:'水曜'},{day:4,label:'木曜'},{day:5,label:'金曜'},{day:6,label:'土曜'},{day:0,label:'日曜'}]
const allocationKeys = {food:'昼食費',fixed:'固定費・必要経費',reserve:'予備費',savings:'貯金予定',leisure:'娯楽費'} as const
type Tab = 'ホーム'|'履歴'|'分析'|'設定'
type Editor = {type:'income',row?:Income}|{type:'transaction',row?:Transaction}
type Proposal = {next:Data,periods:Period[],title:string, detail?:string, previousPeriods?:Period[]}
type Dialog = {title:string,content:ReactNode, action:string, run:()=>void}

function Modal({title,children,onClose}:{title:string,children:ReactNode,onClose:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{ref.current?.showModal()},[])
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();onClose()}} aria-label={title}>
    <div className="dialog-heading"><h2>{title}</h2><button className="subtle" aria-label="閉じる" onClick={onClose}>×</button></div>
    {children}
  </dialog>
}
function NumberField({label,value,onChange,min=0,max=100_000_000,optional=false}:{label:string,value:number|null,onChange:(v:number|null)=>void,min?:number,max?:number,optional?:boolean}) {
  return <label>{label}<input type="number" inputMode="numeric" min={min} max={max} step={1} value={value ?? ''} required={!optional} onChange={e=>onChange(e.target.value===''?null:e.target.valueAsNumber)}/></label>
}
function RulesForm({rules,onSubmit,basic=false, action}:{rules:Rules,onSubmit:(r:Rules)=>void,basic?:boolean,action:string}) {
  const [value,setValue]=useState(rules)
  const [dayOff,setDayOff]=useState('')
  const daysOff=value.lunchDaysOff ?? []
  const set=<K extends keyof Rules>(key:K,v:Rules[K])=>setValue(prev=>({...prev,[key]:v}))
  return <form onSubmit={e=>{e.preventDefault();onSubmit(value)}}>
    <div className="fields">
      <label>予算期間の基準<select value={value.periodBasis ?? 'payday'} onChange={e=>set('periodBasis',e.target.value as Rules['periodBasis'])}>
        <option value="calendar">暦月基準（おすすめ）</option><option value="payday">給与日基準</option>
      </select></label>
      {value.periodBasis!=='calendar'&&<NumberField label="主な給与日（毎月）" value={value.payday} onChange={v=>set('payday',v ?? NaN)} min={1} max={31}/>}
      <NumberField label="昼食1回あたり（円）" value={value.mealPrice} onChange={v=>set('mealPrice',v ?? NaN)}/>
      {(!value.lunchWeekdays || basic)&&<NumberField label="昼食を取る日数（週）" value={value.mealsPerWeek} onChange={v=>set('mealsPerWeek',v ?? NaN)} max={7}/>}
      <NumberField label="毎期間の昼食回数の初期値（空欄で自動）" value={value.mealCount} onChange={v=>set('mealCount',v)} max={31} optional/>
      <NumberField label="固定費の合計（円・空欄で未設定）" value={value.fixed} onChange={v=>set('fixed',v)} optional/>
      <NumberField label="その他必要経費（円）" value={value.necessary} onChange={v=>set('necessary',v ?? NaN)}/>
    </div>
    {value.fixed===null && <p className="muted">固定費は未設定です。</p>}
    {!basic && <>
      <fieldset className="lunch-settings">
        <legend>昼食を取る曜日・休み</legend>
        <label className="check"><input type="checkbox" checked={!!value.lunchWeekdays} onChange={e=>set('lunchWeekdays',e.target.checked?weekdays.slice(0,value.mealsPerWeek).map(w=>w.day):undefined)}/>曜日を指定する</label>
        {value.lunchWeekdays&&<div className="weekday-options">{weekdays.map(({day,label})=><label className="check" key={day}>
          <input type="checkbox" checked={value.lunchWeekdays?.includes(day) ?? false} onChange={e=>{
            const selected=value.lunchWeekdays ?? []
            set('lunchWeekdays',e.target.checked?[...selected,day]:selected.filter(d=>d!==day))
          }}/>{label}
        </label>)}</div>}
        <p className="muted">曜日を指定しない場合は、週あたりの日数から概算します。</p>
        <div className="actions"><label>昼食を取らない日<input type="date" min="1900-01-01" max="9998-12-31" value={dayOff} onChange={e=>setDayOff(e.target.value)}/></label>
          <button type="button" className="secondary" disabled={!dayOff||daysOff.includes(dayOff)||daysOff.length>=366} onClick={()=>{
            set('lunchDaysOff',[...daysOff,dayOff].sort())
            setDayOff('')
          }}>休みを追加</button></div>
        {daysOff.length>0&&<ul className="record-list">{daysOff.map(day=><li key={day}><span>{displayDate(day)}</span><button type="button" className="subtle" aria-label={displayDate(day)+'の休みを削除'} onClick={()=>set('lunchDaysOff',daysOff.filter(d=>d!==day))}>削除</button></li>)}</ul>}
      </fieldset>
      <h3>毎月の支払予定</h3>
      <p className="muted">ここに登録した金額は別に確保します。上の固定費合計には含めないでください。</p>
      {value.scheduled.map((cost,index)=>{
        const update=(patch:Partial<typeof cost>)=>set('scheduled',value.scheduled.map(c=>c.id===cost.id?{...c,...patch}:c))
        return <div className="plan fields" key={cost.id}>
          <label>支払名 {index+1}<input required maxLength={120} value={cost.label} onChange={e=>update({label:e.target.value})}/></label>
          <NumberField label="金額（円）" value={cost.amount} min={1} onChange={v=>update({amount:v ?? NaN})}/>
          <NumberField label="支払日（毎月）" value={cost.day} min={1} max={31} onChange={v=>update({day:v ?? NaN})}/>
          <button type="button" className="subtle" onClick={()=>set('scheduled',value.scheduled.filter(c=>c.id!==cost.id))}>予定を削除</button>
        </div>
      })}
      <button type="button" className="secondary" disabled={value.scheduled.length>=30} onClick={()=>set('scheduled',[...value.scheduled,{id:crypto.randomUUID(),label:'',amount:0,day:1}])}>支払予定を追加</button>
      <h3>予備費</h3>
      <div className="fields">
        <label>予備費の計算方法<select value={value.reserveMode} onChange={e=>set('reserveMode',e.target.value as Rules['reserveMode'])}><option value="percent">給与に対する割合</option><option value="fixed">定額</option></select></label>
        {value.reserveMode==='percent' ? <NumberField label="給与の割合（%・100円単位で切り上げ）" value={value.reservePercent} max={100} onChange={v=>set('reservePercent',v ?? NaN)}/> : <NumberField label="予備費（円）" value={value.reserveFixed} onChange={v=>set('reserveFixed',v ?? NaN)}/>}
      </div>
      <h3>貯金の配分</h3>
      <div className="actions">{Object.entries(presets).map(([name,rates])=><button key={name} type="button" className="secondary" onClick={()=>set('rates',[...rates])}>{name}</button>)}</div>
      <div className="fields">{['余剰の最初の2万円（%）','次の3万円（%）','5万円を超える部分（%）'].map((label,index)=><NumberField key={label} label={label} value={value.rates[index]} max={100} onChange={v=>{const rates:Rules['rates']=[...value.rates];rates[index]=v ?? NaN;set('rates',rates)}}/>)}</div>
    </>}
    <button type="submit">{action}</button>
  </form>
}
function IncomeForm({data,row,onSubmit}:{data:Data,row?:Income,onSubmit:(i:Income)=>void}) {
  const [on,setOn]=useState(row?.on ?? today())
  const originalMonth=row ? salaryMonth(data,row) : undefined
  const [month,setMonth]=useState(originalMonth ?? on.slice(0,7))
  const [monthTouched,setMonthTouched]=useState(!!row)
  const [status,setStatus]=useState<Income['status']>(row?.status ?? 'received')
  const validMonth=/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) && month>='1900-02' && month<='9998-11'
  const periodDate=row && month===originalMonth ? row.assignedOn : month+'-01'
  const period=validMonth ? activePeriod(data,row && month===originalMonth ? row.period : periodDate) : undefined
  return <form onSubmit={e=>{
    e.preventDefault()
    if(!period || status==='received' && on>today()) return
    const fields=new FormData(e.currentTarget)
    onSubmit({id:row?.id ?? crypto.randomUUID(),createdAt:row?.createdAt ?? stamps(),updatedAt:stamps(),amount:Number(fields.get('amount')),name:String(fields.get('name')).trim(),on,status,period:period.start,assignedOn:periodDate})
  }}>
    <div className="fields">
      <label>手取り金額（円）<input autoFocus name="amount" type="number" inputMode="numeric" required min={1} max={100000000} defaultValue={row?.amount}/></label>
      <label>収入名（任意）<input name="name" maxLength={120} defaultValue={row?.name} placeholder="例：アルバイト"/></label>
      <label>入金状況<select value={status} onChange={e=>setStatus(e.target.value as Income['status'])}><option value="received">入金済み</option><option value="planned">入金予定</option></select></label>
      <label>{status==='received'?'入金日':'入金予定日'}<input type="date" required min="1900-02-01" max={status==='received'?today():'9998-11-30'} value={on} onChange={e=>{setOn(e.target.value);if(!monthTouched && e.target.value)setMonth(e.target.value.slice(0,7))}}/></label>
      <label>この給与を使う月<input type="month" required min="1900-02" max="9998-11" value={month} onChange={e=>{setMonth(e.target.value);setMonthTouched(true)}}/></label>
    </div>
    <p className="muted">{period&&<>割り当て先は {range(period)}。</>}入金予定は自由に使えるお金に加算されません。</p>
    <button>給与を保存</button>
  </form>
}
function TransactionForm({data,row,onSubmit}:{data:Data,row?:Transaction,onSubmit:(t:Transaction)=>void}) {
  const [kind,setKind]=useState<Transaction['kind']>(row?.kind ?? 'expense')
  const [details,setDetails]=useState(!!row)
  const day=today()
  return <form onSubmit={e=>{
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    onSubmit({
      id:row?.id ?? crypto.randomUUID(),createdAt:row?.createdAt ?? stamps(),updatedAt:stamps(),
      kind,on:String(fields.get('on') ?? day),amount:Number(fields.get('amount')),
      merchant:String(fields.get('merchant') ?? '').trim(),memo:String(fields.get('memo') ?? '').trim(),
      category:(fields.get('category') ?? 'other') as Transaction['category'],
      original:kind==='refund'?String(fields.get('original')):null,
    })
  }}>
    <div className="fields">
      <label>金額（円）<input autoFocus name="amount" type="number" inputMode="numeric" min={1} max={100000000} required defaultValue={row?.amount}/></label>
      {kind==='expense' && <label>分類<select name="category" defaultValue={row?.category ?? 'other'}>{Object.entries(categories).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>}
    </div>
    {!row && !details && kind==='expense' && <p className="muted">初期の日付は今日（{displayDate(day)}）です。</p>}
    {!row && <button type="button" className="subtle" aria-expanded={details} aria-controls="transaction-details" onClick={()=>setDetails(!details)}>詳細（種類・日付・メモなど）</button>}
    <div id="transaction-details" hidden={!details}>
      <div className="fields">
        <label>種類<select value={kind} onChange={e=>setKind(e.target.value as Transaction['kind'])}>{Object.entries(kinds).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <label>日付<input name="on" type="date" required min="1900-02-01" max={day} defaultValue={row?.on ?? day} onInvalid={()=>setDetails(true)}/></label>
        <label>店舗・名前（任意）<input name="merchant" maxLength={120} defaultValue={row?.merchant}/></label>
        {kind==='refund' && <label>元の支出<select name="original" onInvalid={()=>setDetails(true)} required defaultValue={row?.original ?? ''}><option value="">支出を選択</option>{data.transactions.filter(t=>t.kind==='expense'&&!t.deletedAt&&t.id!==row?.id).map(t=><option key={t.id} value={t.id}>{t.on} {t.merchant || categories[t.category]} {amount(t.amount)}</option>)}</select></label>}
        <label>メモ（任意）<input name="memo" maxLength={500} defaultValue={row?.memo}/></label>
      </div>
    </div>
    {!details && kind!=='expense' && <p className="muted">{kinds[kind]}</p>}
    {kind==='income' && <p className="notice">その他の収入は履歴と分析に記録されます。予算の自動配分には入金済み給与を使います。</p>}
    <div className="actions"><button>取引を保存</button></div>
  </form>
}

function Allocation({data,p,previous}:{data:Data,p:Period,previous?:Data}) {
  const current=periodAllocation(data,p)
  const rules=snapshotFor(data,p)?.rules ?? data.rules
  const planned=incomeTotal(data.incomes,p,'planned')
  const before=previous ? periodAllocation(previous,p) : undefined
  return <div className="allocation">
    <p><strong>{range(p)}</strong> · 入金済み {amount(current.income)}{before&&current.income!==before.income?'（'+signed(current.income-before.income)+'）':''}</p>
    <dl>{Object.entries(allocationKeys).map(([k,label])=>{
      const key=k as keyof typeof allocationKeys
      return <div key={k}><dt>{label}</dt><dd>{amount(current[key])}{before&&current[key]!==before[key]&&<small> {signed(current[key]-before[key])}</small>}</dd></div>
    })}</dl>
    <p className="muted">昼食 {current.meals}回 × {amount(rules.mealPrice)}。必要なお金と予備費を確保し、残りを貯金と娯楽に分けます。貯金予定は送金実績と別です。</p>
    {rules.fixed===null&&<p className="notice">固定費が未設定です。固定費を0円として試算しています。</p>}
    {current.shortage>0&&<p className="notice">必要なお金が {amount(current.shortage)} 不足しています。</p>}
    {planned>0&&<p className="muted">入金予定 {amount(planned)}（配分に含みません）</p>}
  </div>
}
export function App({snapshot,syncStatus}:{snapshot?:Data,syncStatus?:ReactNode}={}) {
  const readOnly=snapshot!==undefined
  const [doc,setDoc]=useState<Awaited<ReturnType<typeof openData>>>()
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const [tab,setTab]=useState<Tab>('ホーム')
  const [editor,setEditor]=useState<Editor>()
  const [mealEdit,setMealEdit]=useState<{period:Period,count:number|null}>()
  const [proposal,setProposal]=useState<Proposal>()
  const [dialog,setDialog]=useState<Dialog>()
  const [accepted,setAccepted]=useState(false)
  const [now,setNow]=useState(today)
  const [chosenDate,setOn]=useState<string>()
  const [chosenLunchDate,setLunchDate]=useState<string>()
  const on=chosenDate ?? now
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState('all')
  const [dateFilter,setDateFilter]=useState('')
  const [undo,setUndo]=useState<Data>()
  useEffect(()=>{if(!readOnly) void openData().then(setDoc).catch(e=>setError(String(e)))},[readOnly])
  useEffect(()=>{
    const refresh=()=>setNow(today())
    const timer=window.setInterval(refresh,30_000)
    window.addEventListener('focus',refresh)
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[])
  const displayed=snapshot ? {data:snapshot,revision:0} : doc
  if(!displayed) return <main><h1>おかね配分</h1><p role={error?'alert':'status'}>{error || '保存データを読み込んでいます…'}</p></main>

  const {data,revision}=displayed
  const current=activePeriod(data,now)
  const selected=activePeriod(data,on)
  const selectedSnapshot=snapshotFor(data,selected)
  const selectedRules=selectedSnapshot?.rules ?? data.rules
  const upcoming=scheduledPayments(selectedRules,selected).filter(cost=>cost.on>=now)
  const p=selected
  const allocation=periodAllocation(data,selected)
  const totals=spending(data.transactions,p)
  const balance=remaining(allocation,totals)
  const lunchRules={...selectedRules,mealCount:selectedSnapshot?.mealOverride ?? selectedRules.mealCount}
  const lunchFundingLimited=allocation.income===0 || allocation.shortage>0
  const fundedLunch=Math.min(allocation.food,Math.max(0,allocation.income-Math.max(allocation.fixed,totals.essential)))
  const usableLunch=allocation.income===0 ? 0 : Math.max(0,fundedLunch-totals.food)
  const completedDates=data.lunchCompletedDates ?? []
  const lunch=lunchAllowance(lunchFundingLimited?usableLunch:balance.food,lunchRules,selected,now,completedDates)
  const lastLunchDate=now<selected.end ? now : new Date(Date.parse(selected.end)-86400000).toISOString().slice(0,10)
  const lunchDate=chosenLunchDate && within(chosenLunchDate,selected) && chosenLunchDate<=now ? chosenLunchDate : lastLunchDate
  const lunchCompleted=completedDates.includes(lunchDate)
  const lunchCandidate=hasLunchExpense(data.transactions,lunchDate)
  const dayHasLunchPlan=isLunchDay(lunchDate,lunchRules) && allocation.meals>0
  const fixedDifference=allocation.fixed-totals.essential
  const live=data.transactions.filter(t=>!t.deletedAt).sort((a,b)=>b.on.localeCompare(a.on)||b.createdAt.localeCompare(a.createdAt))
  const usedIncome=data.incomes.filter(i=>i.period===p.start)
  const visibleTransactions=live.filter(t=>within(t.on,p)&&(!dateFilter||t.on===dateFilter)&&(filter==='all'||t.category===filter)&&[t.merchant,t.memo,kinds[t.kind],categories[t.category]].join(' ').includes(search.trim()))
  const isClosed=(period:Period)=>period.end<=now
  const fixedUnchecked=proposal ? proposal.periods.some(q=>snapshotFor(proposal.next,q)?.rules.fixed===null) : data.rules.fixed===null

  async function save(next:Data, note='保存しました。', canUndo=false) {
    if(readOnly || lock.current) return
    lock.current=true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const validated=dataSchema.parse(next)
      const nextRevision=await writeData(validated,revision)
      setDoc({data:validated,revision:nextRevision})
      setEditor(undefined);setDialog(undefined);setProposal(undefined)
      setUndo(canUndo?data:undefined)
      setMessage(note)
    } catch(e) {
      setError(e instanceof Error && 'issues' in e ? (e.issues as {message:string}[])[0].message : String(e))
    } finally {
      lock.current=false
      setBusy(false)
    }
  }
  function preview(next:Data,periods:Period[],title:string,detail?:string,mealChange?:{count:number|null}) {
    const starts=new Set(periods.map(q=>q.start))
    const budgets=next.budgets.filter(b=>!starts.has(b.period.start))
    for(const q of periods) {
      const existing=snapshotFor(data,q)
      const rules=(mealChange || isClosed(q)) && existing ? existing.rules : next.rules
      const override=mealChange ? mealChange.count ?? undefined : existing?.mealOverride
      budgets.push({
        period:q,rules,income:mealChange && existing ? existing.income : incomeTotal(next.incomes,q),confirmedAt:stamps(),
        ...(override===undefined ? {} : {mealOverride:override}),
      })
    }
    setError('')
    setEditor(undefined)
    setMealEdit(undefined)
    setAccepted(false)
    setProposal({next:{...next,budgets},periods,title,detail})
  }
  function approve() {
    if(proposal) void save(proposal.next,'予算を確定しました。',data.step===3)
  }
  function incomeChange(row:Income,remove=false) {
    const old=data.incomes.find(i=>i.id===row.id)
    const incomes=data.incomes.filter(i=>i.id!==row.id)
    if(!remove) incomes.push(row)
    const next={...data,incomes}
    if(data.step<3) {
      if(remove) confirm('給与を削除しますか？','この給与を登録一覧から削除します。','削除する',()=>void save(next,'給与を削除しました。',true))
      else void save(next,'給与を登録しました。')
      return
    }
    const keys=new Set([old?.status==='received'?old.period:null,!remove&&row.status==='received'?row.period:null])
    const periods=[...keys].flatMap(start=>start ? [activePeriod(data,start)] : [])
      .filter(q=>incomeTotal(data.incomes,q)!==incomeTotal(incomes,q))
    if(periods.length) preview(next,periods,remove?'給与の削除と予算の変更':'予算の再計算',periods.some(isClosed)?'過去の期間の確定済み予算を更新します。既存の支出は保持されます。':undefined)
    else if(remove) confirm('給与を削除しますか？','この給与を登録一覧から削除します。','削除する',()=>void save(next,'給与を削除しました。',true))
    else void save(next)
  }
  function confirm(title:string,content:ReactNode,action:string,run:()=>void) {
    setEditor(undefined)
    setError('')
    setDialog({title,content,action,run})
  }
  function transactionChange(row:Transaction, remove=false) {
    const linked=live.filter(t=>t.original===row.id)
    if(remove&&linked.length) {
      setError('この支出には返金が登録されています。先に該当する返金を削除してください。')
      return
    }
    const old=live.find(t=>t.id===row.id)
    const next={...data,transactions:[...data.transactions.filter(t=>t.id!==row.id),remove?{...row,deletedAt:stamps(),updatedAt:stamps()}:row]}
    const periods=[...new Map([old?.on,row.on,...linked.map(t=>t.on)].flatMap(d=>d?[[activePeriod(data,d).start,activePeriod(data,d)] as const]:[])).values()]
    const changes=periods.map(q=>{
      const b=periodAllocation(data,q)
      const before=remaining(b,spending(data.transactions,q))
      const after=remaining(b,spending(next.transactions,q))
      return <li key={q.start}>{range(q)} · 娯楽費残額 {signed(after.leisure-before.leisure)}、昼食費残額 {signed(after.food-before.food)}</li>
    })
    if(remove || periods.some(isClosed)) confirm(remove?'取引を削除しますか？':'過去の取引を変更しますか？',<><p>予算残額への影響</p><ul>{changes}</ul></>,remove?'削除する':'変更する',()=>void save(next,remove?'取引を削除しました。':'取引を変更しました。',true))
    else void save(next)
  }
  function changeRules(rules:Rules) {
    const next={...data,rules}
    if(!dataSchema.safeParse({...next,budgets:[],incomes:[]}).success) {
      setError('設定の入力内容を確認してください。')
      return
    }
    if(data.step===3 && (periodAnchor(data.rules)!==periodAnchor(rules) || (data.rules.periodBasis==='calendar') !== (rules.periodBasis==='calendar'))) {
      try {
        const migrated=migratePeriods(data,rules,now,stamps())
        const previousPeriods=[...new Map([current,...data.budgets.map(b=>b.period),...data.incomes.map(i=>activePeriod(data,i.period))].map(q=>[q.start,q])).values()]
        setAccepted(false)
        setError('')
        setProposal({next:migrated,periods:migrated.budgets.map(b=>b.period),previousPeriods,title:'予算期間の移行を確認'})
      } catch(e) {
        setError(e instanceof Error && e.name!=='ZodError'?e.message:'移行後の予算期間を確認できませんでした。')
      }
      return
    }
    next.incomes=next.incomes.map(i=>{
      if(data.budgets.some(b=>b.period.start===i.period)) return i
      return {...i,period:activePeriod(next,i.assignedOn).start}
    })
    if(data.step<3) {
      void save({...next,step:2})
    } else {
      const nextPeriod=activePeriod(next,now)
      preview(next,[nextPeriod],'設定と予算の変更')
    }
  }
  const restore=(body:string)=>{
    try {
      const next=decode(body.replace(/^\uFEFF/,''))
      confirm('バックアップを復元しますか？',<p>現在の記録を、給与 {next.incomes.length}件・取引 {next.transactions.filter(t=>!t.deletedAt).length}件・確定予算 {next.budgets.length}件のバックアップで置き換えます。</p>,'復元する',()=>{void save(next,'バックアップを復元しました。',true);setTab('ホーム');setOn(undefined)})
    } catch {
      setError('バックアップの形式・バージョン、または記録の整合性を確認できませんでした。')
    }
  }
  const restoreControl=()=>isTauri()?<button className="secondary" onClick={async()=>{try{setError('');const body=await pickBackup();if(body!==null)restore(body)}catch(e){setError(String(e))}}}>バックアップを選ぶ</button>:<label className="file-button">バックアップを選ぶ<input type="file" accept=".json,application/json" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(f)try{if(f.size>32*1024*1024)throw new Error('バックアップが大きすぎます。');restore(await f.text())}catch(error){setError(String(error))}}}/></label>
  const incomeList=(rows:Income[])=>rows.length ? <ul className="record-list">{[...rows].sort((a,b)=>b.on.localeCompare(a.on)).map(i=><li key={i.id}>
    <div><strong>{i.name || '給与'}</strong><small>{displayDate(i.on)} · {salaryMonth(data,i).replace('-', '年')}月分 · {i.status==='received'?'入金済み':'入金予定'}</small></div><strong>{amount(i.amount)}</strong>
    {!readOnly&&<div className="row-actions"><button className="subtle" onClick={()=>setEditor({type:'income',row:i})} aria-label={(i.name||'給与')+'を編集'}>編集</button><button className="subtle" onClick={()=>incomeChange(i,true)} aria-label={(i.name||'給与')+'を削除'}>削除</button></div>}
  </li>)}</ul>:<p className="muted">この期間の給与はまだありません。</p>
  const records=(rows:Transaction[],editable:boolean)=>rows.length?<ul className="record-list">{rows.map(t=><li key={t.id}>
    <div><strong>{t.merchant || kinds[t.kind]}</strong><small>{displayDate(t.on)} · {t.kind==='expense'?categories[t.category]:kinds[t.kind]}{t.memo?' · '+t.memo:''}</small></div><strong>{amount(t.amount)}</strong>
    {editable&&<div className="row-actions"><button className="subtle" onClick={()=>setEditor({type:'transaction',row:t})} aria-label={(t.merchant||kinds[t.kind])+'を編集'}>編集</button><button className="subtle" onClick={()=>transactionChange(t,true)} aria-label={(t.merchant||kinds[t.kind])+'を削除'}>削除</button></div>}
  </li>)}</ul>:<p className="muted">この期間の取引はまだありません。</p>
  const openEditor=(e:Editor)=>{setError('');setEditor(e)}

  return <>
    <header className="top"><div className="shell brand"><span className="mark" aria-hidden="true">¥</span><span>おかね配分</span>{data.step===3&&<small>家計の予算管理</small>}</div></header>
    <main className="shell">
      {syncStatus}
      {!readOnly&&isTauri()&&data.step===3&&<WindowsSync local={{data,revision}} settings={tab==='設定'} home={tab==='ホーム'}/>}
      {error&&<p role="alert" className="notice">{error}</p>}
      {message&&<div className="status" role="status">{message} {undo&&<button className="subtle" disabled={busy} onClick={()=>void save(undo,'元に戻しました。')}>元に戻す</button>}</div>}
      {data.step<3 ? <div className="onboarding">
        <ol className="steps">{['給与','必要なお金','予算の確認'].map((label,i)=><li key={label} aria-current={i===data.step?'step':undefined}>{label}</li>)}</ol>
        {data.step===0&&<section><h1>給与を登録</h1><p>手取りを入力すると、昼食費や貯金、自由に使えるお金を自動で計算します。</p>{incomeList(data.incomes)}
          <div className="actions"><button onClick={()=>openEditor({type:'income'})}>給与を登録</button><button className="secondary" disabled={busy} onClick={()=>void save({...data,step:1},'')}>{data.incomes.length?'次へ':'給与の登録を後にする'}</button></div>
          {data.incomes.length===0&&<div className="actions">{restoreControl()}</div>}
        </section>}
        {data.step===1&&<section><h1>必要なお金を確認</h1><p>毎月必要なお金を入力します。固定費は後から設定できます。</p><RulesForm rules={data.rules} onSubmit={changeRules} basic action="配分を確認"/><button className="subtle" disabled={busy} onClick={()=>void save({...data,step:0},'')}>戻る</button></section>}
        {data.step===2&&<section><h1>自動配分を確認</h1><Allocation data={data} p={current}/>
          {fixedUnchecked&&<label className="check"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>未設定の固定費を0円として始める</label>}
          <div className="actions"><button disabled={busy||(fixedUnchecked&&!accepted)} onClick={()=>{
            const periods=[...new Map([current,...data.incomes.filter(i=>i.status==='received').map(i=>activePeriod(data,i.period))].map(q=>[q.start,q])).values()]
            if(periods.length>1) preview({...data,step:3},periods,'給与を割り当てた期間の予算')
            else void save({...data,step:3,budgets:[{period:current,rules:data.rules,income:incomeTotal(data.incomes,current),confirmedAt:stamps()}]},'予算を確定しました。')
          }}>この予算で始める</button><button className="secondary" onClick={()=>{setAccepted(false);void save({...data,step:1},'')}}>戻る</button></div>
        </section>}
      </div> : <>
        {tab==='ホーム'&&<>
          <div className="title-row"><div><h1>ホーム</h1><p className="muted">{data.rules.periodBasis==='calendar'?'暦月基準':'給与日基準'} · {range(selected)} {within(now,selected)?' · 残り '+days(now,selected.end)+'日':isClosed(selected)?' · 終了':' · 開始前'}</p></div><label className="date-control">予算期間を選ぶ<input aria-label="予算期間を選ぶ" type="date" min="1900-02-01" max="9998-11-30" value={on} onChange={e=>e.target.value&&setOn(e.target.value)}/></label></div>
          <section className="hero"><p>自由に使えるお金</p><div className="hero-amount">{amount(balance.leisure)}</div><small>娯楽費の予算残額 · 残高未設定</small>
            {allocation.shortage>0&&<p>必要なお金の不足 {amount(allocation.shortage)}</p>}
            {fixedDifference<0&&<p>固定費・必要経費の超過 {amount(-fixedDifference)} を反映済み</p>}
            {balance.leisure<0&&<p>自由に使える予算を超えています</p>}
          </section>
          <section className="lunch-summary" aria-labelledby="lunch-heading">
            <h2 id="lunch-heading">昼食費</h2>
            <div className="lunch-values">
              <div><span>{lunchFundingLimited?'必要な昼食予算の残り':'昼食費の残り'}</span><strong className={balance.food<0?'negative':''}>{amount(balance.food)}</strong></div>
              <div><span>残りの昼食予定回数{lunch.estimated?'（目安）':''}</span><strong>{lunch.lunches}回</strong></div>
              <div><span>{lunchFundingLimited?'1日あたりの配分可能額（目安）':'1日あたり使える昼食費（目安）'}</span><strong>{lunch.lunches>0||balance.food<0?amount(lunch.perLunch):'—'}</strong></div>
            </div>
            {lunchFundingLimited&&<p className="notice">
              {allocation.income===0?'この期間に入金済み給与がありません。':'必要なお金に対して給与が不足しています。'}
              必要な昼食予算は{amount(allocation.food)}、固定費・必要経費を優先した予算上の使用可能残額は{amount(usableLunch)}です。
            </p>}
            {balance.food<0&&<p className="negative">昼食費を{amount(-balance.food)}超過しています。</p>}
            {lunch.lunches===0&&<p className="muted">今期の昼食予定は終了</p>}
            {!readOnly&&lastLunchDate>=selected.start&&<div className="lunch-status">
              <label className="date-control">昼食の記録日<input type="date" min={selected.start} max={lastLunchDate} value={lunchDate} onChange={e=>{
                const date=e.target.value
                if(within(date,selected)&&date<=now) setLunchDate(date)
              }}/></label>
              <div>
                <p>{lunchCompleted?'昼食済み':lunchCandidate?'昼食済みの候補（昼食支出あり）':'昼食未済'}{dayHasLunchPlan?'':' · 予定なし'}</p>
                <button className="secondary" disabled={busy} onClick={()=>{
                  const dates=lunchCompleted ? completedDates.filter(d=>d!==lunchDate) : [...completedDates,lunchDate].sort()
                  void save({...data,lunchCompletedDates:dates},lunchCompleted?'昼食済みを取り消しました。':'昼食済みにしました。')
                }}>{lunchCompleted?'昼食済みを取り消す':'昼食済みにする'}</button>
              </div>
            </div>}
          </section>
          <div className="metrics home-metrics">{[['貯金予定',allocation.savings],['予備費',allocation.reserve],['期間内の入金済み給与',allocation.income]].map(([label,n])=><div key={label} className="metric"><span>{label}</span><strong className={Number(n)<0?'negative':''}>{amount(Number(n))}</strong></div>)}</div>
          {!readOnly&&<div className="actions"><button onClick={()=>openEditor({type:'income'})}>給与を登録</button><button className="secondary" onClick={()=>openEditor({type:'transaction'})}>支出を追加</button>
            {!data.budgets.some(b=>b.period.start===selected.start)&&<button className="secondary" onClick={()=>preview(data,[selected],'この期間の予算を確定')}>予算を確定</button>}
          </div>}
          {selectedRules.fixed===null&&<p className="muted">固定費は未設定です。{!readOnly&&'設定から登録できます。'}</p>}
          <p className="muted">昼食 {allocation.meals}回{selectedSnapshot?.mealOverride!==undefined?'（この期間の指定）':''} {!readOnly&&<button className="subtle" onClick={()=>setMealEdit({period:selected,count:selectedSnapshot?.mealOverride ?? null})}>この期間の昼食回数を変更</button>}</p>
          <div className="columns"><section><h2>最近の支出</h2>{records(live.filter(t=>t.kind==='expense'&&within(t.on,selected)).slice(0,4),false)}</section>
          <section><h2>入金予定</h2>{incomeList(data.incomes.filter(i=>i.status==='planned'&&i.period===selected.start))}</section></div>
          <section><h2>今後の支払予定</h2>{upcoming.length?<ul className="record-list">{upcoming.map(cost=><li key={cost.id+cost.on}><div><strong>{cost.label}</strong><small>{displayDate(cost.on)}</small></div><strong>{amount(cost.amount)}</strong></li>)}</ul>:<p className="muted">この期間に登録された支払予定はありません。</p>}<p className="muted">固定費・必要経費の予算 {amount(allocation.fixed)} · 実績 {amount(totals.essential)} · 予算残額 {amount(fixedDifference)}</p></section>
          <p className="muted">期間をまたぐ予算の繰り越しはありません。</p>
        </>}
        {(tab==='履歴'||tab==='分析')&&<>
          <h1>{tab}</h1>
          <div className="title-row">
            <strong>{data.rules.periodBasis==='calendar'?'暦月基準':'給与日基準'}</strong>
            <label className="date-control">表示期間を選ぶ<input type="date" min="1900-02-01" max="9998-11-30" value={on} onChange={e=>{if(e.target.value){setOn(e.target.value);setDateFilter('')}}}/></label>
          </div>
          <p className="muted">{range(p)}</p>
          {tab==='履歴'?<>
            <section><div className="title-row"><h2>給与</h2>{!readOnly&&<button className="secondary" onClick={()=>openEditor({type:'income'})}>給与を登録</button>}</div>{incomeList(usedIncome)}<p className="muted">自動配分の対象は入金済み給与です。その他の収入は取引に記録します。</p></section>
            <section><div className="title-row"><h2>取引</h2>{!readOnly&&<button className="secondary" onClick={()=>openEditor({type:'transaction'})}>支出を追加</button>}</div>
              <div className="fields"><label>店舗・メモで検索<input value={search} onChange={e=>setSearch(e.target.value)} type="search"/></label>
              <label>日付で絞り込み<input type="date" value={dateFilter} onChange={e=>setDateFilter(e.target.value)}/></label>
              <label>分類で絞り込み<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">すべて</option>{Object.entries(categories).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
              {records(visibleTransactions,!readOnly)}
            </section></>:<section><h2>支出の内訳</h2><dl>{Object.entries(totals).map(([key,n])=><div key={key}><dt>{categories[key as keyof typeof categories]}</dt><dd>{amount(n)}</dd></div>)}
              <div><dt>入金済み給与</dt><dd>{amount(usedIncome.filter(i=>i.status==='received').reduce((sum,i)=>sum+i.amount,0))}</dd></div>
              <div><dt>その他の収入（配分対象外）</dt><dd>{amount(otherIncomeTotal(data.transactions,p))}</dd></div>
              <div><dt>貯金予定</dt><dd>{amount(allocation.savings)}</dd></div><div><dt>固定費・必要経費の予算との差</dt><dd>{signed(allocation.fixed-totals.essential)}</dd></div>
            </dl></section>}
        </>}
        {!readOnly&&tab==='設定'&&<>
          <h1>設定</h1><section><h2>予算のルール</h2><RulesForm key={revision} rules={data.rules} onSubmit={changeRules} action="変更後の予算を確認"/></section>
          <section><h2>バックアップと復元</h2><p>JSONファイルには家計の記録が含まれます。自分だけがアクセスできる場所に保管してください。</p>
            <div className="actions"><button className="secondary" onClick={async()=>{try{setError('');if(await exportBackup(data,'okane-'+now+'.backup.json'))setMessage('バックアップを書き出しました。')}catch(e){setError(String(e))}}}>バックアップを保存</button>
            {restoreControl()}
            </div>
          </section>
        </>}
      </>}
    </main>
    {data.step===3&&<nav className="bottom" aria-label="メインメニュー"><div className="shell">{(['ホーム','履歴','分析','設定'] as const).filter(name=>!readOnly || name!=='設定').map((name,i)=><button key={name} aria-current={tab===name?'page':undefined} onClick={()=>{setTab(name);setError('');window.scrollTo(0,0)}}><span aria-hidden="true">{['⌂','☷','▥','⚙'][i]}</span>{name}</button>)}</div></nav>}
    {editor&&<Modal title={editor.type==='income'?(editor.row?'給与を編集':'給与を登録'):(editor.row?'取引を編集':'支出を追加')} onClose={()=>{if(!busy){setEditor(undefined);setError('')}}}>
      {error&&<p role="alert" className="notice">{error}</p>}
      {editor.type==='income'?<IncomeForm data={data} row={editor.row} onSubmit={incomeChange}/>:<TransactionForm data={data} row={editor.row} onSubmit={transactionChange}/>}
    </Modal>}
    {mealEdit&&<Modal title="この期間の昼食回数を変更" onClose={()=>setMealEdit(undefined)}>
      <p>{range(mealEdit.period)}。空欄に戻すと、この期間の予算ルールに従います。</p>
      <form onSubmit={e=>{
        e.preventDefault()
        preview(data,[mealEdit.period],'昼食回数変更後の予算',isClosed(mealEdit.period)?'過去の期間の確定済み予算を更新します。':undefined,mealEdit)
      }}>
        <NumberField label="この期間の昼食回数" value={mealEdit.count} max={31} optional onChange={count=>setMealEdit({...mealEdit,count})}/>
        <button>変更後の予算を確認</button>
      </form>
    </Modal>}
    {proposal&&<Modal title={proposal.title} onClose={()=>{if(!busy){setProposal(undefined);setError('')}}}>
      {error&&<p role="alert" className="notice">{error}</p>}
      {proposal.detail&&<p>{proposal.detail}</p>}
      {proposal.previousPeriods ? <>
        <p>給与は表示されている使用月に、支出は取引日に基づいて組み直します。元の確定予算・割り当てはバックアップに保存されます。範囲が変わる期間は現在入力したルールで再計算し、個別の昼食回数指定は移行前の記録に保存します。</p>
        {[{label:'変更前',source:data,periods:proposal.previousPeriods},{label:'変更後',source:proposal.next,periods:proposal.periods}].map(group=><details key={group.label} open>
          <summary>{group.label}の予算（{group.periods.length}期間）</summary>
          {group.periods.map(q=>{
            const actual=spending(group.source.transactions,q)
            const left=remaining(periodAllocation(group.source,q),actual)
            return <div key={q.start}><Allocation p={q} data={group.source}/>
              <p className="muted">昼食残額 {amount(left.food)} · 自由費残額 {amount(left.leisure)} · 支出実績（返金控除後） {amount(Object.values(actual).reduce((sum,n)=>sum+n,0))}</p>
            </div>
          })}
        </details>)}
      </> : proposal.periods.map(q=><Allocation key={q.start} p={q} data={proposal.next} previous={data.step===3?data:undefined}/>)}
      {fixedUnchecked&&<label className="check"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>未設定の固定費を0円として確定する</label>}
      <button disabled={busy||(fixedUnchecked&&!accepted)} onClick={approve}>変更を確定</button>
    </Modal>}
    {dialog&&<Modal title={dialog.title} onClose={()=>{if(!busy){setDialog(undefined);setError('')}}}>
      {error&&<p role="alert" className="notice">{error}</p>}{dialog.content}<button disabled={busy} onClick={dialog.run}>{dialog.action}</button>
    </Modal>}
  </>
}
