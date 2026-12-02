// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from './App'
import { activePeriod, initial, lunchAllowance, today, type Data } from './budget'
import { openData } from './store'

beforeEach(()=>{
  localStorage.clear()
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{})
  if(!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal=function(){this.open=true}
  }
})
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks()})

it('初回に給与を登録し、予算確定、支出、再起動、編集・削除まで操作できる',async()=>{
  const user=userEvent.setup()
  const mounted=render(<App/>)
  await user.click(await screen.findByRole('button',{name:'給与を登録'}))
  const income=within(screen.getByRole('dialog',{name:'給与を登録'}))
  await user.type(income.getByLabelText('手取り金額（円）'),'56760')
  await user.type(income.getByLabelText('収入名（任意）'),'架空給与')
  await user.click(income.getByRole('button',{name:'給与を保存'}))
  await screen.findByText('架空給与')
  await user.click(screen.getByRole('button',{name:'次へ'}))
  await screen.findByRole('heading',{name:'必要なお金を確認'})
  await user.type(screen.getByLabelText('固定費の合計（円・空欄で未設定）'),'5000')
  await user.click(screen.getByRole('button',{name:'配分を確認'}))
  await screen.findByRole('heading',{name:'自動配分を確認'})
  await user.click(screen.getByRole('button',{name:'この予算で始める'}))
  await screen.findByText('自由に使えるお金')
  const before=document.querySelector('.hero-amount')?.textContent
  await user.click(screen.getByRole('button',{name:'支出を追加'}))
  const transaction=within(screen.getByRole('dialog',{name:'支出を追加'}))
  await user.type(transaction.getByLabelText('金額（円）'),'500')
  await user.click(transaction.getByRole('button',{name:/詳細/}))
  await user.type(transaction.getByLabelText('店舗・名前（任意）'),'架空書店')
  await user.selectOptions(transaction.getByLabelText('分類'),'leisure')
  await user.click(transaction.getByRole('button',{name:'取引を保存'}))
  await screen.findByText('架空書店')
  expect(document.querySelector('.hero-amount')?.textContent).not.toBe(before)

  mounted.unmount()
  render(<App/>)
  await screen.findByText('架空書店')
  await user.click(screen.getByRole('button',{name:'履歴'}))
  const txId=(await openData()).data.transactions[0].id
  expect((await openData()).data.transactions.map(t=>t.id)).toEqual([txId])
  await user.click(screen.getByRole('button',{name:'架空書店を編集'}))
  const edit=within(screen.getByRole('dialog',{name:'取引を編集'}))
  await user.clear(edit.getByLabelText('金額（円）'))
  await user.type(edit.getByLabelText('金額（円）'),'250')
  await user.click(edit.getByRole('button',{name:'取引を保存'}))
  await waitFor(async()=>expect((await openData()).data.transactions[0].amount).toBe(250))
  await user.click(await screen.findByRole('button',{name:'架空書店を削除'}))
  await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'削除する'}))
  await user.click(await screen.findByRole('button',{name:'ホーム'}))
  await waitFor(()=>expect(document.querySelector('.hero-amount')?.textContent).toBe(before))
})

it('不正なバックアップは既存データを変更せず、正しいファイルは確認後に復元する',async()=>{
  const user=userEvent.setup()
  const start={...initial(),step:3}
  localStorage.setItem('okane-haibun-development',JSON.stringify({revision:1,body:JSON.stringify(start)}))
  render(<App/>)
  await user.click(await screen.findByRole('button',{name:'設定'}))
  const input=screen.getByLabelText('バックアップを選ぶ')
  await user.upload(input,new File(['{"schemaVersion":2}'],'test.json',{type:'application/json'}))
  await screen.findByRole('alert')
  expect(await openData()).toEqual({revision:1,data:start})
  const restored={...start,rules:{...start.rules,fixed:8000}}
  await user.upload(input,new File([JSON.stringify(restored)],'valid.json',{type:'application/json'}))
  const dialog=await screen.findByRole('dialog',{name:'バックアップを復元しますか？'})
  expect((await openData()).data.rules.fixed).toBeNull()
  await user.click(within(dialog).getByRole('button',{name:'復元する'}))
  await waitFor(async()=>expect((await openData()).data).toEqual(restored))
})

