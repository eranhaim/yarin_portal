import { DIMENSION_LABEL, METRIC_INFO, PERF_METRICS, type PerfFinding, type PerfMetric, type PerfInsight, type PerfPost } from './performanceRules.ts'

// The two honest ends of the optional AI summary of "what works for me", with no database and no model (the test
// script checks them): the facts that the model gets, and the check of what it answered.

export type LearningSummary = { headline: string; working: string[]; next: { title: string; why: string }[]; watch: string }

const n = (value: number) => (Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100))
/** A group's number as the screens show it, so the summary and the screen say the same number. */
const shown = (metric: PerfMetric, value: number) =>
  metric === 'views' ? String(Math.round(value)) : metric === 'inquiries' || metric === 'deals' ? n(value) : String(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))

function findingLine(f: PerfFinding, i: number, tag: string): string {
  const info = METRIC_INFO[f.metric]
  const ratio = f.ratio === null ? 'the rest has none' : `${n(Math.round(f.ratio * 10) / 10)}x the rest`
  return `${tag}${i + 1} [${f.strength}] ${DIMENSION_LABEL[f.dimension]} "${f.title}": ${info.label} (${info.unit}) = ${shown(f.metric, f.value)} against ${shown(f.metric, f.rest)} for the rest (${ratio}); ${f.posts} posts against ${f.others}.${f.same.length ? ` The same posts are also: ${f.same.map((s) => `${DIMENSION_LABEL[s.dimension]} "${s.title}"`).join(', ')} (the numbers cannot tell which of these makes the difference).` : ''}`
}

/** The facts that the model gets, as text. Only counted numbers and the participant's own titles and hooks. */
export function factsText(insight: PerfInsight, posts: PerfPost[]): string {
  const lines: string[] = []
  lines.push(`Published posts: ${insight.published}. Posts with numbers: ${insight.measured}. Posts without numbers: ${insight.missing}.`)
  lines.push(`Totals of the posts with numbers: ${insight.totals.views} views, ${insight.totals.inquiries} inquiries, ${insight.totals.deals} closed deals linked in the CRM.`)
  lines.push(`Rules of the comparison: a group needs at least ${insight.rules.minGroup} posts with the number; "solid" needs ${insight.rules.solid} posts on each side, otherwise "early".`)
  lines.push('', 'What works better (counted):')
  lines.push(...(insight.findings.length ? insight.findings.map((f, i) => findingLine(f, i, 'F')) : ['(nothing clear yet)']))
  lines.push('', 'What works less (counted):')
  lines.push(...(insight.weaker.length ? insight.weaker.map((f, i) => findingLine(f, i, 'W')) : ['(nothing clear yet)']))
  lines.push('', 'The groups (only groups with posts that have numbers):')
  for (const d of insight.dimensions) {
    const groups = d.groups.filter((g) => g.measured > 0)
    if (!groups.length) continue
    lines.push(`${d.label}: chosen on ${d.tagged} of ${insight.measured} posts with numbers.`)
    for (const g of groups) {
      const values = PERF_METRICS.flatMap((m) => (g.values[m] ? [`${METRIC_INFO[m].label} ${shown(m, g.values[m]!.value)} (${g.values[m]!.n} posts)`] : []))
      lines.push(`- "${g.title}": ${g.measured} posts with numbers${g.enough ? '' : ' (too few to compare)'}; ${values.join('; ')}`)
    }
  }
  const top = [...posts].filter((p) => p.stats.views !== null).sort((a, b) => b.stats.views! - a.stats.views!).slice(0, 5)
  if (top.length) {
    lines.push('', 'The posts with the most views:')
    for (const p of top) {
      const extra = [p.stats.saves !== null && `${p.stats.saves} saves`, p.stats.shares !== null && `${p.stats.shares} shares`, p.stats.leads !== null && `${p.stats.leads} inquiries`].filter(Boolean).join(', ')
      lines.push(`- "${p.title.slice(0, 120)}"${p.hook ? ` | hook: "${p.hook.slice(0, 160)}"` : ''} | ${p.stats.views} views${extra ? `, ${extra}` : ''}`)
    }
  }
  if (insight.untagged > 0) lines.push('', `${insight.untagged} posts with numbers have no kind of video, template, hook family or visual concept chosen on their card, so they cannot be compared by these.`)
  return lines.join('\n')
}

const PROMISE = /מובטח|מבטיח|בוודאות|בטוח ש|ערובה|תכפיל|יכפיל|בלי ספק/
const BRACKETS = /\[[^\]\n]{0,120}\]|_{3,}/
const numbersIn = (text: string) => (text.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)))

/** The model's answer as it may reach the participant: no number that the facts do not have, no promise, no placeholder. */
export function shapeSummary(out: LearningSummary, facts: string): LearningSummary {
  const allowed = new Set(numbersIn(facts))
  // A small whole number can be a count of actions ("צלמו 2 סרטונים"), not data.
  const fine = (text: string) => Boolean(text) && !PROMISE.test(text) && !BRACKETS.test(text) && numbersIn(text).every((x) => allowed.has(x) || (Number.isInteger(Number(x)) && Number(x) <= 10))
  const trim = (text: string, max: number) => text.trim().replace(/\s+/g, ' ').slice(0, max)
  const headline = trim(out.headline, 300)
  return {
    headline: fine(headline) ? headline : '',
    working: out.working.map((w) => trim(w, 400)).filter(fine).slice(0, 3),
    next: out.next
      .map((s) => ({ title: trim(s.title, 160), why: trim(s.why, 400) }))
      .filter((s) => fine(s.title) && (!s.why || fine(s.why)))
      .slice(0, 3),
    watch: fine(trim(out.watch, 400)) ? trim(out.watch, 400) : '',
  }
}
