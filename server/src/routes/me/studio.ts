import { Router } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { businessFile } from '../../ai/businessFile.ts'
import { aiWorks, sendAiError, useAiQuota } from '../../ai/claude.ts'
import { HOOK_MODES, hookHelp, ideaHelp, SCRIPT_MODES, scriptHelp, type Pick } from '../../content/ai.ts'
import { PART_MODES, partHelp, type PartSource } from '../../content/partAi.ts'
import { FILL_MODES, fillParts, mergeAnswer } from '../../content/scriptFill.ts'
import { CTA_COUNT, ctaIdeas, REWRITE_ACTIONS, rewritePart } from '../../content/rewrite.ts'
import { reviewScript } from '../../content/review.ts'
import { reviewStateSchema, sameCheck } from '../../content/reviewState.ts'
import { cardGuide } from '../../content/cardGuide.ts'
import { publishedLibrary } from '../../content/library.ts'
import { dismissSuggestion, suggestionsFor } from '../../content/suggest.ts'
import { CATEGORIES, categoryLabel, contentSources, GROUP_LABEL, lessonIdeas, type SourceGroup } from '../../content/sources.ts'
import { parseBody } from '../../http.ts'
import { CONTENT_GOALS, ContentItem, FIT_KEYS, ideaKey, IDEA_SOURCES, MAX_CONTENT_ITEMS, MAX_PICKS, PICK_GROUPS, toContentItemView } from '../../models/Content.ts'
import { MethodItem, type MethodItemDoc } from '../../models/MethodItem.ts'
import { privacySettings } from '../../privacy.ts'
import { customerOf, planOf } from './shared.ts'

// The content studio of the customer (Yarin, items 5-12): the method library that the team published, the customer's
// own avatar and "who am I" material, the idea bank without duplicates, and the AI help for scripts, ideas and hooks.
export const studioRouter = Router()


studioRouter.get('/content/studio', async (_req, res) => {
  const customer = customerOf(res)
  const plan = await planOf(customer)
  const [library, sources, ideas, titles, { ai }, guide] = await Promise.all([
    publishedLibrary(),
    contentSources(customer, plan),
    lessonIdeas(customer, plan),
    ContentItem.find({ customerId: customer._id }).select('title').limit(MAX_CONTENT_ITEMS),
    privacySettings(),
    cardGuide(),
  ])
  const chapterOf = new Map(plan?.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), c._id.toString()] as const)) ?? [])
  const taken = new Set(titles.map((t) => ideaKey(t.title)))
  const fresh = new Set<string>()
  const newIdeas = ideas.filter((i) => {
    const key = ideaKey(i.text)
    if (!key || taken.has(key) || fresh.has(key)) return false
    fresh.add(key)
    return true
  })
  res.json({
    library,
    sources: {
      ...sources,
      lessons: sources.lessons.map((l) => ({ ...l, chapterId: chapterOf.get(l.taskId) ?? '' })),
      categories: Object.fromEntries(Object.entries(CATEGORIES).map(([group, list]) => [group, list.map((c) => ({ key: c.key, label: c.label }))])),
    },
    lessonIdeas: newIdeas,
    ai: { works: aiWorks(), readsWorks: ai.works },
    // The card's help panel: the team's guide video; `team` is an admin looking as the customer (they see where to set it).
    guide: { video: guide.video, team: Boolean(res.locals.view), user: customer._id.toString() },
  })
})

// ---------- The idea bank: several ideas at once, without duplicates ----------

const fitSchema = z.object(Object.fromEntries(FIT_KEYS.map((key) => [key, z.boolean().nullable()])) as Record<(typeof FIT_KEYS)[number], z.ZodNullable<z.ZodBoolean>>).partial()
const bulkSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120, 'עד 120 תווים'),
        source: z.object({ kind: z.enum(IDEA_SOURCES), label: z.string().trim().max(200) }).optional(),
        fit: fitSchema.optional(),
      }),
    )
    .min(1)
    .max(30, 'עד 30 רעיונות בפעם אחת'),
})