it('予定給与を入金済みに変えると、差分の確認後に一度だけ配分される',async()=>{
  const user=userEvent.setup()
  const start={...initial(),step:3,rules:{...initial().rules,fixed:0}}
  localStorage.setItem('okane-haibun-development',JSON.stringify({revision:1,body:JSON.stringify(start)}))
  render(<App/>)
  await user.click(await screen.findByRole('button',{name:'給与を登録'}))
  let dialog=within(screen.getByRole('dialog'))
  await user.type(dialog.getByLabelText('手取り金額（円）'),'45000')
  await user.type(dialog.getByLabelText('収入名（任意）'),'架空の予定')
  await user.selectOptions(dialog.getByLabelText('入金状況'),'planned')
  await user.click(dialog.getByRole('button',{name:'給与を保存'}))
  await screen.findByText('架空の予定')
  expect(document.querySelector('.hero-amount')?.textContent).toBe('0円')
  await user.click(screen.getByRole('button',{name:'架空の予定を編集'}))
  dialog=within(screen.getByRole('dialog'))
  await user.selectOptions(dialog.getByLabelText('入金状況'),'received')
  await user.click(dialog.getByRole('button',{name:'給与を保存'}))
  dialog=within(await screen.findByRole('dialog',{name:'予算の再計算'}))
  expect(dialog.getByText(/入金済み 45,000円/)).toBeDefined()
  expect((await openData()).data.incomes[0].status).toBe('planned')
  await user.click(dialog.getByRole('button',{name:'変更を確定'}))
  await screen.findByText('予算を確定しました。')
  const saved=(await openData()).data
  expect(saved.incomes.map(i=>i.status)).toEqual(['received'])
  expect(saved.budgets[0].income).toBe(45000)
})

function budgetFixture():Data {
  const data=initial()
  data.step=3
  data.rules.fixed=5000
  const period=activePeriod(data,today())
  const prior=activePeriod(data,new Date(Date.parse(period.start)-86400000).toISOString().slice(0,10))
  data.budgets=[period,prior].map(period=>({period,rules:data.rules,income:56760,confirmedAt:new Date().toISOString()}))
  localStorage.setItem('okane-haibun-development',JSON.stringify({revision:1,body:JSON.stringify(data)}))
  return data
}

it('金額と分類だけで支出を登録し、固定費超過だけがホームの残額に反映される',async()=>{
  budgetFixture()
  const user=userEvent.setup()
  render(<App/>)
  const add=await screen.findByRole('button',{name:'支出を追加'})
  const balance=()=>Number(document.querySelector('.hero-amount')?.textContent?.replace(/[円,]/g,''))
  const before=balance()
  await user.click(add)
  const fields=within(screen.getByRole('dialog'))
  expect(fields.queryByRole('textbox',{name:'店舗・名前（任意）'})).toBeNull()
  await user.type(fields.getByRole('spinbutton',{name:'金額（円）'}),'6500')
  await user.selectOptions(fields.getByLabelText('分類'),'essential')
  await user.click(fields.getByRole('button',{name:'取引を保存'}))
  await screen.findByText(/超過 1,500円/)
  expect(balance()).toBe(before-1500)
  expect((await openData()).data.transactions[0]).toMatchObject({kind:'expense',on:today(),merchant:'',memo:''})

  await user.click(add)
  await user.click(screen.getByRole('button',{name:/詳細/}))
  await user.selectOptions(screen.getByLabelText('種類'),'income')
  expect(screen.getByText(/その他の収入は履歴と分析に記録/)).toBeDefined()
  await user.type(screen.getByRole('spinbutton',{name:'金額（円）'}),'2000')
  await user.click(screen.getByRole('button',{name:'取引を保存'}))
  await screen.findByText('保存しました。')
  expect(balance()).toBe(before-1500)
  await user.click(screen.getByRole('button',{name:'分析'}))
  const row=screen.getByText('その他の収入（配分対象外）').parentElement!
  expect(within(row).getByText('2,000円')).toBeDefined()
})

