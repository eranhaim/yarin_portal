// Checks the rules of "what works for me" (learning from content performance) on cases that were counted by hand:
// the minimum samples, medians against one viral video, unknown numbers, the early and solid thresholds, the origin
// of a number (typed or automatic), and the truth check of the AI summary. No database and no request to a model.
// Run: node server/scripts/performance-check.ts
import assert from 'node:assert/strict'
import { Types } from 'mongoose'
import { buildInsight, median, metricOf, PERF, times, type PerfPost } from '../src/content/performanceRules.ts'
import { factsText, shapeSummary } from '../src/content/performanceFacts.ts'
import { applyAutoStats, ContentItem, setStat, statOrigin, toContentItemView } from '../src/models/Content.ts'

let seq = 0
type Numbers = Partial<PerfPost['stats']>
function post(type: string | null, stats: Numbers, extra: Partial<PerfPost> = {}): PerfPost {
  seq += 1
  const full = { views: null, likes: null, comments: null, saves: null, shares: null, follows: null, leads: null, ...stats }
  return {
    id: `p${seq}`,
    title: `סרטון ${seq}`,
    hook: '',
    publishOn: '2026-12-01',
    link: '',
    groups: { format: { id: 'reel', title: 'רילס' }, ...(type ? { videoType: { id: type, title: type } } : {}) },
    stats: full,
    from: Object.fromEntries(Object.entries(full).map(([k, v]) => [k, v === null ? null : 'manual'])) as PerfPost['from'],
    crm: { leads: 0, won: 0, value: 0 },
    ...extra,
  }
}
const many = (n: number, type: string | null, stats: Numbers) => Array.from({ length: n }, () => post(type, stats))
const finding = (insight: ReturnType<typeof buildInsight>, id: string) => [...insight.findings, ...insight.weaker].find((f) => f.id === id)

// ---- small helpers ----
assert.equal(median([3, 1, 2]), 2)
assert.equal(median([4, 1, 2, 3]), 2.5)
assert.equal(times(1.84), 'פי 1.8')
assert.equal(times(12.4), 'פי 12')
assert.deepEqual(PERF.lift, { solid: 1.25, early: 1.5 })

// ---- 1. Too few posts with numbers: nothing is concluded, and the screen knows how many are missing ----
{
  // 5 posts with views (2 of kind A with 10 times the views) and 2 without any number.
  const insight = buildInsight([...many(2, 'A', { views: 10_000 }), ...many(3, 'B', { views: 1000 }), ...many(2, 'A', {})])
  assert.equal(insight.published, 7)
  assert.equal(insight.measured, 5)
  assert.equal(insight.missing, 2)
  assert.equal(insight.enough, false)
  assert.equal(insight.need, 1)
  assert.equal(insight.findings.length + insight.weaker.length, 0)
  // The groups are still counted (the screen shows them without a conclusion).
  const a = insight.dimensions.find((d) => d.key === 'videoType')!.groups.find((g) => g.id === 'A')!
  assert.deepEqual([a.posts, a.measured, a.enough], [4, 2, false])
}

// ---- 2. Medians: one viral video does not decide for its group ----
{
  // A: 3 posts, 1,000 views and 50 saves each: 50 saves per 1,000 views.
  // B: 2 posts with 1,000 views and 20 saves (20 per 1,000), and one viral post with 100,000 views and 20 saves (0.2 per 1,000).
  //    The median views of B is 1,000 (the mean would be 34,000). The median saves rate of B is 20.
  const insight = buildInsight([...many(3, 'A', { views: 1000, saves: 50 }), ...many(2, 'B', { views: 1000, saves: 20 }), post('B', { views: 100_000, saves: 20 })])
  assert.equal(insight.enough, true)
  assert.equal(finding(insight, 'videoType:A:views'), undefined)
  assert.equal(finding(insight, 'videoType:B:views'), undefined)
  const saves = finding(insight, 'videoType:A:saves')!
  // 50 / 20 = 2.5, on 3 posts against 3: an early direction.
  assert.deepEqual([saves.kind, saves.value, saves.rest, saves.ratio, saves.posts, saves.others, saves.strength], ['better', 50, 20, 2.5, 3, 3, 'early'])
  assert.equal(saves.text, 'סרטונים מסוג ״A״ מקבלים פי 2.5 שמירות ביחס לצפיות מהשאר')
  const weak = finding(insight, 'videoType:B:saves')!
  // 20 / 50 = 0.4, under the early drop of 0.6.
  assert.deepEqual([weak.kind, weak.ratio, weak.strength], ['weaker', 0.4, 'early'])
  assert.equal(weak.text, 'סרטונים מסוג ״B״ מקבלים בערך 40% מהשמירות של שאר הסרטונים (ביחס לצפיות)')
  // Every post is a reel: there is no "rest" to compare the format with.
  assert.equal([...insight.findings, ...insight.weaker].some((f) => f.dimension === 'format'), false)
  assert.equal(insight.totals.views, 105_000)
  assert.equal(insight.untagged, 0)
}

