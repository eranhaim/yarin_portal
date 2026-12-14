// Checks the rules of the profit calculator on cases that were computed by hand, on the server file and on the page's
// file, and that the shared part of the two files is the same text.
// Run: node server/scripts/profit-check.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as server from '../src/game/profit.ts'
import * as client from '../../client/src/lib/profit.ts'

const shared = (path: string) => {
  const text = readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  return text.slice(text.indexOf('// ---- shared rules: start ----'), text.indexOf('// ---- shared rules: end ----')).trim()
}
assert.equal(shared('../src/game/profit.ts'), shared('../../client/src/lib/profit.ts'), 'the shared rules differ between the server and the page')

const base: server.ProfitInput = {
  kind: 'service',
  vat: 'licensed',
  name: 'ליווי',
  price: null,
  priceWithVat: true,
  costs: [],
  hours: null,
  monthIncome: null,
  monthDeals: null,
  fixedMonthly: null,
  addon: { on: false, name: '', price: null, cost: null, costWithVat: true, take: 30 },
}

for (const [name, lib] of [['server', server], ['client', client]] as const) {
  const { profitOf, costNet, priceNet, pricePaid, firstAmount } = lib

  // 1. A licensed dealer, a price of 1,170 with VAT (18%).
  //    Revenue: 1170 / 1.18 = 991.5254. VAT out: 178.4746.
  //    Costs: 100 without VAT = 100; 59 with VAT = 50; 2.5% of the 1,170 paid = 29.25. Total 179.25.
  //    Profit: 991.5254 - 179.25 = 812.2754. Margin: 812.2754 / 991.5254 = 81.92%.
  //    10 hours of work: 81.23 an hour. Fixed expenses 5,000: ceil(5000 / 812.2754) = 7 deals.
  //    Price +10%: revenue 1090.678, the fee grows to 32.175: 1090.678 - 182.175 = 908.503.
  let r = profitOf({
    ...base,
    price: 1170,
    costs: [
      { name: 'חומרים', amount: 100, unit: 'ils', withVat: false },
      { name: 'תוכנה', amount: 59, unit: 'ils', withVat: true },
      { name: 'סליקה', amount: 2.5, unit: 'percent', withVat: false },
    ],
    hours: 10,
    fixedMonthly: 5000,
  })
  assert.equal(r.paid, 1170, name)
  assert.equal(r.revenue, 991.53, name)
  assert.equal(r.vatOut, 178.47, name)
  assert.deepEqual(r.costs.map((c) => c.net), [100, 50, 29.25], name)
  assert.equal(r.costTotal, 179.25, name)
  assert.equal(r.profit, 812.28, name)
  assert.equal(r.margin, 81.9, name)
  assert.equal(r.perHour, 81.23, name)
  assert.equal(r.breakEven, 7, name)
  assert.equal(r.profitPlus10, 908.5, name)
  assert.equal(r.biggest?.name, 'חומרים', name)

  // 2. The same price written without VAT: the customer pays 1,170 * 1.18 = 1,380.60, the revenue is 1,170.
  r = profitOf({ ...base, price: 1170, priceWithVat: false })
  assert.equal(r.paid, 1380.6, name)
  assert.equal(r.revenue, 1170, name)
  assert.equal(r.vatOut, 210.6, name)
  assert.equal(r.margin, 100, name)

  // 3. An exempt dealer, a price of 500: no VAT goes out. An expense of 100 as paid stays 100; an expense written
  //    as 50 before VAT costs 59 (the VAT is not given back). Profit 500 - 159 = 341, margin 68.2%.
  r = profitOf({
    ...base,
    vat: 'exempt',
    price: 500,
    costs: [
      { name: 'א', amount: 100, unit: 'ils', withVat: true },
      { name: 'ב', amount: 50, unit: 'ils', withVat: false },
    ],
  })
  assert.equal(r.paid, 500, name)
  assert.equal(r.revenue, 500, name)
  assert.equal(r.vatOut, 0, name)
  assert.equal(r.costTotal, 159, name)
  assert.equal(r.profit, 341, name)
  assert.equal(r.margin, 68.2, name)

  // 4. The average deal: 42,000 in 300 orders = 140 (118.64 without VAT).
  //    A complementary product of 59 with VAT (50 without), a cost of 20 without VAT, 30% of the buyers add it.
  //    New average: 140 + 0.3 * 59 = 157.70 (118.644 + 0.3 * 50 = 133.64 without VAT). Lift: 17.7 / 140 = 12.6%.
  //    Added profit: 0.3 * (50 - 20) = 9 an order, 2,700 a month.
  r = profitOf({
    ...base,
    kind: 'physical',
    price: 140,
    monthIncome: 42000,
    monthDeals: 300,
    addon: { on: true, name: 'באנדל', price: 59, cost: 20, costWithVat: false, take: 30 },
  })
  assert.equal(r.avgDeal, 140, name)
  assert.equal(r.avgDealNet, 118.64, name)
  assert.equal(r.addon?.revenue, 50, name)
  assert.equal(r.addon?.cost, 20, name)
  assert.equal(r.addon?.profit, 30, name)
  assert.equal(r.addon?.newAvg, 157.7, name)
  assert.equal(r.addon?.newAvgNet, 133.64, name)
  assert.equal(r.addon?.lift, 12.6, name)
  assert.equal(r.addon?.addedPerDeal, 9, name)
  assert.equal(r.addon?.addedPerMonth, 2700, name)

  // 5. An exempt coach: 12 sessions for 3,600, a helper costs 400, 14 hours of work.
  //    Profit 3,200 (88.9%), 228.57 an hour. Without an average deal the addon grows the price of one deal:
  //    an addon of 600 (cost 0), half of the clients take it: 3,600 + 300 = 3,900, +300 of profit a deal.
  r = profitOf({
    ...base,
    vat: 'exempt',
    price: 3600,
    costs: [{ name: 'עוזר', amount: 400, unit: 'ils', withVat: true }],
    hours: 14,
    addon: { on: true, name: 'מפגש המשך', price: 600, cost: null, costWithVat: true, take: 50 },
  })
  assert.equal(r.profit, 3200, name)
  assert.equal(r.margin, 88.9, name)
  assert.equal(r.perHour, 228.57, name)
  assert.equal(r.avgDeal, null, name)
  assert.equal(r.addon?.newAvg, 3900, name)
  assert.equal(r.addon?.addedPerDeal, 300, name)
  assert.equal(r.addon?.addedPerMonth, null, name)
  assert.equal(r.breakEven, null, name)

  // 6. A deal that loses money, and an empty calculator.
  r = profitOf({ ...base, vat: 'exempt', price: 100, costs: [{ name: 'א', amount: 130, unit: 'ils', withVat: true }], fixedMonthly: 1000 })
  assert.equal(r.profit, -30, name)
  assert.equal(r.margin, -30, name)
  assert.equal(r.breakEven, null, name)
  r = profitOf(base)
  assert.equal(r.profit, 0, name)
  assert.equal(r.margin, null, name)
  assert.equal(r.perHour, null, name)
  assert.equal(r.addon, null, name)

  // The VAT helpers.
  assert.equal(Math.round(costNet(118, true, 'licensed') * 100) / 100, 100, name)
  assert.equal(costNet(100, false, 'licensed'), 100, name)
  assert.equal(costNet(118, true, 'exempt'), 118, name)
  assert.equal(Math.round(costNet(100, false, 'exempt') * 100) / 100, 118, name)
  assert.equal(Math.round(priceNet(118, true, 'licensed') * 100) / 100, 100, name)
  assert.equal(priceNet(118, true, 'exempt'), 118, name)
  assert.equal(Math.round(pricePaid(100, false, 'licensed') * 100) / 100, 118, name)

  // The first amount of money in a text.
  assert.equal(firstAmount('קורס 12 שבועות ב-1,170 ש״ח'), 1170, name)
  assert.equal(firstAmount('חולצה, 140 ₪ כולל מע"מ'), 140, name)
  assert.equal(firstAmount('₪2,500 לחודש'), 2500, name)
  assert.equal(firstAmount('3 מפגשים ב-450'), 450, name)
  assert.equal(firstAmount('הנחה של 20% ואז 300'), 300, name)
  assert.equal(firstAmount('ליווי אישי'), null, name)
}

console.log('profit rules: all cases pass on the server file and on the page file')
