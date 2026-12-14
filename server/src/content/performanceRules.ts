// "What works for me": the comparison of a customer's own published posts, by the choices that the content card
// keeps (the kind of video, the hook family, the writing template, the visual concept, the strategic concept and the
// format). Pure rules, no database and no AI: the same posts always give the same answer, and a test script
// (server/scripts/performance-check.ts) checks them by hand-counted cases.
//
// Honesty rules (the reason this file exists):
// - Nothing is said before the customer has numbers for enough posts (PERF.minMeasured).
// - A group is compared only when it has enough posts with that number, and so does the rest (PERF.minGroup).
// - A small sample is an "early" direction and needs a bigger difference; a "solid" one needs more posts on each side.
// - Medians, not averages, for views and rates: one viral video does not decide for its whole group.
// - A number that was never written is unknown, not zero.

export const PERF = {
  /** Posts with views before anything is compared. */
  minMeasured: 6,
  /** Posts with the number in a group, and in the rest, before the group is compared. */
  minGroup: 3,
  /** Posts on each side for a "solid" finding. */
  solid: 5,
  /** How much better (or worse) a group must be: a solid sample, and an early one. */
  lift: { solid: 1.25, early: 1.5 },
  drop: { solid: 0.75, early: 0.6 },
  /** For numbers that are counted per post (inquiries, deals): the least total before a finding. */
  minCount: 3,
  findings: 6,
  weaker: 3,
} as const

export const PERF_STATS = ['views', 'likes', 'comments', 'saves', 'shares', 'follows', 'leads'] as const
export type PerfStat = (typeof PERF_STATS)[number]

export const PERF_METRICS = ['views', 'saves', 'shares', 'comments', 'likes', 'follows', 'inquiries', 'deals'] as const
export type PerfMetric = (typeof PERF_METRICS)[number]

export const PERF_DIMENSIONS = ['videoType', 'hookFamily', 'template', 'visual', 'concept', 'format'] as const
export type PerfDimension = (typeof PERF_DIMENSIONS)[number]

export type PerfOrigin = 'manual' | 'auto'

export type PerfPost = {
  id: string
  title: string
  hook: string
  publishOn: string
  link: string
  /** The group of the post in each dimension (absent = the customer did not choose one). */
  groups: Partial<Record<PerfDimension, { id: string; title: string }>>
  stats: Record<PerfStat, number | null>
  from: Record<PerfStat, PerfOrigin | null>
  /** From the CRM: the leads that the customer linked to this post, how many closed, and their value. */
  crm: { leads: number; won: number; value: number }
}

type MetricInfo = {
  label: string
  /** How the number of a group is read. */
  unit: string
  /** "מ..." form for "N% of the ... of the rest". */
  ofThe: string
  how: 'median' | 'mean'
  /** A rate per 1,000 views (true), or a number per post. */
  rate: boolean
  weight: number
}

export const METRIC_INFO: Record<PerfMetric, MetricInfo> = {
  views: { label: 'צפיות', unit: 'צפיות לסרטון (חציון)', ofThe: 'הצפיות', how: 'median', rate: false, weight: 1 },
  saves: { label: 'שמירות', unit: 'שמירות לכל 1,000 צפיות', ofThe: 'השמירות', how: 'median', rate: true, weight: 1.15 },
  shares: { label: 'שיתופים', unit: 'שיתופים לכל 1,000 צפיות', ofThe: 'השיתופים', how: 'median', rate: true, weight: 1.15 },
  comments: { label: 'תגובות', unit: 'תגובות לכל 1,000 צפיות', ofThe: 'התגובות', how: 'median', rate: true, weight: 0.95 },
  likes: { label: 'לייקים', unit: 'לייקים לכל 1,000 צפיות', ofThe: 'הלייקים', how: 'median', rate: true, weight: 0.8 },
  follows: { label: 'עוקבים חדשים', unit: 'עוקבים חדשים לכל 1,000 צפיות', ofThe: 'העוקבים החדשים', how: 'median', rate: true, weight: 1.1 },
  inquiries: { label: 'פניות', unit: 'פניות לסרטון (ממוצע)', ofThe: 'הפניות', how: 'mean', rate: false, weight: 1.3 },
  deals: { label: 'עסקאות', unit: 'עסקאות לסרטון (ממוצע)', ofThe: 'העסקאות', how: 'mean', rate: false, weight: 1.35 },
}

export const DIMENSION_LABEL: Record<PerfDimension, string> = {
  videoType: 'סוג סרטון',
  hookFamily: 'משפחת הוק',
  template: 'תבנית כתיבה',
  visual: 'קונספט ויזואלי',
  concept: 'קונספט אסטרטגי',
  format: 'פורמט',
}

const q = (title: string) => `״${title}״`

const SUBJECT: Record<PerfDimension, (title: string) => string> = {
  videoType: (t) => `סרטונים מסוג ${q(t)}`,
  hookFamily: (t) => `סרטונים עם הוק ממשפחת ${q(t)}`,
  template: (t) => `סרטונים בתבנית ${q(t)}`,
  visual: (t) => `סרטונים בקונספט הוויזואלי ${q(t)}`,
  concept: (t) => `סרטונים ב${q(t)}`,
  format: (t) => `תכנים בפורמט ${q(t)}`,
}