// ---- 3. A number that was not written is unknown, not zero ----
{
  // A has 3 posts with views, but only 2 with saves: no saves finding for A, and B is not compared with A's saves.
  const insight = buildInsight([...many(2, 'A', { views: 1000, saves: 90 }), post('A', { views: 1000 }), ...many(3, 'B', { views: 1000, saves: 10 })])
  assert.equal(finding(insight, 'videoType:A:saves'), undefined)
  assert.equal(finding(insight, 'videoType:B:saves'), undefined)
  const a = insight.dimensions.find((d) => d.key === 'videoType')!.groups.find((g) => g.id === 'A')!
  assert.deepEqual(a.values.saves, { value: 90, n: 2 })
  // Saves without views give no rate.
  assert.equal(metricOf(post('A', { saves: 5 }), 'saves'), null)
  assert.equal(metricOf(post('A', { views: 0, saves: 5 }), 'saves'), null)
  // Inquiries: unknown without a number and without a linked lead; the CRM count when it is higher.
  assert.equal(metricOf(post('A', { views: 100 }), 'inquiries'), null)
  assert.equal(metricOf(post('A', { views: 100, leads: 1 }, { crm: { leads: 3, won: 1, value: 900 } }), 'inquiries'), 3)
  assert.equal(metricOf(post('A', { views: 100, leads: 4 }, { crm: { leads: 3, won: 1, value: 900 } }), 'inquiries'), 4)
  // Deals are known only through linked leads.
  assert.equal(metricOf(post('A', { views: 100, leads: 4 }), 'deals'), null)
  assert.equal(metricOf(post('A', { views: 100 }, { crm: { leads: 2, won: 0, value: 0 } }), 'deals'), 0)
}

// ---- 4. Solid and early thresholds ----
{
  // 5 against 5, 1,300 views against 1,000: 1.3 times, a solid sample needs 1.25.
  let insight = buildInsight([...many(5, 'A', { views: 1300 }), ...many(5, 'B', { views: 1000 })])
  const solid = finding(insight, 'videoType:A:views')!
  assert.deepEqual([solid.kind, solid.ratio, solid.strength, solid.posts, solid.others], ['better', 1.3, 'solid', 5, 5])
  assert.equal(solid.text, 'סרטונים מסוג ״A״ מקבלים פי 1.3 צפיות מהשאר')
  // B gets 1000 / 1300 = 0.77 of the rest: above the solid drop of 0.75, so nothing is said about B.
  assert.equal(finding(insight, 'videoType:B:views'), undefined)

  // 3 against 5 with the same 1.3: an early sample needs 1.5, so nothing.
  insight = buildInsight([...many(3, 'A', { views: 1300 }), ...many(5, 'B', { views: 1000 })])
  assert.equal(finding(insight, 'videoType:A:views'), undefined)

  // 3 against 5 with 1.5: an early direction.
  insight = buildInsight([...many(3, 'A', { views: 1500 }), ...many(5, 'B', { views: 1000 })])
  assert.deepEqual([finding(insight, 'videoType:A:views')!.strength, finding(insight, 'videoType:A:views')!.ratio], ['early', 1.5])

  // 2 posts in the group: never compared, also with 10 times the views.
  insight = buildInsight([...many(2, 'A', { views: 10_000 }), ...many(6, 'B', { views: 1000 })])
  assert.equal(insight.findings.length + insight.weaker.length, 0)

  // Posts without a kind count as "the rest" but are reported as untagged.
  insight = buildInsight([...many(3, 'A', { views: 3000 }), ...many(3, null, { views: 1000 })])
  assert.equal(finding(insight, 'videoType:A:views')!.ratio, 3)
  assert.equal(insight.untagged, 3)
}

