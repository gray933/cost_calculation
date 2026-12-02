import { z } from 'zod'

export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(new Date())
const date = z.iso.date().refine(d => d >= '1900-01-01' && d <= '9998-12-31')
const yen = z.number().int().min(0).max(100_000_000)
const percent = z.number().int().min(0).max(100)
const id = z.string().uuid()
export const categories = {food:'昼食', leisure:'娯楽', essential:'固定費・必要経費', other:'未分類'} as const
export const kinds = {expense:'支出', income:'その他の収入', transfer:'振替', refund:'返金'} as const
const category = z.enum(['food','leisure','essential','other'])
const kind = z.enum(['expense','income','transfer','refund'])
export const presets = {'バランス':[25,45,65], '貯金重視':[40,60,80], '自由費重視':[10,25,45]} as const
const scheduledCost = z.object({id,label:z.string().trim().min(1).max(120),amount:yen.min(1),day:z.number().int().min(1).max(31)})
const rules = z.object({
  payday:z.number().int().min(1).max(31), mealPrice:yen, mealsPerWeek:z.number().int().min(0).max(7),
  lunchWeekdays:z.array(z.number().int().min(0).max(6)).max(7).refine(v=>new Set(v).size===v.length).optional(),
  lunchDaysOff:z.array(date).max(366).refine(v=>new Set(v).size===v.length).optional(),
  mealCount:z.number().int().min(0).max(31).nullable(), fixed:yen.nullable(), necessary:yen,
  reserveMode:z.enum(['percent','fixed']), reservePercent:percent, reserveFixed:yen,
  rates:z.tuple([percent,percent,percent]), scheduled:z.array(scheduledCost).max(30),
})
const period = z.object({start:date,end:date}).refine(p=>p.start<p.end)
const income = z.object({id,amount:yen.min(1),on:date,name:z.string().max(120),status:z.enum(['planned','received']),period:date,assignedOn:date,createdAt:z.iso.datetime(),updatedAt:z.iso.datetime()})
const transaction = z.object({id,amount:yen.min(1),on:date,merchant:z.string().max(120),memo:z.string().max(500),category,kind,original:id.nullable(),createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),deletedAt:z.iso.datetime().optional()})
const snapshot = z.object({period,rules,mealOverride:z.number().int().min(0).max(31).optional(),income:z.number().int().min(0).max(1_000_000_000_000), confirmedAt:z.iso.datetime()})
export const dataSchema = z.object({
  schemaVersion:z.literal(1), lunchCompletedDates:z.array(date).refine(v=>new Set(v).size===v.length).optional(), step:z.number().int().min(0).max(3), rules,
  incomes:z.array(income).max(10000), transactions:z.array(transaction).max(10000), budgets:z.array(snapshot).max(3000),
}).superRefine((data, ctx) => {
  const invalid = (message:string) => ctx.addIssue({code:'custom',message})
  if (new Set([...data.incomes, ...data.transactions].map(row=>row.id)).size !== data.incomes.length + data.transactions.length) invalid('記録のIDが重複しています')
  const budgets = [...data.budgets].sort((a,b)=>a.period.start.localeCompare(b.period.start))
  if (budgets.some((b,i)=>i>0 && budgets[i-1].period.end>b.period.start)) invalid('確定した予算期間が重複しています')
  const byId = new Map(data.transactions.map(t=>[t.id,t]))
  const refunded = new Map<string,number>()
  for (const t of data.transactions) {
    if (t.kind !== 'refund' || t.deletedAt) continue
    const original = t.original ? byId.get(t.original) : undefined
    if (!original || original.deletedAt || original.kind !== 'expense' || original.on > t.on) {
      invalid('返金には有効な元の支出が必要です')
      continue
    }
    const total = (refunded.get(original.id) ?? 0) + t.amount
    refunded.set(original.id,total)
    if (total > original.amount) invalid('返金の合計が元の支出を超えています')
  }
})
export type Data = z.infer<typeof dataSchema>
export type Rules = Data['rules']
export type Period = z.infer<typeof period>
export type Income = z.infer<typeof income>
export type Transaction = z.infer<typeof transaction>
export type Snapshot = z.infer<typeof snapshot>
export const initial = ():Data=>({
  schemaVersion:1,step:0,incomes:[],transactions:[],budgets:[],
  rules:{payday:25,mealPrice:500,mealsPerWeek:6,mealCount:null,fixed:null,necessary:0,reserveMode:'percent',reservePercent:5,reserveFixed:0,rates:[25,45,65],scheduled:[]},
})

function anchor(year:number, month:number, day:number) {
  const last = new Date(Date.UTC(year,month+1,0)).getUTCDate()
  return new Date(Date.UTC(year,month,Math.min(day,last))).toISOString().slice(0,10)
}
export function periodFor(on:string, day:number):Period {
  const [year,month] = on.split('-').map(Number)
  const current = anchor(year,month-1,day)
  return on < current ? {start:anchor(year,month-2,day),end:current} : {start:current,end:anchor(year,month,day)}
}
export const days = (start:string,end:string) => (Date.parse(end)-Date.parse(start))/86_400_000
export const within = (on:string,p:Period) => p.start<=on && on<p.end
export function activePeriod(data:Data,on:string):Period {
  const saved = data.budgets.find(b=>within(on,b.period))
  if(saved) return saved.period
  const p=periodFor(on,data.rules.payday)
  for(const b of data.budgets) {
    if (b.period.end<=on && b.period.end>p.start) p.start=b.period.end
    if (b.period.start>on && b.period.start<p.end) p.end=b.period.start
  }
  return p
}
export const incomeTotal = (incomes:Income[],p:Period,status:Income['status']='received') =>
  incomes.filter(i=>i.period===p.start && i.status===status).reduce((sum,i)=>sum+i.amount,0)