it('期間の昼食回数を0回に変更・保存し、他期間と全体設定を維持する',async()=>{
  const previous=budgetFixture()
  const user=userEvent.setup()
  const first=render(<App/>)
  await user.click(await screen.findByRole('button',{name:'この期間の昼食回数を変更'}))
  await user.type(screen.getByRole('spinbutton',{name:'この期間の昼食回数'}),'0')
  await user.click(screen.getByRole('button',{name:'変更後の予算を確認'}))
  await screen.findByText(/昼食 0回 ×/)
  expect((await openData()).data).toEqual(previous)
  await user.click(screen.getByRole('button',{name:'変更を確定'}))
  await screen.findByText(/昼食 0回（この期間の指定）/)
  const {data}=await openData()
  expect(data.rules).toEqual(previous.rules)
  expect(data.budgets.find(b=>b.period.start===previous.budgets[1].period.start)).toEqual(previous.budgets[1])
  expect(data.budgets.find(b=>b.period.start===previous.budgets[0].period.start)?.income).toBe(56760)
  first.unmount()
  render(<App/>)
  await screen.findByText(/昼食 0回（この期間の指定）/)
  await user.click(screen.getByRole('button',{name:'この期間の昼食回数を変更'}))
  await user.clear(screen.getByRole('spinbutton',{name:'この期間の昼食回数'}))
  await user.click(screen.getByRole('button',{name:'変更後の予算を確認'}))
  await user.click(screen.getByRole('button',{name:'変更を確定'}))
  await waitFor(async()=>expect((await openData()).data.budgets.every(b=>b.mealOverride===undefined)).toBe(true))
})

it('昼食支出の登録・編集・削除で目安を更新し、同じ期間の履歴から確認できる',async()=>{
  const data=budgetFixture()
  const user=userEvent.setup()
  const p=data.budgets[0].period
  render(<App/>)
  const region=within(await screen.findByRole('region',{name:'昼食費'}))
  const read=(label:RegExp)=>region.getByText(label).parentElement?.querySelector('strong')?.textContent
  const initialBalance=read(/^昼食費の残り$/)
  const scheduled=read(/^残りの昼食予定回数/)
  const initialBudget=Number(initialBalance?.replace(/[^0-9]/g,''))
  expect(scheduled).toBe(lunchAllowance(initialBudget,data.rules,p,today()).lunches+'回')
  await user.click(screen.getByRole('button',{name:'支出を追加'}))
  let dialog=within(screen.getByRole('dialog'))
  await user.type(dialog.getByLabelText('金額（円）'),String(initialBudget+100))
  await user.selectOptions(dialog.getByLabelText('分類'),'food')
  await user.click(dialog.getByRole('button',{name:'取引を保存'}))
  await region.findByText('昼食費を100円超過しています。')
  expect(read(/^1日あたり/)).toBe('0円')
  expect(read(/^残りの昼食予定回数/)).toBe(scheduled)
  await user.click(screen.getByRole('button',{name:'履歴'}))
  await user.click(screen.getByRole('button',{name:'支出を編集'}))
  dialog=within(screen.getByRole('dialog'))
  await user.clear(dialog.getByLabelText('金額（円）'))
  await user.type(dialog.getByLabelText('金額（円）'),'500')
  await user.click(dialog.getByRole('button',{name:'取引を保存'}))
  await user.click(screen.getByRole('button',{name:'ホーム'}))
  const changed=within(screen.getByRole('region',{name:'昼食費'}))
  expect(changed.getByText((initialBudget-500).toLocaleString('ja-JP')+'円')).toBeDefined()
  const perLunch=lunchAllowance(initialBudget-500,data.rules,p,today()).perLunch
  expect(changed.getByText(/^1日あたり/).parentElement?.querySelector('strong')?.textContent).toBe(perLunch.toLocaleString('ja-JP')+'円')
  await user.click(screen.getByRole('button',{name:'履歴'}))
  await user.click(screen.getByRole('button',{name:'支出を削除'}))
  await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'削除する'}))
  await user.click(screen.getByRole('button',{name:'ホーム'}))
  await waitFor(()=>expect(within(screen.getByRole('region',{name:'昼食費'})).getByText(initialBalance!)).toBeDefined())
})