// ---- 5. Inquiries and deals: counted per post, with a minimum total ----
{
  // A: inquiries 1, 0, 0 (total 1, under the minimum of 3). B: 0, 0, 0. One inquiry is not a finding.
  let insight = buildInsight([post('A', { views: 1000, leads: 1 }), ...many(2, 'A', { views: 1000, leads: 0 }), ...many(3, 'B', { views: 1000, leads: 0 })])
  assert.equal(finding(insight, 'videoType:A:inquiries'), undefined)

  // A: 2, 1, 0 (total 3). B: 0, 0, 0: a finding without a ratio (the rest has none).
  insight = buildInsight([post('A', { views: 1000, leads: 2 }), post('A', { views: 1000, leads: 1 }), post('A', { views: 1000, leads: 0 }), ...many(3, 'B', { views: 1000, leads: 0 })])
  const f = finding(insight, 'videoType:A:inquiries')!
  assert.deepEqual([f.kind, f.value, f.rest, f.ratio], ['better', 1, 0, null])
  assert.equal(f.text, 'סרטונים מסוג ״A״ מביאים פניות לסרטון, ושאר הסרטונים כמעט לא')
  assert.equal(insight.totals.inquiries, 3)

  // Deals from the CRM: A has 3 posts with linked leads and 2, 1, 1 deals (mean 1.33); B has 3 posts with linked leads
  // and 1, 0, 0 deals (mean 0.33): 4 times.
  const crm = (won: number) => ({ crm: { leads: 3, won, value: won * 1000 } })
  insight = buildInsight([
    post('A', { views: 1000 }, crm(2)), post('A', { views: 1000 }, crm(1)), post('A', { views: 1000 }, crm(1)),
    post('B', { views: 1000 }, crm(1)), post('B', { views: 1000 }, crm(0)), post('B', { views: 1000 }, crm(0)),
  ])
  const deals = finding(insight, 'videoType:A:deals')!
  assert.deepEqual([deals.value, deals.rest, deals.ratio], [1.33, 0.33, 4])
  assert.deepEqual([insight.totals.deals, insight.totals.dealValue], [5, 5000])
}

// ---- 6. The same posts in another order give the same answer ----
{
  const posts = [...many(4, 'A', { views: 2000, saves: 80, shares: 10 }), ...many(4, 'B', { views: 1000, saves: 10, shares: 1 }), ...many(3, 'C', { views: 500, saves: 2 })]
  const one = buildInsight(posts)
  const two = buildInsight([...posts].reverse())
  assert.deepEqual(one.findings, two.findings)
  assert.deepEqual(one.weaker, two.weaker)
  // A group shows at most twice in the list.
  for (const id of ['A', 'B', 'C']) assert.ok(one.findings.filter((x) => x.groupId === id).length <= 2)
}

// ---- 7. The origin of a number: typed by the customer, or read by a connection ----
{
  const item = new ContentItem({ customerId: new Types.ObjectId(), title: 'בדיקה', stage: 'published', publishOn: '2026-12-01' })
  assert.equal(statOrigin(item, 'views'), null)
  assert.equal(setStat(item, 'views', 100, 'manual'), true)
  assert.equal(setStat(item, 'views', 100, 'manual'), false)
  assert.equal(statOrigin(item, 'views'), 'manual')

  // The connection brings views, likes and inquiries: the typed views stay, likes come in as automatic.
  let changed = applyAutoStats(item, { views: 500, likes: 30.4, saves: null, comments: -4 }, { provider: 'instagram', mediaId: 'm1' })
  assert.deepEqual(changed, ['likes'])
  assert.deepEqual([item.stats?.views, statOrigin(item, 'views'), item.stats?.likes, statOrigin(item, 'likes')], [100, 'manual', 30, 'auto'])
  assert.equal(statOrigin(item, 'saves'), null)
  assert.equal(statOrigin(item, 'comments'), null)
  let view = toContentItemView(item)
  assert.equal(view.statsFrom.likes, 'auto')
  assert.equal(view.statsAuto.provider, 'instagram')

  // Only when the customer agreed to replace the typed numbers.
  changed = applyAutoStats(item, { views: 500 }, { provider: 'instagram', replaceManual: true })
  assert.deepEqual(changed, ['views'])
  assert.deepEqual([item.stats?.views, statOrigin(item, 'views')], [500, 'auto'])

  // The customer corrects an automatic number: it is theirs again. Clearing a number clears its origin.
  setStat(item, 'likes', 31, 'manual')
  assert.equal(statOrigin(item, 'likes'), 'manual')
  setStat(item, 'likes', null, 'manual')
  assert.equal(statOrigin(item, 'likes'), null)
  view = toContentItemView(item)
  assert.equal(view.stats.likes, null)
  assert.equal(view.statsFrom.likes, null)

  // A number from before origins were kept reads as typed.
  const old = new ContentItem({ customerId: new Types.ObjectId(), title: 'ישן', stage: 'published', stats: { views: 70 } })
  assert.equal(statOrigin(old, 'views'), 'manual')
}

