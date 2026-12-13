import type { Types } from 'mongoose'
import { israelDay } from '../game/crm.ts'
import { ContentItem, MAX_CONTENT_ITEMS, MAX_SCRIPT_VERSIONS, toContentItemView } from '../models/Content.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { MethodItem } from '../models/MethodItem.ts'
import {
  DELIVERY_KEYS,
  EDITING_KEYS,
  Modeling,
  MODELING_LIMITS,
  SEEN_KEYS,
  SHOOTING_KEYS,
  type AlternativeKind,
  type HookKind,
  type ModelingDoc,
  type VideoType,
  type VisualConcept,
  type WhyKey,
} from '../models/Modeling.ts'
import { deleteObject, signedUrl } from '../storage.ts'
import { AiError } from './claude.ts'
import { probe, readMedia } from './media.ts'
import { analyzeReference, clock, keepAnalysis, keepPersonal, piecesOfSpeech, piecesOfText, tidyPlan, TYPE_LABELS, VISUAL_LABELS, writePersonal, writePlan } from './modelingDeep.ts'
import { speechEta } from './speech.ts'

// "מידול תוכן" (PDF task 13, and the upgrade of 2026-12-13): the AI breaks a reference video down and writes a new
// script for the customer's business with the same structure. One background job per modeling: write the video down
// (when there is one), then two AI calls (ai/modelingDeep.ts): the breakdown, then the personal script and its
// shooting plan. The customer's page polls the status and the phase.

export { TYPE_LABELS, VISUAL_LABELS }

type Frames = { caption: string; image: Buffer }[]

const running = new Set<string>()
/** A job that did not finish in this time was cut (for example by a restart). */
const STALE_MS = 20 * 60_000

const step = (m: ModelingDoc, status: 'listening' | 'writing') => {
  m.status = status
  m.progress = status === 'writing' ? 1 : 0
  m.stepAt = new Date()
}

/** The customer already has a script here (an older modeling, or one they edited): the AI never writes over it. */
const hasScript = (m: ModelingDoc) => Boolean(m.script?.body?.trim())

/**
 * Reads the video (when there is one), then asks the AI for the breakdown, and then for the personal script and the
 * shooting plan. Runs in the background. A step that is already done is not done again, so "try again" continues
 * from where it stopped. A modeling that already has a script (the upgrade of an older one) keeps that script: it
 * gets the full breakdown and a shooting plan for it.
 */