// Date-only budget boundaries are Tokyo calendar dates. UTC arithmetic counts the dates without DST.
export function isLunchDay(on:string,rules:Rules) {
  return !(rules.lunchDaysOff ?? []).includes(on)
    && (rules.lunchWeekdays?.includes(new Date(on).getUTCDay()) ?? true)
}

export const hasLunchExpense = (transactions:Transaction[], on:string) =>
  transactions.some(t=>t.kind==='expense' && t.category==='food' && t.on===on && !t.deletedAt)

function eligibleLunchDays(period:Period, rules:Rules) {
  const length = days(period.start,period.end)
  if(length<=0) return 0
  const weekdays = rules.lunchWeekdays
  const first = new Date(period.start).getUTCDay()
  let count = length
  if(weekdays) {
    count = Math.floor(length/7)*weekdays.length
    for(let offset=0;offset<length%7;offset++) {
      if(weekdays.includes((first+offset)%7)) count++
    }
  }
  const skipped = (rules.lunchDaysOff ?? []).filter(on=>
    within(on,period) && (!weekdays || weekdays.includes(new Date(on).getUTCDay())))
  return count-skipped.length
}

function plannedLunchCount(rules:Rules, periodDays:number, period?:Period) {
  if(rules.mealCount!==null) return rules.mealCount
  if(!period) return Math.ceil(periodDays*rules.mealsPerWeek/7)
  const eligible = eligibleLunchDays(period,rules)
  return rules.lunchWeekdays ? eligible : Math.ceil(eligible*rules.mealsPerWeek/7)
}

export function lunchAllowance(foodRemaining:number, rules:Rules, period:Period, on:string, completedDates:readonly string[]=[]) {
  const eligible = eligibleLunchDays(period,rules)
  const remainingPeriod={start:on<period.start?period.start:on,end:period.end}
  const future = eligibleLunchDays(remainingPeriod,rules)
  const planned = plannedLunchCount(rules,days(period.start,period.end),period)
  const estimated = !rules.lunchWeekdays || (rules.mealCount!==null && planned!==eligible)
  const pending = rules.mealCount!==null
    ? (eligible===0 ? 0 : Math.ceil(planned*future/eligible))
    : (rules.lunchWeekdays ? future : Math.ceil(future*rules.mealsPerWeek/7))
  const completed = new Set(completedDates.filter(day=>within(day,remainingPeriod) && isLunchDay(day,rules)))
  const lunches = Math.max(0,pending-completed.size)
  return {
    lunches, estimated,
    perLunch:lunches===0 ? 0 : Math.floor(Math.max(0,foodRemaining)/lunches),
    exceeded:Math.max(0,-foodRemaining),
  }
}

export function allocate(income:number, rules:Rules, periodDays:number, period?:Period) {
  const meals = plannedLunchCount(rules,periodDays,period)
  const food = rules.mealPrice*meals
  const fixed = (rules.fixed ?? 0)+rules.necessary+(period?scheduledPayments(rules,period):rules.scheduled).reduce((sum,cost)=>sum+cost.amount,0)
  const essential = food+fixed
  const shortage = Math.max(0,essential-income)
  const target = rules.reserveMode==='fixed' ? rules.reserveFixed : Math.ceil(income*rules.reservePercent/10000)*100
  const reserve = Math.min(Math.max(0,income-essential),target)
  const surplus = Math.max(0,income-essential-reserve)
  const tiers = [Math.min(surplus,20000), Math.min(Math.max(surplus-20000,0),30000), Math.max(surplus-50000,0)]
  const savings = tiers.reduce((sum,amount,index)=>sum+Math.floor(amount*rules.rates[index]/100),0)
  return {income,meals,food,fixed,shortage,reserve,savings,leisure:surplus-savings}
}
export function spending(transactions:Transaction[], p:Period) {
  const totals = {food:0,leisure:0,essential:0,other:0}
  const live = transactions.filter(t=>!t.deletedAt)
  const originals = new Map(live.map(t=>[t.id,t]))
  for (const t of live.filter(t=>within(t.on,p))) {
    if(t.kind==='expense') totals[t.category]+=t.amount
    if(t.kind==='refund' && t.original) {
      const original=originals.get(t.original)
      if(original) totals[original.category]-=t.amount
    }
  }
  return totals
}
// Other income is recorded for reporting; only received payroll funds allocation.
export function otherIncomeTotal(transactions:Transaction[], p:Period) {
  return transactions.reduce((sum,t)=>t.kind==='income'&&!t.deletedAt&&within(t.on,p) ? sum+t.amount : sum,0)
}
export function remaining(a:ReturnType<typeof allocate>, totals:ReturnType<typeof spending>) {
  const essentialOverrun = Math.max(0, totals.essential-a.fixed)
  return {food:a.food-totals.food,leisure:a.leisure-totals.leisure-totals.other-essentialOverrun}
}
export const decode = (text:string) => dataSchema.parse(JSON.parse(text))

export function scheduledPayments(rules:Rules,p:Period) {
  const [year,month]=p.start.split('-').map(Number)
  return rules.scheduled.flatMap(cost=>[anchor(year,month-1,cost.day),anchor(year,month,cost.day)]
    .filter(on=>within(on,p)).map(on=>({...cost,on}))).sort((a,b)=>a.on.localeCompare(b.on))
}