it('設定で曜日と休みを保存し、現在期間の昼食予定に反映する',async()=>{
  const data=budgetFixture()
  const user=userEvent.setup()
  render(<App/>)
  await user.click(await screen.findByRole('button',{name:'設定'}))
  await user.click(screen.getByRole('checkbox',{name:'曜日を指定する'}))
  await user.click(screen.getByRole('checkbox',{name:'土曜'}))
  fireEvent.change(screen.getByLabelText('昼食を取らない日'),{target:{value:today()}})
  await user.click(screen.getByRole('button',{name:'休みを追加'}))
  await user.click(screen.getByRole('button',{name:'変更後の予算を確認'}))
  await user.click(screen.getByRole('button',{name:'変更を確定'}))
  await screen.findByText('予算を確定しました。')
  const saved=(await openData()).data
  const current=saved.budgets.find(b=>b.period.start===data.budgets[0].period.start)!
  expect(current.rules.lunchWeekdays).toEqual([1,2,3,4,5])
  expect(current.rules.lunchDaysOff).toEqual([today()])
  expect(saved.budgets.find(b=>b.period.start===data.budgets[1].period.start)).toEqual(data.budgets[1])
  await user.click(screen.getByRole('button',{name:'ホーム'}))
  expect(screen.getByText('残りの昼食予定回数')).toBeDefined()
})

it('同日の複数支出を候補として扱い、昼食済みの確定・再読み込み・取り消しを反映する',async()=>{
  const data=budgetFixture()
  const user=userEvent.setup()
  const first=render(<App/>)
  const lunch=within(await screen.findByRole('region',{name:'昼食費'}))
  const scheduled=lunchAllowance(0,data.rules,data.budgets[0].period,today()).lunches
  const count=()=>screen.getByText(/^残りの昼食予定回数/).parentElement?.querySelector('strong')?.textContent
  expect(lunch.getByText('昼食未済')).toBeDefined()
  expect(count()).toBe(scheduled+'回')
  for(const yen of ['200','300']) {
    await user.click(screen.getByRole('button',{name:'支出を追加'}))
    const dialog=within(screen.getByRole('dialog'))
    await user.type(dialog.getByLabelText('金額（円）'),yen)
    await user.selectOptions(dialog.getByLabelText('分類'),'food')
    await user.click(dialog.getByRole('button',{name:'取引を保存'}))
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
  }
  expect(lunch.getByText('昼食済みの候補（昼食支出あり）')).toBeDefined()
  expect(count()).toBe(scheduled+'回')
  await user.click(lunch.getByRole('button',{name:'昼食済みにする'}))
  await lunch.findByText('昼食済み')
  expect(count()).toBe((scheduled-1)+'回')
  expect((await openData()).data.lunchCompletedDates).toEqual([today()])
  first.unmount()
  render(<App/>)
  await user.click(await screen.findByRole('button',{name:'昼食済みを取り消す'}))
  await screen.findByText('昼食済みの候補（昼食支出あり）')
  expect(count()).toBe(scheduled+'回')
  expect((await openData()).data.transactions).toHaveLength(2)
})