// ---- 8. The AI summary: a line with a number that the facts do not have, or with a promise, never reaches the customer ----
{
  const posts = [...many(3, 'A', { views: 1000, saves: 50 }), ...many(2, 'B', { views: 1000, saves: 20 }), post('B', { views: 100_000, saves: 20 })]
  const insight = buildInsight(posts)
  const facts = factsText(insight, posts)
  assert.match(facts, /Posts with numbers: 6\./)
  assert.match(facts, /F1 \[early\] סוג סרטון "A": שמירות .* = 50 against 20 for the rest \(2\.5x the rest\); 3 posts against 3\./)
  // No customer id, phone or address in the facts: only counts and the customer's own titles.
  assert.doesNotMatch(facts, /[0-9a-f]{24}|@/)

  const shaped = shapeSummary(
    {
      headline: 'סרטונים מסוג A מקבלים פי 2.5 שמירות מהשאר, על בסיס 3 סרטונים',
      working: ['סוג A מביא 50 שמירות לכל 1,000 צפיות', 'הסרטונים שלך מגיעים ל-87% מהקהל', 'זה מובטח שיעבוד גם בהמשך'],
      next: [
        { title: 'לצלם עוד 2 סרטונים מסוג A', why: 'זה כיוון ראשוני על בסיס 3 סרטונים' },
        { title: 'לפרסם ב-[שעה]', why: '' },
        { title: 'לפרסם 4 פעמים בשבוע', why: 'ככה תגיעו ל-25000 צפיות' },
      ],
      watch: 'יש רק 6 סרטונים עם מספרים',
    },
    facts,
  )
  assert.equal(shaped.headline, 'סרטונים מסוג A מקבלים פי 2.5 שמירות מהשאר, על בסיס 3 סרטונים')
  // 87% is not in the facts; "מובטח" is a promise.
  assert.deepEqual(shaped.working, ['סוג A מביא 50 שמירות לכל 1,000 צפיות'])
  // A placeholder in brackets, and 25,000 views that nobody counted.
  assert.deepEqual(shaped.next, [{ title: 'לצלם עוד 2 סרטונים מסוג A', why: 'זה כיוון ראשוני על בסיס 3 סרטונים' }])
  assert.equal(shaped.watch, 'יש רק 6 סרטונים עם מספרים')
}

// ---- 9. Two choices that always came together are one finding, which names the other ----
{
  // Every post of kind A is also in template TA (the same 3 posts); kind B has no template.
  const withTemplate = (p: PerfPost): PerfPost => ({ ...p, groups: { ...p.groups, template: { id: 'TA', title: 'TA' } } })
  const insight = buildInsight([...many(3, 'A', { views: 3000 }).map(withTemplate), ...many(3, 'B', { views: 1000 })])
  const views = insight.findings.filter((f) => f.metric === 'views')
  assert.equal(views.length, 1)
  assert.equal(views[0]!.id, 'videoType:A:views')
  assert.deepEqual(views[0]!.same, [{ dimension: 'template', groupId: 'TA', title: 'TA' }])
  // B is alone in its set: nothing to name.
  assert.deepEqual(insight.weaker.map((f) => [f.id, f.same.length]), [['videoType:B:views', 0]])
}

console.log('performance rules: all cases pass')