export async function runModeling(id: string): Promise<void> {
  if (running.has(id)) return
  running.add(id)
  const m = await Modeling.findById(id)
  const upgrade = m ? hasScript(m) : false
  try {
    if (!m) return
    const customer = await Customer.findById(m.customerId)
    if (!customer) throw new AiError(404, 'החשבון לא נמצא.')
    if (!upgrade) m.attempts += 1
    let frames: Frames | null = null
    if (m.source === 'video' && m.key) {
      step(m, 'listening')
      await m.save()
      const url = await signedUrl(m.key)
      const info = await probe(url).catch(() => null)
      if (!info || (!info.video && !info.audio)) throw new AiError(422, 'לא הצלחנו לפתוח את הקובץ. נסו סרטון אחר (mp4 או mov), או הדביקו את הטקסט שלו.')
      m.seconds = Math.round(info.seconds)
      if (info.seconds > MODELING_LIMITS.seconds + 1) {
        throw new AiError(422, `הסרטון ארוך מ־3 דקות (${clock(info.seconds)}). דוגמנים סרטון קצר: חתכו אותו, או הדביקו את הטקסט שלו.`)
      }
      m.eta = speechEta(info.seconds)
      m.charged = true
      await m.save()
      let saved = 0
      // The reference may be in any language, and more than one person may speak in it.
      const reading = await readMedia(url, {
        speakers: true,
        anyLanguage: true,
        onProgress: (share) => {
          // The progress is saved at most every five seconds.
          if (Date.now() - saved < 5000) return
          saved = Date.now()
          void Modeling.updateOne({ _id: m._id }, { $set: { progress: Math.round(share * 100) / 100 } }).catch(() => undefined)
        },
      })
      if (reading.transcript === null) throw new AiError(503, 'זיהוי הדיבור לא זמין עכשיו. הדביקו את הטקסט של הסרטון במקום.')
      if (!reading.transcript.trim() && reading.sheets.length === 0) throw new AiError(422, 'לא שמענו דיבור ולא ראינו תמונה בסרטון. נסו סרטון אחר, או הדביקו את הטקסט שלו.')
      m.transcript = reading.transcript.slice(0, 20_000)
      m.delivery = reading.delivery.slice(0, 3000)
      m.set('segments', piecesOfSpeech(reading.segments))
      m.timed = m.segments.length > 0
      frames = reading.sheets
    }
    if (m.segments.length === 0 && m.transcript.trim()) {
      // A pasted text (or an older modeling): the pieces carry times only when the text itself has them.
      const cut = piecesOfText(m.transcript)
      m.set('segments', cut.pieces)
      m.timed = cut.timed
    }
    step(m, 'writing')
    m.charged = true
    if (m.analysis?.version !== 2) {
      m.phase = 'analysis'
      await m.save()
      // An older breakdown saw the opening of the video; the video is gone now, so what it saw is kept.
      const sawBefore = upgrade ? (m.analysis?.hook?.visual ?? '') : ''
      keepAnalysis(m, await analyzeReference(m, customer, frames), Boolean(frames?.length))
      if (sawBefore && !frames?.length) m.set('analysis.hooks.visual.seen', sawBefore.slice(0, 400))
    }
    m.phase = 'script'
    m.stepAt = new Date()
    await m.save()
    if (upgrade) {
      if (!m.plan?.rows?.length) {
        const out = await writePlan(m, customer)
        m.set('plan', tidyPlan(out.plan))
        if (!m.script?.points?.trim()) m.set('script.points', out.points.trim().slice(0, 2000))
      }
    } else keepPersonal(m, await writePersonal(m, customer))
    m.status = 'ready'
    m.phase = ''
    m.error = ''
    await m.save()
  } catch (err) {
    console.warn('Modeling failed:', err instanceof AiError ? err.message : err)
    if (m) {
      const message = err instanceof AiError ? err.message : 'משהו השתבש בדרך. נסו שוב.'
      // An upgrade that failed leaves the modeling as it was: the customer's script stays on the page.
      m.status = upgrade ? 'ready' : 'failed'
      m.phase = ''
      m.error = upgrade ? `השדרוג לא הצליח: ${message}` : message
      await m.save().catch(() => undefined)
    }
  } finally {
    running.delete(id)
    // The video itself is not kept: only what is said in it, for the breakdown.
    if (m?.key && m.status !== 'uploading') {
      await deleteObject(m.key).catch(() => undefined)
      await Modeling.updateOne({ _id: m._id }, { $set: { key: '' } }).catch(() => undefined)
    }
  }
}

/** Whether a failed modeling can run again without a new upload: its text is here (or its video, after a restart). */
const canRetry = (m: ModelingDoc) => m.attempts < MODELING_LIMITS.attempts && Boolean(m.transcript.trim() || m.key)

/** Runs a failed modeling again from its text. */
export async function retryModeling(m: ModelingDoc): Promise<boolean> {
  if (!canRetry(m)) return false
  step(m, 'writing')
  m.error = ''
  await m.save()
  void runModeling(m.id as string)
  return true
}

/** An older modeling (the first version of the breakdown) can get the full breakdown from its saved text. */
export const canUpgrade = (m: ModelingDoc) => m.status === 'ready' && hasScript(m) && (m.analysis?.version ?? 1) < 2 && Boolean(m.transcript.trim())

/** Starts the upgrade of an older modeling: the full breakdown and a shooting plan. The customer's script stays. */
export async function upgradeModeling(m: ModelingDoc): Promise<boolean> {
  if (!canUpgrade(m)) return false
  step(m, 'writing')
  m.phase = 'analysis'
  m.error = ''
  await m.save()
  void runModeling(m.id as string)
  return true
}

function isCut(m: ModelingDoc): boolean {
  return (m.status === 'listening' || m.status === 'writing') && !running.has(m.id as string) && Date.now() - m.updatedAt.getTime() > STALE_MS
}

/** The modelings of today that count in the daily limit (also those that still run). */
export async function usedToday(customerId: CustomerDoc['_id']): Promise<number> {
  return Modeling.countDocuments({ customerId, day: israelDay(), $or: [{ charged: true }, { status: { $in: ['listening', 'writing'] } }] })
}

