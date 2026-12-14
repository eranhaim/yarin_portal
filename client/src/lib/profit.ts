// The profit calculator (Yarin, 10 Dec, item 6: "רווח ליחידה, באנדל וסל ממוצע"): what stays from one deal, the
// average deal, and what a complementary service adds. Rules only, no AI.
// The rules are the same as in server/src/game/profit.ts, so the page shows while typing exactly what the server
// saves and what Adi reads. server/scripts/profit-check.ts runs the same hand-checked cases on both files: keep the
// part between the two marks identical in both.

// ---- shared rules: start ----
/** Israel's VAT (18% since January 2025). */
export const VAT_RATE = 0.18

/** 'licensed': עוסק מורשה or a company (charges VAT and gets the VAT of expenses back). 'exempt': עוסק פטור. */
export type VatStatus = 'licensed' | 'exempt'
export type ProfitKind = 'service' | 'digital' | 'physical'

export type ProfitCost = {
  name: string
  amount: number
  /** 'ils': ₪ for one deal. 'percent': a share of what the customer pays (a clearing fee, a commission). */
  unit: 'ils' | 'percent'
  /** The ₪ amount includes VAT. Not used for a percent. */
  withVat: boolean
}

export type ProfitAddon = {
  on: boolean
  name: string
  price: number | null
  /** The direct cost of one sale of the addon, in ₪. */
  cost: number | null
  costWithVat: boolean
  /** Percent of the buyers who add it. */
  take: number
}

export type ProfitInput = {
  kind: ProfitKind
  vat: VatStatus
  name: string
  /** What the customer pays for one deal. */
  price: number | null
  /** The prices here (the deal, the month's income, the addon) include VAT. Only for 'licensed'. */
  priceWithVat: boolean
  costs: ProfitCost[]
  /** Hours of work that one deal takes. */
  hours: number | null
  /** The income of one month and the number of deals in it: the average deal. */
  monthIncome: number | null
  monthDeals: number | null
  /** The fixed expenses of a month, for the number of deals that covers them. */
  fixedMonthly: number | null
  addon: ProfitAddon
}

export type ProfitCostLine = { name: string; net: number; share: number }