it.each([0,5500])('資金不足時は昼食の必要予算と配分可能額を区別する（給与%s円）',async income=>{
  const data=budgetFixture()
  data.budgets[0].income=income
  localStorage.setItem('okane-haibun-development',JSON.stringify({revision:1,body:JSON.stringify(data)}))
  render(<App/>)
  const lunch=within(await screen.findByRole('region',{name:'昼食費'}))
  expect(lunch.getByText('必要な昼食予算の残り')).toBeDefined()
  expect(lunch.queryByText(/^1日あたり使える昼食費/)).toBeNull()
  const allowance=lunch.getByText(/^1日あたりの配分可能額/).parentElement?.querySelector('strong')?.textContent
  const lunches=lunchAllowance(0,data.rules,data.budgets[0].period,today()).lunches
  const funded=Math.max(0,income-5000)
  expect(allowance).toBe(Math.floor(funded/lunches)+'円')
  expect(lunch.getByText(new RegExp(income===0?'入金済み給与がありません':'給与が不足しています'))).toBeDefined()
})

it('11月30日入金を12月の予算に割り当て、閲覧版も同じ履歴を表示する',async()=>{
  vi.setSystemTime(new Date('2026-12-02T03:00:00Z'))
  const data=budgetFixture()
  const user=userEvent.setup()
  const first=render(<App/>)
  await user.click(await screen.findByRole('button',{name:'給与を登録'}))
  const dialog=within(screen.getByRole('dialog'))
  const received='2026-11-30'
  const targetMonth='2026-12'
  await user.type(dialog.getByLabelText('手取り金額（円）'),'56760')
  await user.type(dialog.getByLabelText('収入名（任意）'),'月を指定した給与')
  fireEvent.change(dialog.getByLabelText('入金日'),{target:{value:received}})
  fireEvent.change(dialog.getByLabelText('この給与を使う月'),{target:{value:targetMonth}})
  expect(dialog.getByText(new RegExp(targetMonth.replace('-','/')+'/01'))).toBeDefined()
  await user.click(dialog.getByRole('button',{name:'給与を保存'}))
  await user.click(await screen.findByRole('button',{name:'変更を確定'}))
  await screen.findByText('予算を確定しました。')
  const saved=(await openData()).data
  expect(saved.incomes[0]).toMatchObject({on:received,period:targetMonth+'-01',assignedOn:targetMonth+'-01',amount:56760})
  expect(saved.transactions).toEqual(data.transactions)
  first.unmount()
  render(<App snapshot={saved}/>)
  await user.click(screen.getByRole('button',{name:'履歴'}))
  fireEvent.change(screen.getByLabelText('表示期間を選ぶ'),{target:{value:targetMonth+'-01'}})
  expect(screen.getByText('月を指定した給与')).toBeDefined()
  expect(screen.getByText('暦月基準')).toBeDefined()
})

it('既存の確定予算の基準変更は確認まで保存せず、確定後も旧予算を保管する',async()=>{
  const previous=budgetFixture()
  delete previous.rules.periodBasis
  previous.rules.payday=30
  previous.budgets=previous.budgets.map(b=>({...b,period:activePeriod({...previous,budgets:[]},b.period.start)}))
  localStorage.setItem('okane-haibun-development',JSON.stringify({revision:1,body:JSON.stringify(previous)}))
  const user=userEvent.setup()
  render(<App/>)
  await user.click(await screen.findByRole('button',{name:'設定'}))
  await user.selectOptions(screen.getByLabelText('予算期間の基準'),'calendar')
  await user.click(screen.getByRole('button',{name:'変更後の予算を確認'}))
  const dialog=within(await screen.findByRole('dialog',{name:'予算期間の移行を確認'}))
  expect(dialog.getByText(/^変更前の予算/)).toBeDefined()
  expect(dialog.getByText(/^変更後の予算/)).toBeDefined()
  expect((await openData()).data).toEqual(previous)
  await user.click(dialog.getByRole('button',{name:'変更を確定'}))
  await screen.findByText('予算を確定しました。')
  const {data}=await openData()
  expect(data.rules.periodBasis).toBe('calendar')
  expect(data.periodArchive?.[0].budgets).toEqual(previous.budgets)
})