const record = <K extends string>(keys: readonly K[], value: unknown): Record<K, string> => {
  const get = (key: string) => (value instanceof Map ? (value as Map<string, string>).get(key) : (value as Record<string, string> | null | undefined)?.[key])
  return Object.fromEntries(keys.map((key) => [key, get(key) ?? ''])) as Record<K, string>
}

const planView = (m: ModelingDoc) => {
  const p = m.plan
  if (!p) return null
  return {
    rows: (p.rows ?? []).map((row) => ({ time: row.time ?? '', say: row.say ?? '', shoot: row.shoot ?? '', screen: row.screen ?? '', edit: row.edit ?? '' })),
    where: p.where ?? '',
    opening: p.opening ?? '',
    editor: p.editor ?? '',
    prepare: [...(p.prepare ?? [])],
    gear: [...(p.gear ?? [])],
    broll: [...(p.broll ?? [])],
    emphasize: [...(p.emphasize ?? [])],
    pauses: [...(p.pauses ?? [])],
  }
}

/**
 * The modeling, as the customer's page reads it. An older modeling (the first version of the breakdown) is read
 * into the same shape: its one hook becomes the verbal and the visual hook, its beats become the table (with no
 * times), its text is cut into pieces, and everything it never had is empty.
 */
export function modelingView(m: ModelingDoc) {
  const cut = isCut(m)
  const status = cut ? 'failed' : m.status
  const a = m.analysis
  const s = m.script
  const full = a?.version === 2
  const stored = m.segments.length > 0 ? { pieces: m.segments, timed: m.timed } : piecesOfText(m.transcript)
  const h = a?.hooks
  return {
    id: m.id as string,
    source: m.source as 'video' | 'text',
    topic: m.topic,
    fileName: m.fileName,
    status,
    /** Which AI step runs now ('' when none): the breakdown, then the personal script. */
    phase: status === 'writing' ? ((m.phase || 'analysis') as 'analysis' | 'script') : ('' as const),
    progress: m.progress,
    stepAt: m.stepAt,
    eta: m.eta,
    seconds: m.seconds,
    error: cut ? 'העבודה נקטעה באמצע. נסו שוב.' : m.error,
    canRetry: status === 'failed' && canRetry(m),
    canUpgrade: canUpgrade(m),
    transcript: m.transcript,
    segments: stored.pieces.map((p) => ({ start: p.start ?? null, end: p.end ?? null, speaker: p.speaker ?? 0, text: p.text ?? '', he: p.he ?? '', unsure: Boolean(p.unsure) })),
    timed: stored.timed,
    analysis: a
      ? {
          version: full ? 2 : 1,
          sawFrames: full ? Boolean(a.sawFrames) : Boolean(a.hook?.visual),
          language: a.language ?? '',
          screenText: (a.screenText ?? []).map((t) => ({ at: t.at ?? '', text: t.text ?? '', he: t.he ?? '' })),
          summary: a.summary ?? '',
          hooks: {
            verbal: { text: h?.verbal?.text ?? a.hook?.text ?? '', he: h?.verbal?.he ?? '', appeal: h?.verbal?.appeal ?? '', emotion: h?.verbal?.emotion ?? '' },
            visual: { seen: h?.visual?.seen ?? a.hook?.visual ?? '', stops: h?.visual?.stops ?? '' },
            textual: { text: h?.textual?.text ?? '', he: h?.textual?.he ?? '', place: h?.textual?.place ?? '', role: h?.textual?.role ?? '' },
            kind: (h?.kind ?? null) as HookKind | null,
            principle: h?.principle ?? a.hook?.why ?? '',
            apply: h?.apply ?? '',
          },
          timeline: full
            ? (a.timeline ?? []).map((row) => ({ from: row.from ?? '', to: row.to ?? '', part: row.part ?? '', happens: row.happens ?? '', role: row.role ?? '' }))
            : (a.beats ?? []).map((b) => ({ from: '', to: '', part: b.name ?? '', happens: b.text ?? '', role: '' })),
          core: a.core
            ? {
                concept: a.core.concept ?? '',
                message: a.core.message ?? '',
                audience: a.core.audience ?? '',
                pain: a.core.pain ?? '',
                desire: a.core.desire ?? '',
                goal: a.core.goal ?? '',
                conflict: a.core.conflict ?? '',
                turn: a.core.turn ?? '',
                retention: a.core.retention ?? '',
                insight: a.core.insight ?? '',
              }
            : null,
          type: (a.type ?? 'value') as VideoType,
          typeWhy: a.typeWhy ?? '',
          visual: (a.visual ?? 'direct') as VisualConcept,
          visualWhy: a.visualWhy ?? '',
          cta: a.cta ?? '',
          pace: a.pace ?? '',
          copy: [...(a.copy ?? [])],
          avoid: [...(a.avoid ?? [])],
          shooting: record(SHOOTING_KEYS, a.shooting),
          editing: record(EDITING_KEYS, a.editing),
          delivery: record(DELIVERY_KEYS, a.delivery),
          adopt: [...(a.adopt ?? [])],
          why: (a.why ?? []).map((w) => ({ q: w.q as WhyKey, a: w.a ?? '', basis: (w.basis ?? 'guess') as 'seen' | 'guess' })),
        }
      : null,
    sourceScript: m.sourceScript ? { hook: m.sourceScript.hook ?? '', body: m.sourceScript.body ?? '', cta: m.sourceScript.cta ?? '' } : null,
    script: s
      ? { title: s.title, hook: s.hook, body: s.body, cta: s.cta, shots: s.shots, questions: [...s.questions], points: s.points ?? '', mode: (s.mode ?? 'verbatim') as 'verbatim' | 'points' }
      : null,
    plan: planView(m),
    alternatives: (m.alternatives ?? []).map((alt) => ({
      kind: alt.kind as AlternativeKind,
      items: (alt.items ?? []).map((item) => ({ label: item.label ?? '', hook: item.hook ?? '', text: item.text ?? '', cta: item.cta ?? '' })),
      at: alt.at,
    })),
    /** What the customer wrote about things the system could not know. */
    seen: record(SEEN_KEYS, m.seen),
    contentId: m.contentId ? m.contentId.toString() : null,
    createdAt: m.createdAt,
  }
}

