import { createHash } from 'node:crypto'
import type { Types } from 'mongoose'
import { CrmLead } from '../models/Business.ts'
import { CONTENT_STATS, ContentItem, MAX_CONTENT_ITEMS, statOrigin, type ContentFormat } from '../models/Content.ts'
import { ContentLearning, type ContentLearningDoc } from '../models/ContentLearning.ts'
import { MethodItem } from '../models/MethodItem.ts'
import { buildInsight, type PerfInsight, type PerfPost } from './performanceRules.ts'

// "What works for me": reads one customer's published posts, the method library names of their choices and the CRM
// leads that they linked to a post, and gives the comparison (performanceRules.ts). Everything here is filtered by
// the customer's id: no number of another customer can enter.

const FORMAT_LABEL: Record<ContentFormat, string> = { reel: 'רילס', story: 'סטורי', post: 'פוסט', carousel: 'קרוסלה', video: 'סרטון ארוך', live: 'לייב', other: 'אחר' }
const CONCEPT_LABEL: Record<string, string> = { avatar: 'קונספט אווטארי', viral: 'קונספט ויראלי' }

export type Performance = { insight: PerfInsight; posts: PerfPost[]; basis: string }

export async function performanceOf(customerId: Types.ObjectId): Promise<Performance> {
  const [items, linked] = await Promise.all([
    ContentItem.find({ customerId, stage: 'published' })
      .select('title hook publishOn link format concept videoTypeId templateId hookTemplateId visualId stats statsFrom')
      .sort({ publishOn: -1, createdAt: -1 })
      .limit(MAX_CONTENT_ITEMS),
    CrmLead.aggregate<{ _id: Types.ObjectId; leads: number; won: number; value: number }>([
      { $match: { customerId, contentId: { $ne: null } } },
      {
        $group: {
          _id: '$contentId',
          leads: { $sum: 1 },
          won: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
          value: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, { $ifNull: ['$value', 0] }, 0] } },
        },
      },
    ]),
  ])
  const crm = new Map(linked.map((l) => [String(l._id), { leads: l.leads, won: l.won, value: l.value }]))

  // The names of the customer's choices, from the method library (also an item that the team took down since).
  const ids = [...new Set(items.flatMap((i) => [i.videoTypeId, i.templateId, i.hookTemplateId, i.visualId]).filter((id) => id != null).map(String))]
  const methods = ids.length ? await MethodItem.find({ _id: { $in: ids } }).select('title kind parentId') : []
  const familyIds = [...new Set(methods.filter((m) => m.kind === 'hookTemplate' && m.parentId).map((m) => String(m.parentId)))]
  const [families, strategies] = await Promise.all([
    familyIds.length ? MethodItem.find({ _id: { $in: familyIds }, kind: 'hookFamily' }).select('title') : [],
    MethodItem.find({ kind: 'strategy', key: { $in: ['avatar', 'viral'] } }).select('title key'),
  ])
  const method = new Map(methods.map((m) => [m.id as string, m]))
  const family = new Map(families.map((f) => [f.id as string, f.title]))
  const conceptTitle = new Map(strategies.map((s) => [s.key, s.title]))

  const named = (id: Types.ObjectId | null | undefined, kind: string) => {
    const m = id ? method.get(String(id)) : undefined
    return m && m.kind === kind ? { id: m.id as string, title: m.title } : undefined
  }
  const hookFamily = (id: Types.ObjectId | null | undefined) => {
    const m = id ? method.get(String(id)) : undefined
    if (!m) return undefined
    // A hook template counts for its family; a family that was picked itself counts as it is.
    if (m.kind === 'hookFamily') return { id: m.id as string, title: m.title }
    const parent = m.kind === 'hookTemplate' && m.parentId ? String(m.parentId) : null
    return parent && family.has(parent) ? { id: parent, title: family.get(parent)! } : undefined
  }

  const posts: PerfPost[] = items
    .filter((i) => i.publishOn)
    .map((i) => {
      const groups: PerfPost['groups'] = { format: { id: i.format, title: FORMAT_LABEL[i.format as ContentFormat] ?? i.format } }
      const videoType = named(i.videoTypeId, 'videoType')
      const template = named(i.templateId, 'writingTemplate')
      const visual = named(i.visualId, 'visualConcept')
      const hooks = hookFamily(i.hookTemplateId)
      if (videoType) groups.videoType = videoType
      if (template) groups.template = template
      if (visual) groups.visual = visual
      if (hooks) groups.hookFamily = hooks
      if (i.concept) groups.concept = { id: i.concept, title: conceptTitle.get(i.concept) ?? CONCEPT_LABEL[i.concept] ?? i.concept }
      return {
        id: i.id as string,
        title: i.title,
        hook: i.hook,
        publishOn: i.publishOn!,
        link: i.link,
        groups,
        stats: Object.fromEntries(CONTENT_STATS.map((k) => [k, i.stats?.[k] ?? null])) as PerfPost['stats'],
        from: Object.fromEntries(CONTENT_STATS.map((k) => [k, statOrigin(i, k)])) as PerfPost['from'],
        crm: crm.get(i.id as string) ?? { leads: 0, won: 0, value: 0 },
      }
    })

  // The state of the numbers: a summary written from another state is old.
  const basis = createHash('sha1')
    .update(JSON.stringify(posts.map((p) => [p.id, CONTENT_STATS.map((k) => p.stats[k]), Object.values(p.groups).map((g) => g?.id), p.crm.leads, p.crm.won])))
    .digest('hex')
    .slice(0, 16)
  return { insight: buildInsight(posts), posts, basis }
}

/** The saved AI summary as the screens get it; `fresh` = written from the numbers as they are now. */
export function summaryView(doc: ContentLearningDoc | null, basis: string) {
  if (!doc?.summary || !doc.summaryAt) return null
  return {
    headline: doc.summary.headline,
    working: [...doc.summary.working],
    next: doc.summary.next.map((s) => ({ title: s.title, why: s.why })),
    watch: doc.summary.watch,
    at: doc.summaryAt,
    measured: doc.measured,
    fresh: doc.basis === basis,
  }
}

export const learningOf = (customerId: Types.ObjectId) => ContentLearning.findOne({ customerId })
