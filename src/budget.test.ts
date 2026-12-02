import { describe, expect, it } from 'vitest'
import { activePeriod, allocate, days, decode, incomeTotal, initial, lunchAllowance, migratePeriods, otherIncomeTotal, periodFor, remaining, spending, within, type Income, type Transaction } from './budget'

const period = {start:'2026-11-25',end:'2026-12-25'}
const stamp = '2026-12-01T00:00:00.000Z'
const expense:Transaction = {id:'00452eff-2e24-4ad2-bb7e-a062c86f878b',amount:2000,on:'2026-12-01',category:'leisure',kind:'expense',merchant:'架空書店',memo:'',original:null,createdAt:stamp,updatedAt:stamp}

describe('予算配分',()=>{
  it('56,760円の仕様例と一致する',()=>{
    const result=allocate(56760,{...initial().rules,fixed:5000},days(period.start,period.end))
    expect(result).toEqual({income:56760,meals:26,food:13000,fixed:5000,shortage:0,reserve:2900,savings:12137,leisure:23723})
    expect(result.food+result.fixed+result.reserve+result.savings+result.leisure).toBe(result.income)
  })
  it.each([0,5000])('給与が%s円で不足しても配分が負にならない',income=>{
    const result=allocate(income,{...initial().rules,fixed:50000},30)
    expect(result.shortage).toBe(63000-income)
    expect([result.reserve,result.savings,result.leisure]).toEqual([0,0,0])
  })
  it('複数給与を合算し入金予定を除く',()=>{
    const base:Income={id:expense.id,amount:20000,on:expense.on,period:period.start,assignedOn:expense.on,name:'架空給与',status:'planned',createdAt:stamp,updatedAt:stamp}
    const records:Income[]=[{...base,status:'received'}, {...base,amount:30000,status:'received'},base,{...base,period:'2026-10-25',status:'received'}]
    expect(incomeTotal(records,period)).toBe(50000)
    expect(incomeTotal(records,period,'planned')).toBe(20000)
  })
  it('固定費と振替を娯楽費から再控除せず未分類は控除する',()=>{
    const allocation=allocate(56760,{...initial().rules,fixed:5000},30)
    const totals=spending([{...expense,category:'essential',amount:5000},{...expense,kind:'transfer'},{...expense,category:'other',amount:300}],period)
    expect(totals.essential).toBe(5000)
    expect(remaining(allocation,totals)).toEqual({food:13000,leisure:23423})
  })
  it('取引編集と削除、元取引に紐付く返金を反映する',()=>{
    const allocation=allocate(56760,{...initial().rules,fixed:5000},30)
    const net=(...rows:Transaction[])=>remaining(allocation,spending(rows,period))
    expect(net(expense).leisure).toBe(21723)
    expect(net({...expense,category:'food',amount:1000})).toEqual({food:12000,leisure:23723})
    expect(net({...expense,deletedAt:stamp}).leisure).toBe(23723)
    const refund={...expense,id:'de09ceb8-9dc3-4e8e-932f-d606824522b5',kind:'refund' as const,amount:700,original:expense.id}
    expect(net(expense,refund).leisure).toBe(22423)
  })
})
describe('期間とバックアップ',()=>{
  it('31日締めをうるう年・平年の月末に丸める',()=>{
    expect(periodFor('2024-02-28',31)).toEqual({start:'2024-01-31',end:'2024-02-29'})
    expect(periodFor('2024-02-29',31)).toEqual({start:'2024-02-29',end:'2024-03-31'})
    expect(periodFor('2025-02-28',31)).toEqual({start:'2025-02-28',end:'2025-03-31'})
    expect(within('2024-02-29',periodFor('2024-02-28',31))).toBe(false)
    expect(within('2024-02-29',periodFor('2024-02-29',31))).toBe(true)
  })
  it('給与日の変更後も保存済み期間を保持し、次の期間と重複しない',()=>{
    const data=initial()
    data.budgets.push({period,rules:data.rules,income:56760,confirmedAt:stamp})
    data.rules={...data.rules,periodBasis:undefined,payday:31}
    expect(activePeriod(data,'2026-12-24')).toEqual(period)
    expect(activePeriod(data,'2026-12-25')).toEqual({start:'2026-12-25',end:'2026-12-31'})
  })
  it('暦月表示と給与日基準は記録のIDと件数を変更しない',()=>{
    const rows=[expense]
    const original=structuredClone(rows)
    spending(rows,period)
    spending(rows,periodFor(expense.on,1))
    expect(rows).toEqual(original)
  })
  it('バックアップを往復し、未知の版・重複・孤立した返金を拒否する',()=>{
    const data={...initial(),transactions:[expense]}
    expect(decode(JSON.stringify(data))).toEqual(data)
    expect(()=>decode(JSON.stringify({...data,schemaVersion:2}))).toThrow()
    expect(()=>decode(JSON.stringify({...data,transactions:[expense,expense]}))).toThrow()
    expect(()=>decode(JSON.stringify({...data,transactions:[{...expense,kind:'refund',original:expense.id}]}))).toThrow()
  })
})

