// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from './App'
import { initial } from './budget'
import { openData } from './store'

beforeEach(()=>{
  localStorage.clear()
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{})
  if(!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal=function(){this.open=true}
  }
})
afterEach(()=>{cleanup();vi.restoreAllMocks()})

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
  await user.click(screen.getByRole('button',{name:'暦月'}))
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