export type ProfitResult = {
  /** What the customer pays, with VAT when the business charges it. */
  paid: number
  /** The VAT that goes to the state out of that. */
  vatOut: number
  /** What the business keeps before the costs: the price without VAT. */
  revenue: number
  costs: ProfitCostLine[]
  costTotal: number
  /** The direct profit of one deal, and its share of the revenue (0 to 100; null without a price). */
  profit: number
  margin: number | null
  perHour: number | null
  biggest: ProfitCostLine | null
  /** The profit of one deal after a price that is 10% higher (percent costs grow with it). */
  profitPlus10: number
  /** Deals a month that cover the fixed expenses. null: not known, or a deal leaves no profit. */
  breakEven: number | null
  /** The average deal, as the customer wrote it and without VAT. */
  avgDeal: number | null
  avgDealNet: number | null
  addon: {
    /** The price without VAT, the cost without VAT that can be claimed back, and what one sale of it leaves. */
    revenue: number
    cost: number
    profit: number
    /** The average deal with the addon, in the same form as the prices (with or without VAT) and without VAT. */
    newAvg: number
    newAvgNet: number
    /** How much the average deal grows, in percent. */
    lift: number | null
    /** The profit it adds to an average deal, and to a month. */
    addedPerDeal: number
    addedPerMonth: number | null
  } | null
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10
const positive = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/**
 * What a ₪ expense costs the business. A licensed dealer gets the VAT back, so the cost is the amount without VAT.
 * An exempt dealer pays the VAT and keeps paying it, so the cost is the amount with VAT.
 */
export function costNet(amount: number, withVat: boolean, vat: VatStatus, rate = VAT_RATE): number {
  if (vat === 'licensed') return withVat ? amount / (1 + rate) : amount
  return withVat ? amount : amount * (1 + rate)
}

/** A price as the business keeps it: a licensed dealer passes the VAT on, an exempt dealer charges none. */
export function priceNet(price: number, withVat: boolean, vat: VatStatus, rate = VAT_RATE): number {
  return vat === 'licensed' && withVat ? price / (1 + rate) : price
}

/** A price as the customer pays it. */
export function pricePaid(price: number, withVat: boolean, vat: VatStatus, rate = VAT_RATE): number {
  return vat === 'licensed' && !withVat ? price * (1 + rate) : price
}

export function profitOf(input: ProfitInput, rate = VAT_RATE): ProfitResult {
  const withVat = input.vat === 'licensed' && input.priceWithVat
  const price = positive(input.price) ? input.price : 0
  const revenue = priceNet(price, withVat, input.vat, rate)
  const paid = pricePaid(price, withVat, input.vat, rate)

  const costOf = (c: ProfitCost, paidNow: number) => (c.unit === 'percent' ? (paidNow * c.amount) / 100 : costNet(c.amount, c.withVat, input.vat, rate))
  const used = input.costs.filter((c) => positive(c.amount))
  const raw = used.map((c) => ({ name: c.name.trim(), net: costOf(c, paid) }))
  const costTotal = raw.reduce((sum, c) => sum + c.net, 0)
  const costs = raw.map((c) => ({ name: c.name, net: round2(c.net), share: costTotal > 0 ? round1((c.net / costTotal) * 100) : 0 }))
  const profit = revenue - costTotal
  const biggest = costs.length ? costs.reduce((max, c) => (c.net > max.net ? c : max)) : null

  const costTotalPlus10 = used.reduce((sum, c) => sum + costOf(c, paid * 1.1), 0)
  const profitPlus10 = revenue * 1.1 - costTotalPlus10

  const avgDeal = positive(input.monthIncome) && positive(input.monthDeals) ? input.monthIncome / input.monthDeals : null
  const avgDealNet = avgDeal === null ? null : priceNet(avgDeal, withVat, input.vat, rate)

  let addon: ProfitResult['addon'] = null
  if (input.addon.on && positive(input.addon.price)) {
    const addRevenue = priceNet(input.addon.price, withVat, input.vat, rate)
    const addCost = positive(input.addon.cost) ? costNet(input.addon.cost, input.addon.costWithVat, input.vat, rate) : 0
    const take = Math.min(100, Math.max(0, input.addon.take)) / 100
    // The base is the average deal when it is known, and the price of one deal when it is not.
    const base = avgDeal ?? price
    const baseNet = avgDealNet ?? revenue
    const addedPerDeal = take * (addRevenue - addCost)
    addon = {
      revenue: round2(addRevenue),
      cost: round2(addCost),
      profit: round2(addRevenue - addCost),
      newAvg: round2(base + take * input.addon.price),
      newAvgNet: round2(baseNet + take * addRevenue),
      lift: base > 0 ? round1(((take * input.addon.price) / base) * 100) : null,
      addedPerDeal: round2(addedPerDeal),
      addedPerMonth: positive(input.monthDeals) ? round2(addedPerDeal * input.monthDeals) : null,
    }
  }

  return {
    paid: round2(paid),
    vatOut: round2(paid - revenue),
    revenue: round2(revenue),
    costs,
    costTotal: round2(costTotal),
    profit: round2(profit),
    margin: revenue > 0 ? round1((profit / revenue) * 100) : null,
    perHour: positive(input.hours) && price > 0 ? round2(profit / input.hours) : null,
    biggest,
    profitPlus10: round2(profitPlus10),
    breakEven: positive(input.fixedMonthly) && profit > 0 ? Math.ceil(input.fixedMonthly / profit) : null,
    avgDeal: avgDeal === null ? null : round2(avgDeal),
    avgDealNet: avgDealNet === null ? null : round2(avgDealNet),
    addon,
  }
}

/** The first amount of money in a text ("קורס 12 שבועות ב-1,170 ש״ח" gives 1170). null when there is none. */
export function firstAmount(text: string): number | null {
  const clean = text.replace(/[\u200e\u200f]/g, '').replace(/\d+(?:\.\d+)?\s*%/g, ' ')
  const NUM = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)'
  const MONEY = '(?:₪|ש["״\']?ח|שקל(?:ים)?)'
  const valueOf = (hit: string | undefined) => {
    const value = hit ? Number(hit.replace(/,/g, '')) : NaN
    return Number.isFinite(value) && value > 0 ? value : null
  }
  // An amount next to a money sign or word wins.
  const marked = new RegExp(`${MONEY}\\s*${NUM}|${NUM}\\s*${MONEY}`).exec(clean)
  if (marked) return valueOf(marked[1] ?? marked[2])
  // Without one: the first number of 10 or more (so "3 מפגשים ב-450" gives 450).
  for (const m of clean.matchAll(new RegExp(`(?<![\\d.,])${NUM}(?![\\d])`, 'g'))) {
    const value = valueOf(m[1])
    if (value !== null && value >= 10) return value
  }
  return null
}

