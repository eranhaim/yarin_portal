import { GOAL_LABEL } from '../../../../lib/studio'
import type { ContentConcept, ContentGoal, ContentHook, HookStyle, MethodItem, SourcePick } from '../../../../lib/types'

// The data of the hook warehouse ("מחסן ההוקים", Yarin's item 4): every hook the customer can start from, with its
// style, and a local ranking for "recommended for this video". No AI here: the signals are the video type, the writing
// template, the goal and the words of the idea and of the picked sources.

export type WarehouseTab = 'recommended' | 'all' | 'saved' | 'own'

/** One hook in the warehouse: a library template, a saved hook, or a hook that the customer wrote on a card. */
export type WarehouseHook = {
  key: string
  text: string
  /** The library template it is (or came from). */
  template: MethodItem | null
  family: MethodItem | null
  style: HookStyle
  /** The saved copy in the hook bank, if any. */
  saved: ContentHook | null
  /** Why it fits this video (the recommended tab only). */
  reasons: string[]
}

/** What the card knows about the video, for the ranking. */
export type HookContext = {
  title: string
  concept: ContentConcept
  goal: ContentGoal
  videoType: MethodItem | null
  template: MethodItem | null
  /** More words of the idea: the source, the answers of the writing template. */
  extra: string[]
  picks: SourcePick[]
}

// ---------- Styles ----------

/** The starter families of lesson 12 (and similar names) when the team did not set a style. */
const FAMILY_STYLE_GUESS: [RegExp, Exclude<HookStyle, ''>][] = [
  [/מיתוס|אמונ/, 'belief'],
  [/טעו|אזהר|כאב/, 'pain'],
  [/סמכות/, 'authority'],
  [/תוצא|צעד|תהליך/, 'result'],
  [/דעות נוגדות|פרובוק|שנוי/, 'provocation'],
  [/מוטיבצי|רגש/, 'emotion'],
  [/מסע|סיפור|סטורי/, 'story'],
  [/קריאה לפעולה|ישיר/, 'direct'],
  [/סקרנ|סוד/, 'curiosity'],
  [/הזדה/, 'relate'],
]

export function familyStyle(family: MethodItem | null): HookStyle {
  if (!family) return ''
  if (family.style) return family.style
  return FAMILY_STYLE_GUESS.find(([re]) => re.test(family.title))?.[1] ?? ''
}

/** A template's own style, else its family's. */
export const templateStyle = (template: MethodItem, family: MethodItem | null): HookStyle => template.style || familyStyle(family)

/** The styles that serve each goal of the card (a small push in the ranking). */
const GOAL_STYLES: Record<Exclude<ContentGoal, ''>, HookStyle[]> = {
  reach: ['curiosity', 'provocation', 'belief'],
  trust: ['authority', 'result', 'belief'],
  connect: ['story', 'relate', 'emotion'],
  leads: ['pain', 'direct', 'result'],
  sale: ['result', 'direct', 'authority'],
}

// ---------- Blanks ----------

/** The [blanks] of a hook template, with where they are in the text. */
export function blanks(text: string): { label: string; start: number; end: number }[] {
  return [...text.matchAll(/\[[^\]\n]{1,80}\]/g)].map((m) => ({ label: m[0].slice(1, -1).trim(), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
}

/** The text in parts, the blanks marked (to highlight them). */
export function textParts(text: string): { text: string; blank: boolean }[] {
  const out: { text: string; blank: boolean }[] = []
  let at = 0
  for (const b of blanks(text)) {
    if (b.start > at) out.push({ text: text.slice(at, b.start), blank: false })
    out.push({ text: text.slice(b.start, b.end), blank: true })
    at = b.end
  }
  if (at < text.length) out.push({ text: text.slice(at), blank: false })
  return out
}

// ---------- Words ----------

const STOP = new Set(
  'את של על עם זה זו זאת הם הן אני אתה את אתם אתן אנחנו הוא היא לא כן גם או אם כי מה מי איך למה כמה יותר פחות כל רק עוד כבר אבל אז שלי שלך שלכם שלנו יש אין היה הייתה להיות אחד אחת שני שתי הכי מאוד ככה כך פה שם עכשיו היום לכם לנו להם אותו אותה אותם'.split(
    ' ',
  ),
)
const PREFIX = /^[והבלמשכ]/

/** The meaningful words of a text: each form without up to two Hebrew prefix letters ("ובמכירות" also as "במכירות",
 * "מכירות"), mapped to the word as it was written. Two texts share a word when they share a form. */
export function words(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const raw of text
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || STOP.has(raw)) continue
    let w = raw
    for (let i = 0; i < 3; i++) {
      if (!STOP.has(w) && !out.has(w)) out.set(w, raw)
      if (w.length <= 3 || !PREFIX.test(w)) break
      w = w.slice(1)
    }
  }
  return out
}

/** Every word that the template, its example, its reason and its family have. */
const templateWords = (t: MethodItem, family: MethodItem | null) =>
  words([t.title, t.summary, ...t.examples, family?.title ?? '', family?.summary ?? ''].join(' '))

// ---------- Building the lists ----------

export const norm = (text: string) => text.trim().replace(/\s+/g, ' ')