it('支払日の月末丸めと、実際に期間内にある支払予定の確保',()=>{
  const p=periodFor('2025-02-28',31)
  const rules={...initial().rules,scheduled:[{id:expense.id,day:31,amount:5000,label:'架空の支払い'}]}
  expect(allocate(56760,rules,days(p.start,p.end),p).fixed).toBe(5000)
})

it('固定費の超過分だけを控除し、返金で超過が解消すると予算残額も戻る',()=>{
  const budget=allocate(56760,{...initial().rules,fixed:5000},30)
  const fixed={...expense,category:'essential' as const,amount:6500}
  const refund={...expense,id:'de09ceb8-9dc3-4e8e-932f-d606824522b5',kind:'refund' as const,amount:2000,original:fixed.id}
  expect(remaining(budget,spending([fixed],period)).leisure).toBe(22223)
  expect(remaining(budget,spending([fixed,refund],period)).leisure).toBe(23723)
  expect(remaining(budget,spending([{...fixed,amount:40000}],period)).leisure).toBe(-11277)
})

it('その他の収入の集計から削除済みと期間外の取引を除く',()=>{
  const income={...expense,kind:'income' as const}
  expect(otherIncomeTotal([expense,income,{...income,deletedAt:stamp},{...income,on:period.end}],period)).toBe(income.amount)
})

it('期間別の昼食回数がない旧形式を保持し、0回を含む新しい指定を復元できる',()=>{
  const data=initial()
  delete data.rules.periodBasis
  data.budgets.push({period,rules:data.rules,income:56760,confirmedAt:stamp})
  expect(decode(JSON.stringify(data))).toEqual(data)
  data.budgets[0].mealOverride=0
  expect(decode(JSON.stringify(data)).budgets[0].mealOverride).toBe(0)
  expect(()=>decode(JSON.stringify({...data,budgets:[{...data.budgets[0],mealOverride:32}]}))).toThrow()
})

describe('昼食費の1回あたりの目安',()=>{
  const rules=initial().rules
  it('週6日の既定値を維持し、東京の暦日が進むと回数を減らす',()=>{
    const allocation=allocate(56760,rules,days(period.start,period.end),period)
    expect(allocation.food).toBe(13000)
    expect(lunchAllowance(allocation.food,rules,period,'2026-11-24')).toMatchObject({lunches:26,estimated:true,perLunch:500})
    expect(lunchAllowance(12999,rules,period,'2026-12-02')).toMatchObject({lunches:20,perLunch:649})
    expect(lunchAllowance(500,rules,period,'2026-12-24').lunches).toBe(1)
    expect(lunchAllowance(500,rules,period,'2026-12-25')).toMatchObject({lunches:0,perLunch:0})
  })

  it('曜日と休みを境界内だけ集計し、休みが対象外の曜日なら重複控除しない',()=>{
    const week={start:'2026-11-30',end:'2026-12-07'}
    const schedule={...rules,lunchWeekdays:[1,3,5],lunchDaysOff:['2026-12-01','2026-12-02','2026-12-07']}
    expect(allocate(5000,schedule,7,week).food).toBe(1000)
    expect(lunchAllowance(751,schedule,week,'2026-12-02')).toMatchObject({lunches:1,estimated:false,perLunch:751})
    expect(lunchAllowance(751,schedule,week,'2026-12-05').lunches).toBe(0)
    expect(allocate(5000,{...schedule,lunchWeekdays:undefined},7,week).meals).toBe(5)
  })

  it('手動の回数を優先し、超過額と0円を返す',()=>{
    const week={start:'2026-11-30',end:'2026-12-07'}
    const manual={...rules,mealCount:3,lunchWeekdays:[1,2,3,4,5]}
    expect(allocate(5000,manual,7,week).food).toBe(1500)
    expect(lunchAllowance(-150,manual,week,'2026-12-03')).toEqual({lunches:2,estimated:true,perLunch:0,exceeded:150})
    expect(lunchAllowance(100,{...manual,mealCount:0},week,week.start).lunches).toBe(0)
    expect(lunchAllowance(100,{...rules,lunchWeekdays:[]},week,week.start).lunches).toBe(0)
  })
})