studioRouter.post('/content/ideas', async (req, res) => {
  const body = parseBody(bulkSchema, req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  const existing = await ContentItem.find({ customerId }).select('title').limit(MAX_CONTENT_ITEMS)
  const taken = new Set(existing.map((i) => ideaKey(i.title)))
  const room = MAX_CONTENT_ITEMS - existing.length
  const fresh = body.ideas.filter((idea) => {
    const key = ideaKey(idea.title)
    if (!key || taken.has(key)) return false
    taken.add(key)
    return true
  })
  const adding = fresh.slice(0, Math.max(0, room))
  const first = await ContentItem.findOne({ customerId, stage: 'idea' }, { rank: 1 }).sort({ rank: 1 })
  const top = (first?.rank ?? 0) - adding.length
  const items = adding.length
    ? await ContentItem.insertMany(adding.map((idea, i) => ({ customerId, title: idea.title, stage: 'idea', source: idea.source ?? { kind: '' as const, label: '' }, fit: { trust: idea.fit?.trust ?? null, connect: idea.fit?.connect ?? null, share: idea.fit?.share ?? null }, rank: top + i })))
    : []
  res.status(items.length ? 201 : 200).json({ items: items.map((item) => toContentItemView(item)), skipped: body.ideas.length - items.length, full: fresh.length > adding.length })
})

// ---------- Ready ideas from the customer's own material (made in the background) ----------

studioRouter.get('/content/suggestions', async (req, res) => {
  const customer = customerOf(res)
  // The page asks with ?auto=1 when it opens: a run starts by itself when one is due. Polling only looks.
  res.json(await suggestionsFor(customer, await planOf(customer), req.query.auto === '1' ? 'auto' : 'look'))
})

studioRouter.post('/content/suggestions/more', async (_req, res) => {
  const customer = customerOf(res)
  const view = await suggestionsFor(customer, await planOf(customer), 'more')
  if (view.can !== 'yes') {
    const why = { off: 'הצעות ה-AI לא זמינות כרגע.', private: 'כרגע ה-AI לא קורא את דפי העבודה, ולכן אין ממה להכין רעיונות.', empty: 'עוד אין לנו חומר מהאווטאר, ממי אני או מההצעה.' }
    res.status(400).json({ error: why[view.can] })
    return
  }
  res.json(view)
})

const dismissBody = z.object({ key: z.string().trim().min(1).max(200) })

studioRouter.post('/content/suggestions/dismiss', async (req, res) => {
  const body = parseBody(dismissBody, req, res)
  if (!body) return
  await dismissSuggestion(customerOf(res)._id, body.key)
  res.json({ ok: true })
})

// ---------- AI help ----------

const objectId = z.string().regex(/^[a-f\d]{24}$/i)
const pickSchema = z.object({ group: z.enum(PICK_GROUPS), category: z.string().trim().max(40), text: z.string().trim().min(1).max(600) })

async function methodText(ids: (string | null | undefined)[]): Promise<{ text: string; items: MethodItemDoc[] }> {
  const wanted = ids.filter((id): id is string => Boolean(id && isValidObjectId(id)))
  if (!wanted.length) return { text: '', items: [] }
  const items = await MethodItem.find({ _id: { $in: wanted }, published: true })
  const parents = await MethodItem.find({ _id: { $in: items.flatMap((i) => (i.parentId ? [i.parentId as Types.ObjectId] : [])) }, published: true })
  // The example videos are links (no use to the model); text examples stay.
  const textExamples = (i: MethodItemDoc) => i.examples.filter((e) => !/^https?:\/\//i.test(e.trim()))
  const describe = (i: MethodItemDoc) =>
    [
      `### ${i.title}`,
      i.summary,
      i.note,
      i.body,
      ...i.steps.map((s) => `- ${s.title}${s.text ? `: ${s.text}` : ''}`),
      ...(textExamples(i).length ? [`Examples: ${textExamples(i).join(' | ')}`] : []),
    ]
      .filter(Boolean)
      .join('\n')
  return { text: [...parents, ...items].map(describe).join('\n\n').slice(0, 8000), items }
}

/** The business file, and whether the AI may read the worksheets (the team's privacy settings). */
async function aiContext(res: Parameters<typeof customerOf>[0]) {
  const customer = customerOf(res)
  const [{ ai }, plan] = await Promise.all([privacySettings(), planOf(customer)])
  return { customer, plan, readsWorks: ai.works, business: await businessFile(customer, { plan }) }
}

const scriptBody = z.object({
  mode: z.enum(SCRIPT_MODES),
  title: z.string().trim().max(120).default(''),
  hook: z.string().trim().max(300).default(''),
  script: z.string().trim().max(6000).default(''),
  cta: z.string().trim().max(300).default(''),
  /** The customer's answers to the assistant's questions, or facts they add (real facts, not to be changed). */
  note: z.string().trim().max(3000).default(''),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  parts: z.array(z.object({ title: z.string().trim().max(120), text: z.string().trim().max(2000) })).max(12).default([]),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId.nullable().default(null),
})

studioRouter.post('/content/ai/script', async (req, res) => {
  const body = parseBody(scriptBody, req, res)
  if (!body) return
  if (body.mode === 'improve' && !body.script) {
    res.status(400).json({ error: 'כתבו קודם טיוטה, גם קצרה, ואז נשפר אותה' })
    return
  }
  if (body.mode === 'connect' && !body.picks.length) {
    res.status(400).json({ error: 'בחרו קודם מקור אחד לפחות מהאווטאר או ממי אני' })
    return
  }
  try {
    const ctx = await aiContext(res)
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const picks: Pick[] = ctx.readsWorks ? body.picks : []
    const out = await scriptHelp({ business: ctx.business }, { ...body, picks, method: method.text })
    res.json({ ...out, picks: picks.length })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

const ideasBody = z.object({
  methodId: objectId.nullable().default(null),
  note: z.string().trim().max(3000).default(''),
  /** The sources that the customer chose; none = a mix of all of them. */
  sourceIds: z.array(z.string().max(80)).max(20).default([]),
})

studioRouter.post('/content/ai/ideas', async (req, res) => {
  const body = parseBody(ideasBody, req, res)
  if (!body) return
  try {
    const ctx = await aiContext(res)
    const [sources, items] = await Promise.all([ctx.readsWorks ? contentSources(ctx.customer, ctx.plan) : null, ContentItem.find({ customerId: ctx.customer._id }).select('title').limit(MAX_CONTENT_ITEMS)])
    // The chosen sources, or a few of each category so that the ideas come from different places.
    const all = sources?.entries ?? []
    const chosen = body.sourceIds.length ? all.filter((e) => body.sourceIds.includes(e.id)) : all.filter((e, i) => all.findIndex((x) => x.group === e.group && x.category === e.category) > i - 4)
    const list = chosen.slice(0, 50).map((e, i) => ({ id: `S${i + 1}`, label: `${GROUP_LABEL[e.group]} · ${categoryLabel(e.group, e.category)}`, text: e.text, entry: e }))
    if (!list.length && !body.note) {
      res.status(400).json({ error: ctx.readsWorks ? 'עוד אין לנו חומר מהאווטאר או ממי אני. כתבו כמה מילים על מה שקרה השבוע, ונמצא בזה רעיונות.' : 'כתבו כמה מילים על מה שקרה השבוע, ונמצא בזה רעיונות.' })
      return
    }
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.methodId])
    const taken = items.map((i) => i.title)
    const out = await ideaHelp({ business: ctx.business }, { method: method.text, note: body.note, sources: list, taken })
    // Every idea shows where it came from; an idea without a real source, or one already in the bank, is left out.
    const seen = new Set(taken.map(ideaKey))
    const ideas = out.ideas.flatMap((idea) => {
      const key = ideaKey(idea.title)
      if (!key || seen.has(key)) return []
      const from = list.find((s) => s.id === idea.source.trim().toUpperCase())
      if (!from && idea.source.trim().toUpperCase() !== 'NOTE') return []
      seen.add(key)
      return [
        {
          title: idea.title,
          why: idea.why,
          fit: { trust: idea.trust, connect: idea.connect, share: idea.share },
          source: from ? { kind: from.entry.group, label: from.label, text: from.text } : { kind: 'method' as const, label: method.items[0]?.title ? `${method.items[0].title}: מה שכתבתם` : 'מה שכתבתם', text: body.note.slice(0, 300) },
        },
      ]
    })
    res.json({ ideas, questions: out.questions })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

const hookBody = z.object({
  mode: z.enum(HOOK_MODES),
  hook: z.string().trim().max(300).default(''),
  /** The name of the hook's style (Yarin's ten styles), for "variations". */
  style: z.string().trim().max(40).default(''),
  title: z.string().trim().max(120).default(''),
  script: z.string().trim().max(6000).default(''),
  templateId: objectId.nullable().default(null),
  videoTypeId: objectId.nullable().default(null),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
})

studioRouter.post('/content/ai/hook', async (req, res) => {
  const body = parseBody(hookBody, req, res)
  if (!body) return
  if (body.mode === 'sharpen' && !body.hook) {
    res.status(400).json({ error: 'כתבו קודם הוק, ואז נשחיז אותו' })
    return
  }
  if (body.mode === 'adapt' && !body.templateId) {
    res.status(400).json({ error: 'בחרו תבנית הוק מהמחסן' })
    return
  }
  if (body.mode === 'variations' && !body.hook) {
    res.status(400).json({ error: 'בחרו הוק, ואז נכתוב לו וריאציות' })
    return
  }
  // Variations can work from the hook alone; sharpening and adapting need the idea of the card.
  if (body.mode !== 'variations' && !body.title && !body.script && !body.picks.length) {
    res.status(400).json({ error: 'כתבו קודם את הרעיון בכרטיס, כדי שההוק יתאים לו' })
    return
  }
  try {
    const ctx = await aiContext(res)
    await useAiQuota(ctx.customer._id)
    const [template, videoType] = await Promise.all([methodText([body.templateId]), methodText([body.videoTypeId])])
    const out = await hookHelp(
      { business: ctx.business },
      { mode: body.mode, hook: body.hook, style: body.style, title: body.title, script: body.script, template: template.text, videoType: videoType.text, picks: ctx.readsWorks ? body.picks : [] },
    )
    res.json(out)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- Help under one question of a writing template (the script system, items 1-3) ----------

const partBody = z.object({
  mode: z.enum(PART_MODES),
  templateId: objectId.nullable().default(null),
  /** The question: its place on the card, its name and its guiding text (the card keeps them; the template may change). */
  index: z.number().int().min(0).max(11),
  title: z.string().trim().max(120).default(''),
  question: z.string().trim().max(1500).default(''),
  /** What the customer wrote in this question so far. */
  answer: z.string().trim().max(2000).default(''),
  /** All the questions of the card with their answers (this one is left out on the server). */
  parts: z.array(z.object({ title: z.string().trim().max(120), text: z.string().trim().max(2000) })).max(12).default([]),
  idea: z.string().trim().max(120).default(''),
  videoTypeId: objectId.nullable().default(null),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  /** The options that the customer already saw, for "more options". */
  shown: z.array(z.string().trim().max(400)).max(20).default([]),
})

/** How many sources of the customer's material go with one question. */
const PART_SOURCES = 30

studioRouter.post('/content/ai/part', async (req, res) => {
  const body = parseBody(partBody, req, res)
  if (!body) return
  if (body.mode === 'phrase' && !body.answer) {
    res.status(400).json({ error: 'כתבו קודם תשובה, גם במילים פשוטות, ואז נעזור לנסח אותה' })
    return
  }
  try {
    const ctx = await aiContext(res)
    // The team's mapping of this question to the kinds of material that answer it (empty = all of it).
    const template = body.templateId ? await MethodItem.findOne({ _id: body.templateId, kind: 'writingTemplate', published: true }) : null
    const step = template ? (template.steps.find((s) => s.title === body.title) ?? template.steps[body.index]) : undefined
    const keys = new Set(step?.sources ?? [])
    const fits = (group: string, category: string) => !keys.size || keys.has(`${group}:${category}`)
    const label = (group: SourceGroup, category: string) => `${GROUP_LABEL[group]} · ${categoryLabel(group, category)}`

    // The customer's own material only: the picks of this card first, then the mapped entries of their worksheets.
    const sources: PartSource[] = []
    const seen = new Set<string>()
    const add = (group: SourceGroup, category: string, text: string, picked: boolean) => {
      const key = text.trim()
      if (!key || seen.has(key) || sources.length >= PART_SOURCES) return
      seen.add(key)
      sources.push({ id: `S${sources.length + 1}`, label: label(group, category), text: key, picked })
    }
    if (ctx.readsWorks) {
      for (const p of body.picks.filter((p) => fits(p.group, p.category))) add(p.group, p.category, p.text, true)
      const entries = (await contentSources(ctx.customer, ctx.plan)).entries.filter((e) => fits(e.group, e.category))
      // A few of each category, so that the options come from different places.
      const perCategory = keys.size ? 8 : 3
      const taken = new Map<string, number>()
      for (const e of entries) {
        const cat = `${e.group}:${e.category}`
        if ((taken.get(cat) ?? 0) >= perCategory) continue
        taken.set(cat, (taken.get(cat) ?? 0) + 1)
        add(e.group, e.category, e.text, false)
      }
    }
    const others = body.parts.filter((p, i) => i !== body.index && p.text)
    const mapped = [...keys].map((k) => {
      const [group, category] = k.split(':') as [SourceGroup, string]
      return categoryLabel(group, category)
    })

    // Nothing to build on: say what is missing, without a request to the AI (and without using the daily quota).
    if (body.mode !== 'phrase' && !sources.length && !others.length && !body.idea) {
      const where = mapped.length ? mapped.join(', ') : 'האווטאר ומי אני'
      res.json({
        options: [],
        rewrite: '',
        notes: [],
        missing: [ctx.readsWorks ? `עוד אין לנו חומר לשאלה הזאת (${where}). מלאו את דף העבודה, או כתבו כאן בעצמכם.` : 'כרגע העוזר לא קורא את דפי העבודה. כתבו כאן בעצמכם.'],
        mapped,
      })
      return
    }

    await useAiQuota(ctx.customer._id)
    const [method, videoType] = await Promise.all([methodText([body.templateId]), methodText([body.videoTypeId])])
    const out = await partHelp(ctx.business, {
      mode: body.mode,
      idea: body.idea,
      videoType: videoType.text,
      template: method.text.slice(0, 3000),
      question: { title: body.title, text: body.question },
      answer: body.answer,
      others,
      sources,
      shown: body.shown,
    })
    // Each option shows where it came from, in words the customer knows.
    res.json({ ...out, mapped })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- One central script (Stage 1, items 4 and 5) ----------
// With a writing template, the assistant proposes a text for each part of it (the customer approves part by part on the
// client; nothing is saved here), and marks each part as complete, needs work or missing, with a focused question.

const fillPart = z.object({ title: z.string().trim().max(120), question: z.string().trim().max(600).default(''), text: z.string().trim().max(2000).default('') })

const fillBody = z.object({
  mode: z.enum(FILL_MODES),
  title: z.string().trim().max(120).default(''),
  hook: z.string().trim().max(300).default(''),
  cta: z.string().trim().max(300).default(''),
  note: z.string().trim().max(3000).default(''),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  parts: z.array(fillPart).min(1).max(12),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId,
})

studioRouter.post('/content/ai/fill', async (req, res) => {
  const body = parseBody(fillBody, req, res)
  if (!body) return
  if (body.mode === 'improve' && !body.parts.some((p) => p.text)) {
    res.status(400).json({ error: 'כתבו קודם תשובה בחלק אחד לפחות, ואז נשפר' })
    return
  }
  try {
    const ctx = await aiContext(res)
    const picks: Pick[] = ctx.readsWorks ? body.picks : []
    if (body.mode === 'fill' && !picks.length && !body.parts.some((p) => p.text) && !body.title && !body.note) {
      res.status(400).json({ error: 'אין עדיין ממה למלא: כתבו את הרעיון בכרטיס, בחרו מקור, או ענו על שאלה אחת' })
      return
    }
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const out = await fillParts(ctx.business, { ...body, picks, method: method.text })
    res.json(out)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

const mergeBody = z.object({
  title: z.string().trim().max(120).default(''),
  hook: z.string().trim().max(300).default(''),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  parts: z.array(fillPart).min(1).max(12),
  index: z.number().int().min(0).max(11),
  question: z.string().trim().max(300).default(''),
  answer: z.string().trim().min(1, 'כתבו תשובה').max(1500),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId.nullable().default(null),
})

studioRouter.post('/content/ai/merge', async (req, res) => {
  const body = parseBody(mergeBody, req, res)
  if (!body) return
  if (body.index >= body.parts.length) {
    res.status(400).json({ error: 'החלק הזה לא נמצא בתבנית' })
    return
  }
  try {
    const ctx = await aiContext(res)
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const out = await mergeAnswer(ctx.business, { ...body, picks: ctx.readsWorks ? body.picks : [], method: method.text })
    res.json(out)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- Actions on one part, and calls to action (Stage 2) ----------
// One action (shorten, expand, simplify, more emotion, more personal, an example from life) on one part of the
// template: the answer is a proposal that the customer approves on the client. Nothing is saved here.

const rewriteBody = z.object({
  action: z.enum(REWRITE_ACTIONS),
  title: z.string().trim().max(120).default(''),
  hook: z.string().trim().max(300).default(''),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  parts: z.array(fillPart).min(1).max(12),
  index: z.number().int().min(0).max(11),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId.nullable().default(null),
})

studioRouter.post('/content/ai/rewrite', async (req, res) => {
  const body = parseBody(rewriteBody, req, res)
  if (!body) return
  if (body.index >= body.parts.length) {
    res.status(400).json({ error: 'החלק הזה לא נמצא בתבנית' })
    return
  }
  if (!body.parts[body.index]!.text) {
    res.status(400).json({ error: 'כתבו קודם משהו בחלק הזה, ואז אפשר לשנות אותו' })
    return
  }
  try {
    const ctx = await aiContext(res)
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const out = await rewritePart(ctx.business, { ...body, picks: ctx.readsWorks ? body.picks : [], method: method.text })
    res.json(out)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

const ctaBody = z.object({
  goal: z.enum(CONTENT_GOALS).default(''),
  title: z.string().trim().max(120).default(''),
  hook: z.string().trim().max(300).default(''),
  script: z.string().trim().max(6000).default(''),
  cta: z.string().trim().max(300).default(''),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId.nullable().default(null),
})

studioRouter.post('/content/ai/cta', async (req, res) => {
  const body = parseBody(ctaBody, req, res)
  if (!body) return
  if (!body.script && !body.hook) {
    res.status(400).json({ error: 'כתבו קודם את התסריט, גם קצר, ואז נציע קריאה לפעולה שמתאימה לו' })
    return
  }
  try {
    const ctx = await aiContext(res)
    await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const options = await ctaIdeas(ctx.business, { ...body, method: method.text })
    res.json({ options, count: CTA_COUNT })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- "בדקו את התסריט שלי" ----------
// One check: the points in two levels (a must, a recommendation), the fixes as proposals and the status ("ready to
// shoot" = no open must). The card's memory of its earlier checks comes in as `previous` and goes back as `review`;
// the card keeps it when the customer saves. Nothing of the customer's text is saved or changed here.

const reviewBody = z.object({
  title: z.string().trim().max(120).default(''),
  goal: z.string().trim().max(60).default(''),
  message: z.string().trim().max(300).default(''),
  hook: z.string().trim().max(300).default(''),
  script: z.string().trim().max(6000).default(''),
  cta: z.string().trim().max(300).default(''),
  noCta: z.boolean().default(false),
  picks: z.array(pickSchema).max(MAX_PICKS).default([]),
  parts: z.array(fillPart).max(12).default([]),
  checks: z.array(z.string().trim().max(300)).max(20).default([]),
  videoTypeId: objectId.nullable().default(null),
  templateId: objectId.nullable().default(null),
  /** What the card kept of its earlier checks (null = a first check). */
  previous: reviewStateSchema.nullable().default(null),
})

studioRouter.post('/content/ai/review', async (req, res) => {
  const body = parseBody(reviewBody, req, res)
  if (!body) return
  // Parts count only with a template; without one the script is the body.
  const parts = body.templateId ? body.parts : []
  if (!body.hook && !body.script && !body.cta && !parts.some((p) => p.text)) {
    res.status(400).json({ error: 'אין עדיין מה לבדוק: כתבו הוק, תסריט או תשובה לשאלה אחת' })
    return
  }
  try {
    const ctx = await aiContext(res)
    const card = { hook: body.hook, script: body.script, cta: body.cta, noCta: body.noCta, parts }
    // The same card again is the same answer: no call, and nothing off the day's count.
    if (!sameCheck(card, body.previous)) await useAiQuota(ctx.customer._id)
    const method = await methodText([body.videoTypeId, body.templateId])
    const out = await reviewScript(
      ctx.business,
      { ...card, title: body.title, goal: body.goal, message: body.message, picks: ctx.readsWorks ? body.picks : [], method: method.text, checks: body.checks },
      body.previous,
    )
    res.json(out)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