/** The library hook templates, in the team's order, each with its family and style. */
export function libraryHooks(library: MethodItem[], hooks: ContentHook[]): WarehouseHook[] {
  const families = new Map(library.filter((m) => m.kind === 'hookFamily').map((f) => [f.id, f]))
  const byText = new Map(hooks.map((h) => [norm(h.text), h]))
  return library
    .filter((m) => m.kind === 'hookTemplate')
    .map((t) => {
      const family = (t.parentId && families.get(t.parentId)) || null
      return {
        key: `t:${t.id}`,
        text: t.title,
        template: t,
        family,
        style: templateStyle(t, family),
        saved: byText.get(norm(t.title)) ?? null,
        reasons: [],
      }
    })
}

/** The library templates grouped by family, in the order of the families (templates without one last). */
export function byFamily(list: WarehouseHook[], library: MethodItem[]): { family: MethodItem | null; hooks: WarehouseHook[] }[] {
  const groups = library.filter((m) => m.kind === 'hookFamily').map((family) => ({ family: family as MethodItem | null, hooks: list.filter((h) => h.family?.id === family.id) }))
  groups.push({ family: null, hooks: list.filter((h) => !h.family) })
  return groups.filter((g) => g.hooks.length > 0)
}

/** The saved hooks of the bank, newest first, each with the template it came from. */
export function savedHooks(library: MethodItem[], hooks: ContentHook[]): WarehouseHook[] {
  const templates = new Map(library.filter((m) => m.kind === 'hookTemplate').map((t) => [t.id, t]))
  const families = new Map(library.filter((m) => m.kind === 'hookFamily').map((f) => [f.id, f]))
  return hooks.map((h) => {
    const template = (h.templateId && templates.get(h.templateId)) || null
    const family = (template?.parentId && families.get(template.parentId)) || null
    return { key: `h:${h.id}`, text: h.text, template, family, style: template ? templateStyle(template, family) : '', saved: h, reasons: [] }
  })
}

/** What the customer wrote: the saved hooks in their own words, then the hooks of their cards that are not saved or from the library. */
export function ownHooks(library: MethodItem[], hooks: ContentHook[], written: string[]): WarehouseHook[] {
  const saved = savedHooks(library, hooks).filter((h) => h.saved?.origin !== 'library')
  const taken = new Set([...hooks.map((h) => norm(h.text)), ...library.filter((m) => m.kind === 'hookTemplate').map((t) => norm(t.title))])
  const cards: WarehouseHook[] = []
  for (const raw of written) {
    const text = norm(raw)
    if (!text || taken.has(text)) continue
    taken.add(text)
    cards.push({ key: `w:${text}`, text, template: null, family: null, style: '', saved: null, reasons: [] })
  }
  return [...saved, ...cards]
}

// ---------- The ranking ----------

const SHOWN_WORDS = 3
export const MAX_RECOMMENDED = 8

/** The library templates that fit this video best, with the reasons, best first. Empty when the card says nothing yet. */
export function recommend(list: WarehouseHook[], ctx: HookContext): WarehouseHook[] {
  const typeLinks = new Set(ctx.videoType?.links ?? [])
  const templateLinks = new Set(ctx.template?.links ?? [])
  const goalStyles = ctx.goal ? GOAL_STYLES[ctx.goal] : []
  const cardWords = words([ctx.title, ...ctx.extra, ...ctx.picks.map((p) => p.text)].join(' '))

  const scored = list.map((h, i) => {
    const t = h.template!
    const reasons: string[] = []
    let score = 0
    const linked = (links: Set<string>) => links.has(t.id) || (h.family !== null && links.has(h.family.id))
    if (ctx.videoType && linked(typeLinks)) {
      score += 6
      reasons.push(`מתאים ל${ctx.videoType.title}`)
    }
    if (ctx.template && linked(templateLinks)) {
      score += 4
      reasons.push(`מתאים לתבנית ${ctx.template.title}`)
    }
    if (h.style && goalStyles.includes(h.style)) {
      score += 2
      if (ctx.goal) reasons.push(`משרת ${GOAL_LABEL[ctx.goal]}`)
    }
    if (ctx.concept && (t.concept === ctx.concept || h.family?.concept === ctx.concept)) score += 1
    if (cardWords.size) {
      const shared = [...new Set([...templateWords(t, h.family).keys()].filter((w) => cardWords.has(w)).map((w) => cardWords.get(w)!))]
      if (shared.length) {
        score += Math.min(shared.length, 4) * 1.5
        reasons.push(`מילים מהרעיון: ${shared.slice(0, SHOWN_WORDS).join(', ')}`)
      }
    }
    return { hook: { ...h, reasons }, score, i }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, MAX_RECOMMENDED)
    .map((s) => s.hook)
}

/** True when the card has something to rank by. */
export const hasSignals = (ctx: HookContext) => Boolean(ctx.videoType || ctx.template || ctx.goal || norm(ctx.title) || ctx.picks.length || ctx.extra.some((e) => norm(e)))

/** A hook matches the search when every word of the query is in its text, its reason, its example or its family. */
export function matches(h: WarehouseHook, query: string): boolean {
  const q = norm(query).toLowerCase()
  if (!q) return true
  const hay = [h.text, h.template?.summary ?? '', ...(h.template?.examples ?? []), h.family?.title ?? ''].join(' ').toLowerCase()
  return q.split(' ').every((part) => hay.includes(part))
}