/** The number of one post for a metric; null = unknown (never zero by default). */
export function metricOf(post: PerfPost, metric: PerfMetric): number | null {
  const s = post.stats
  if (metric === 'views') return s.views
  if (metric === 'inquiries') return s.leads !== null || post.crm.leads > 0 ? Math.max(s.leads ?? 0, post.crm.leads) : null
  // A deal is known only through the CRM: a post with linked leads and none closed has zero deals.
  if (metric === 'deals') return post.crm.leads > 0 ? post.crm.won : null
  const value = s[metric]
  return value !== null && s.views !== null && s.views > 0 ? (value / s.views) * 1000 : null
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
const middle = (metric: PerfMetric, values: number[]) => (METRIC_INFO[metric].how === 'median' ? median(values) : mean(values))
const round = (value: number, metric: PerfMetric) => (metric === 'views' ? Math.round(value) : Math.round(value * 100) / 100)

/** "פי 1.8", "פי 12". */
export function times(ratio: number): string {
  const shown = ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10
  return `פי ${shown.toLocaleString('he-IL', { maximumFractionDigits: 1 })}`
}

export type GroupValue = { value: number; n: number }
export type PerfGroup = {
  id: string
  title: string
  /** Published posts in the group, and how many of them have views. */
  posts: number
  measured: number
  /** Enough posts with views to be compared. */
  enough: boolean
  values: Partial<Record<PerfMetric, GroupValue>>
}

export type PerfFinding = {
  id: string
  dimension: PerfDimension
  groupId: string
  title: string
  metric: PerfMetric
  kind: 'better' | 'weaker'
  /** The group's number, the number of the rest, and how many times more (null = the rest is zero). */
  value: number
  rest: number
  ratio: number | null
  posts: number
  others: number
  strength: 'early' | 'solid'
  text: string
  /** Other choices that hold exactly the same posts as this group: the numbers cannot tell which of them makes the difference. */
  same: { dimension: PerfDimension; groupId: string; title: string }[]
}

export type PerfDimensionView = {
  key: PerfDimension
  label: string
  /** Posts with views that have a choice in this dimension, out of all the posts with views. */
  tagged: number
  groups: PerfGroup[]
}

export type PerfInsight = {
  published: number
  measured: number
  missing: number
  /** Enough posts with numbers to compare; `need` = how many more are missing. */
  enough: boolean
  need: number
  totals: { views: number; inquiries: number; deals: number; dealValue: number; manual: number; auto: number }
  dimensions: PerfDimensionView[]
  findings: PerfFinding[]
  weaker: PerfFinding[]
  /** Posts with numbers where the customer chose nothing to compare by (no kind of video, template, hook family or visual concept). */
  untagged: number
  rules: { minMeasured: number; minGroup: number; solid: number }
}

function findingText(dimension: PerfDimension, title: string, metric: PerfMetric, kind: 'better' | 'weaker', ratio: number | null): string {
  const subject = SUBJECT[dimension](title)
  const info = METRIC_INFO[metric]
  const basis = info.rate ? ' ביחס לצפיות' : metric === 'views' ? '' : ' לסרטון'
  if (kind === 'weaker') return `${subject} מקבלים בערך ${Math.round((ratio ?? 0) * 100)}% מ${info.ofThe} של שאר הסרטונים${info.rate ? ' (ביחס לצפיות)' : ''}`
  if (ratio === null) return `${subject} מביאים ${info.label}${basis}, ושאר הסרטונים כמעט לא`
  const verb = metric === 'inquiries' || metric === 'deals' || metric === 'follows' ? 'מביאים' : 'מקבלים'
  return `${subject} ${verb} ${times(ratio)} ${info.label}${basis} מהשאר`
}

/** The comparison of one customer's posts. `posts` are that customer's published posts only. */
export function buildInsight(posts: PerfPost[]): PerfInsight {
  const measuredPosts = posts.filter((p) => p.stats.views !== null)
  const measured = measuredPosts.length
  const enough = measured >= PERF.minMeasured
  const known = (metric: PerfMetric) => posts.flatMap((p) => { const v = metricOf(p, metric); return v === null ? [] : [{ post: p, v }] })
  const byMetric = Object.fromEntries(PERF_METRICS.map((m) => [m, known(m)])) as Record<PerfMetric, { post: PerfPost; v: number }[]>

  const dimensions: PerfDimensionView[] = []
  const all: (PerfFinding & { score: number; sig: string })[] = []
  /** The groups by the exact set of their posts: two choices that always came together are one fact, not two. */
  const sets = new Map<string, { dimension: PerfDimension; groupId: string; title: string }[]>()
  for (const key of PERF_DIMENSIONS) {
    const ids = new Map<string, string>()
    for (const p of posts) if (p.groups[key]) ids.set(p.groups[key]!.id, p.groups[key]!.title)
    const groups: PerfGroup[] = []
    for (const [id, title] of ids) {
      const inGroup = (p: PerfPost) => p.groups[key]?.id === id
      const members = posts.filter(inGroup)
      const group: PerfGroup = { id, title, posts: members.length, measured: members.filter((p) => p.stats.views !== null).length, enough: false, values: {} }
      group.enough = group.measured >= PERF.minGroup
      const sig = members.map((p) => p.id).sort().join(',')
      sets.set(sig, [...(sets.get(sig) ?? []), { dimension: key, groupId: id, title }])
      for (const metric of PERF_METRICS) {
        const mine = byMetric[metric].filter((x) => inGroup(x.post)).map((x) => x.v)
        if (!mine.length) continue
        group.values[metric] = { value: round(middle(metric, mine), metric), n: mine.length }
        const rest = byMetric[metric].filter((x) => !inGroup(x.post)).map((x) => x.v)
        if (!enough || mine.length < PERF.minGroup || rest.length < PERF.minGroup) continue
        const value = middle(metric, mine)
        const other = middle(metric, rest)
        const strength = mine.length >= PERF.solid && rest.length >= PERF.solid ? 'solid' : 'early'
        const counted = METRIC_INFO[metric].how === 'mean'
        const sum = (list: number[]) => list.reduce((s, v) => s + v, 0)
        let kind: 'better' | 'weaker' | null = null
        let ratio: number | null = null
        if (other === 0) {
          // The rest has nothing: a finding only when the group clearly has something.
          if (value > 0 && (!counted || sum(mine) >= PERF.minCount)) kind = 'better'
        } else {
          ratio = value / other
          if (ratio >= PERF.lift[strength] && (!counted || sum(mine) >= PERF.minCount)) kind = 'better'
          else if (ratio <= PERF.drop[strength] && (!counted || sum(rest) >= PERF.minCount)) kind = 'weaker'
        }
        if (!kind) continue
        const weight = METRIC_INFO[metric].weight * (strength === 'solid' ? 1.2 : 1)
        const size = kind === 'better' ? Math.min(ratio ?? 4, 4) : Math.min(1 / Math.max(ratio ?? 1, 0.05), 4)
        all.push({
          id: `${key}:${id}:${metric}`,
          dimension: key,
          groupId: id,
          title,
          metric,
          kind,
          value: round(value, metric),
          rest: round(other, metric),
          ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
          posts: mine.length,
          others: rest.length,
          strength,
          text: findingText(key, title, metric, kind, ratio),
          same: [],
          score: weight * size,
          sig,
        })
      }
      groups.push(group)
    }
    groups.sort((a, b) => b.measured - a.measured || b.posts - a.posts || a.title.localeCompare(b.title, 'he'))
    dimensions.push({ key, label: DIMENSION_LABEL[key], tagged: measuredPosts.filter((p) => p.groups[key]).length, groups })
  }

  /**
   * The strongest first. The same set of posts shows at most `perSet` times, and once per number: when a kind of video
   * always came with one template, that is one finding (under the first of them), which names the other.
   */
  const order = (f: PerfFinding) => PERF_DIMENSIONS.indexOf(f.dimension)
  const pick = (kind: 'better' | 'weaker', max: number, perSet: number) => {
    const seen = new Map<string, number>()
    const said = new Set<string>()
    return all
      .filter((f) => f.kind === kind)
      .sort((a, b) => b.score - a.score || order(a) - order(b) || a.id.localeCompare(b.id))
      .filter((f) => {
        const n = seen.get(f.sig) ?? 0
        if (n >= perSet || said.has(`${f.sig}:${f.metric}`)) return false
        seen.set(f.sig, n + 1)
        said.add(`${f.sig}:${f.metric}`)
        return true
      })
      .slice(0, max)
      .map(({ score: _score, sig, ...f }) => ({ ...f, same: (sets.get(sig) ?? []).filter((g) => !(g.dimension === f.dimension && g.groupId === f.groupId)) }))
  }

  const numbers = posts.flatMap((p) => PERF_STATS.map((k) => p.from[k]))
  const compared: PerfDimension[] = ['videoType', 'hookFamily', 'template', 'visual']
  return {
    published: posts.length,
    measured,
    missing: posts.length - measured,
    enough,
    need: Math.max(0, PERF.minMeasured - measured),
    totals: {
      views: measuredPosts.reduce((sum, p) => sum + (p.stats.views ?? 0), 0),
      inquiries: byMetric.inquiries.reduce((sum, x) => sum + x.v, 0),
      deals: posts.reduce((sum, p) => sum + p.crm.won, 0),
      dealValue: posts.reduce((sum, p) => sum + p.crm.value, 0),
      manual: numbers.filter((o) => o === 'manual').length,
      auto: numbers.filter((o) => o === 'auto').length,
    },
    dimensions,
    findings: pick('better', PERF.findings, 2),
    weaker: pick('weaker', PERF.weaker, 1),
    untagged: measuredPosts.filter((p) => !compared.some((d) => p.groups[d])).length,
    rules: { minMeasured: PERF.minMeasured, minGroup: PERF.minGroup, solid: PERF.solid },
  }
}