it('昼食済みの日を一度だけ除外し、休みと対象外の日は残り回数を減らさない',()=>{
  const week={start:'2026-11-30',end:'2026-12-07'}
  const rules={...initial().rules,lunchWeekdays:[1,3,5],lunchDaysOff:['2026-12-04']}
  const on='2026-12-02'
  expect(lunchAllowance(850,rules,week,on)).toMatchObject({lunches:1,perLunch:850})
  expect(lunchAllowance(850,rules,week,on,[on,on,'2026-12-03','2026-12-04','2026-11-30','2026-12-07']).lunches).toBe(0)
  expect(lunchAllowance(850,rules,week,on,[]).lunches).toBe(1)
  const approximate={...initial().rules,mealsPerWeek:1}
  expect(lunchAllowance(850,approximate,week,on,[on]).lunches).toBe(0)
})

it('v0.1.2のバックアップを読め、昼食済みの日付を同じスキーマ版で往復できる',()=>{
  const legacy={...initial(),rules:{...initial().rules,lunchWeekdays:[1,3,5],lunchDaysOff:['2026-12-04']},transactions:[expense]}
  expect(decode(JSON.stringify(legacy))).toEqual(legacy)
  const updated={...legacy,lunchCompletedDates:['2026-12-02']}
  expect(decode(JSON.stringify(updated))).toEqual(updated)
  expect(()=>decode(JSON.stringify({...updated,lunchCompletedDates:['2026-12-02','2026-12-02']}))).toThrow()
})

it('新規データは暦月基準で、旧データの給与日基準も読み込める',()=>{
  const fresh=initial()
  expect(activePeriod(fresh,'2026-12-01')).toEqual({start:'2026-12-01',end:'2027-01-01'})
  expect(activePeriod(fresh,'2024-02-29')).toEqual({start:'2024-02-01',end:'2024-03-01'})
  const old=decode(JSON.stringify({...fresh,rules:{...fresh.rules,periodBasis:undefined,payday:30}}))
  expect(activePeriod(old,'2026-12-01')).toEqual({start:'2026-11-30',end:'2026-12-30'})
})

it('移行は旧予算を保管し、給与・支出を重複なく新しい月に割り当てる',()=>{
  const old=initial()
  old.rules={...old.rules,periodBasis:undefined,payday:30}
  const q=activePeriod(old,'2026-12-01')
  old.budgets=[{period:q,rules:old.rules,income:56760,confirmedAt:stamp,mealOverride:20}]
  old.incomes=[{id:'cf54ff52-40bf-4336-9257-9689ee372640',amount:56760,on:'2026-11-30',name:'給与',status:'received',period:q.start,assignedOn:'2026-12-01',createdAt:stamp,updatedAt:stamp}]
  old.transactions=[{...expense,on:'2026-11-30'},{...expense,id:'1ed31488-19ea-426c-ac6d-24ac3ca062bd',on:'2026-12-01'}]
  const next=migratePeriods(old,{...old.rules,periodBasis:'calendar'},'2026-12-02',stamp)
  expect(next.periodArchive?.[0].budgets).toEqual(old.budgets)
  expect(next.periodArchive?.[0].assignments[0].period).toBe(q.start)
  expect(next.transactions).toEqual(old.transactions)
  expect(next.incomes).toEqual([{...old.incomes[0],period:'2026-12-01'}])
  expect(next.budgets.map(b=>[b.period.start,b.period.end,b.income])).toEqual([
    ['2026-11-01','2026-12-01',0],['2026-12-01','2027-01-01',56760],
  ])
  expect(next.budgets.map(b=>spending(next.transactions,b.period).leisure)).toEqual([2000,2000])
  const back=migratePeriods(next,{...next.rules,periodBasis:'payday',payday:30},'2026-12-02',stamp)
  expect(back.periodArchive).toHaveLength(2)
  expect(back.incomes[0]).toEqual(old.incomes[0])
  expect(back.transactions).toEqual(old.transactions)
})