// ---- shared rules: end ----

// ---------- What the page gets from the server ----------

export type ProfitPlan = ProfitInput & { decision: string; nextStep: string; nextOn: string | null; nextDone: boolean; savedAt?: string }

export type ProfitSources = {
  products: { text: string; amount: number | null; from: string }[]
  costs: { name: string; amount: number; per: 'deal' | 'month'; from: string }[]
  aov: { text: string; from: string } | null
  crm: { deals: number; value: number; average: number | null; goalDeal: number | null }
  lastMonth: { month: string; income: number; payments: number; deals: number; dealsValue: number }
  finance: { month: string; income: number | null; fixed: number | null; variable: number | null; lines: { name: string; amount: number; kind: 'fixed' | 'expense' }[] } | null
}

export type ProfitResponse = { plan: ProfitPlan | null; result: ProfitResult | null; sources: ProfitSources; vatRate: number }

export const EMPTY_PROFIT: ProfitPlan = {
  kind: 'service',
  vat: 'licensed',
  name: '',
  price: null,
  priceWithVat: true,
  costs: [],
  hours: null,
  monthIncome: null,
  monthDeals: null,
  fixedMonthly: null,
  addon: { on: false, name: '', price: null, cost: null, costWithVat: true, take: 30 },
  decision: '',
  nextStep: '',
  nextOn: null,
  nextDone: false,
}

/** The words of the page by the kind of business: a service has "עסקה" and "לקוח", a shop has "הזמנה". */
export const PROFIT_WORDS: Record<ProfitKind, { label: string; hint: string; deal: string; deals: string; aDeal: string; item: string; addon: string; theAddon: string; focus: string; costs: string[] }> = {
  service: {
    label: 'שירות או ליווי',
    hint: 'אימון, ייעוץ, טיפול, סדנה, שירות ללקוח',
    deal: 'עסקה',
    deals: 'עסקאות',
    aDeal: 'עסקה אחת',
    item: 'השירות או החבילה',
    addon: 'שירות משלים',
    theAddon: 'השירות המשלים',
    focus: 'להתמקד בשירות שמשאיר הכי הרבה רווח',
    costs: ['עמלת סליקה', 'פרסום לעסקה אחת', 'קבלן משנה או עוזר', 'חומרים וציוד', 'נסיעות', 'תוכנות וכלים'],
  },
  digital: {
    label: 'מוצר דיגיטלי',
    hint: 'קורס, תוכנית מוקלטת, מנוי, קובץ להורדה',
    deal: 'מכירה',
    deals: 'מכירות',
    aDeal: 'מכירה אחת',
    item: 'המוצר הדיגיטלי',
    addon: 'מוצר משלים',
    theAddon: 'המוצר המשלים',
    focus: 'להתמקד במוצר שמשאיר הכי הרבה רווח',
    costs: ['עמלת סליקה', 'עמלת פלטפורמה', 'פרסום למכירה אחת', 'עמלת שותפים', 'תמיכה בלקוח'],
  },
  physical: {
    label: 'מוצר פיזי',
    hint: 'חנות, מותג, מוצר שנשלח או נמסר',
    deal: 'הזמנה',
    deals: 'הזמנות',
    aDeal: 'הזמנה אחת',
    item: 'המוצר הכי נמכר',
    addon: 'באנדל או מוצר משלים',
    theAddon: 'הבאנדל',
    focus: 'להתמקד במוצר שמשאיר הכי הרבה רווח',
    costs: ['עלות המוצר', 'אריזה', 'משלוח', 'עמלת סליקה', 'פרסום להזמנה אחת', 'החזרות (ממוצע להזמנה)'],
  },
}

/** An amount in ₪ for the screen: whole numbers without agorot, other amounts with two digits. */
export function ils(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005
  const body = Math.abs(n).toLocaleString('he-IL', whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${n < 0 ? '−' : ''}₪${body}`
}