/** A line in the list of the customer's modelings. */
export const modelingSummary = (m: ModelingDoc) => {
  const status = isCut(m) ? 'failed' : m.status
  return {
    id: m.id as string,
    status,
    title: m.script?.title || m.topic || m.fileName || m.transcript.slice(0, 60) || 'דוגמנות',
    type: (m.analysis?.type ?? null) as VideoType | null,
    saved: Boolean(m.contentId),
    createdAt: m.createdAt,
  }
}

// ---------- The content card ----------

/** The fields of a content card that a modeling can fill. Each one goes in only when the customer approves it. */
export const CARD_FIELDS = ['title', 'hook', 'script', 'cta', 'notes', 'editNotes', 'scriptMode'] as const
export type CardField = (typeof CARD_FIELDS)[number]

const bullets = (title: string, list: string[] | undefined | null) => (list && list.length > 0 ? `${title}:\n${list.map((line) => `- ${line}`).join('\n')}` : '')

/** What the modeling would write in each field of a card. */
function cardValues(m: ModelingDoc): Record<CardField, string> {
  const s = m.script
  if (!s) throw new AiError(409, 'התסריט עוד לא מוכן.')
  const a = m.analysis
  const p = m.plan
  const notes = [
    `נוצר בדוגמנות סרטון${a?.type && a.visual ? ` (${TYPE_LABELS[a.type as VideoType]} · ${VISUAL_LABELS[a.visual as VisualConcept]})` : ''}.`,
    p?.where && `איפה מצלמים: ${p.where}`,
    p?.opening && `פתיחה ויזואלית: ${p.opening}`,
    bullets('מה להכין', p?.prepare),
    bullets('ציוד', p?.gear),
    bullets('בירולים לצלם', p?.broll),
    !p?.rows?.length && s.shots && `איך לצלם:\n${s.shots}`,
    s.mode === 'points' && s.points && `נקודות כלליות:\n${s.points}`,
    bullets('להשלים לפני הצילום', s.questions),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 2000)
  const perPart = (p?.rows ?? []).filter((row) => row.screen || row.edit).map((row) => `- ${[row.time, row.screen && `טקסט על המסך: ${row.screen}`, row.edit && `עריכה: ${row.edit}`].filter(Boolean).join(' · ')}`)
  const editNotes = [p?.editor && `הנחיות לעורך: ${p.editor}`, bullets('משפטים להדגשה', p?.emphasize), bullets('איפה לעצור', p?.pauses), perPart.length > 0 && `לפי חלקים:\n${perPart.join('\n')}`]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 2000)
  return { title: s.title.trim().slice(0, 120), hook: s.hook.trim(), script: s.body.trim(), cta: s.cta.trim(), notes, editNotes, scriptMode: s.mode === 'points' ? 'points' : 'verbatim' }
}

const linkedCard = (m: ModelingDoc) => (m.contentId ? ContentItem.findOne({ _id: m.contentId, customerId: m.customerId }) : null)

/** What "fill the card" would change: each field as it is on the card now, and as the modeling would write it. */
export async function cardPreview(m: ModelingDoc) {
  if (m.status !== 'ready' || !m.script) throw new AiError(409, 'התסריט עוד לא מוכן.')
  const after = cardValues(m)
  const card = await linkedCard(m)
  return {
    linked: Boolean(card),
    cardTitle: card?.title ?? '',
    rows: CARD_FIELDS.map((field) => ({ field, before: card ? String(card.get(field) ?? '') : '', after: after[field] })),
  }
}

/** A type or a visual concept of the method library with exactly this name (else the card says it only in its notes). */
async function libraryId(kind: 'videoType' | 'visualConcept', title: string): Promise<Types.ObjectId | null> {
  const item = await MethodItem.findOne({ kind, title, published: true }, { _id: 1 })
  return item ? (item._id as Types.ObjectId) : null
}

/**
 * Fills the content card from the modeling. A card that exists gets only the fields the customer approved, and its
 * script and hook as they were are kept as a version first, so nothing the customer wrote is lost. With no card, a
 * new one is made in the "script" column.
 */
export async function fillCard(m: ModelingDoc, fields: readonly CardField[] | null): Promise<ReturnType<typeof toContentItemView>> {
  if (m.status !== 'ready' || !m.script) throw new AiError(409, 'התסריט עוד לא מוכן.')
  const values = cardValues(m)
  const card = await linkedCard(m)
  if (card) {
    const chosen = (fields ?? []).filter((field) => values[field] !== String(card.get(field) ?? ''))
    if (!fields || fields.length === 0) throw new AiError(400, 'בחרו מה לעדכן בכרטיס.')
    if (chosen.includes('title') && !values.title) throw new AiError(400, 'כתבו כותרת לסרטון.')
    if ((chosen.includes('script') || chosen.includes('hook')) && (card.script.trim() || card.hook.trim())) {
      card.scriptVersions.push({ label: 'לפני מילוי מהדוגמנות', templateId: card.templateId, parts: card.parts, script: card.script, hook: card.hook })
      while (card.scriptVersions.length > MAX_SCRIPT_VERSIONS) card.scriptVersions.shift()
    }
    for (const field of chosen) card.set(field, values[field])
    await card.save()
    return toContentItemView(card)
  }
  if (!values.title) throw new AiError(400, 'כתבו כותרת לסרטון.')
  if ((await ContentItem.countDocuments({ customerId: m.customerId })) >= MAX_CONTENT_ITEMS) throw new AiError(409, 'לוח התוכן מלא. מחקו כמה פריטים ישנים ונסו שוב.')
  const wanted = new Set<CardField>(fields && fields.length > 0 ? fields : CARD_FIELDS)
  const a = m.analysis
  const [videoTypeId, visualId, first] = await Promise.all([
    a?.type ? libraryId('videoType', TYPE_LABELS[a.type as VideoType]) : null,
    a?.visual ? libraryId('visualConcept', VISUAL_LABELS[a.visual as VisualConcept]) : null,
    ContentItem.findOne({ customerId: m.customerId, stage: 'script' }, { rank: 1 }).sort({ rank: 1 }),
  ])
  const filled = Object.fromEntries(CARD_FIELDS.filter((field) => field !== 'title' && wanted.has(field)).map((field) => [field, values[field]]))
  const item = await ContentItem.create({
    ...filled,
    title: values.title,
    customerId: m.customerId,
    stage: 'script',
    format: 'reel',
    source: { kind: 'model', label: `דוגמנות סרטון: ${(m.fileName || a?.hooks?.verbal?.text || a?.hook?.text || m.topic || 'סרטון השראה').trim()}`.slice(0, 120) },
    videoTypeId,
    visualId,
    rank: (first?.rank ?? 0) - 1,
  })
  m.contentId = item._id
  await m.save()
  return toContentItemView(item)
}
