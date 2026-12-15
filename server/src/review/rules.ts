import { isValidObjectId } from 'mongoose'
import { Plan } from '../models/Plan.ts'
import { ApprovedExample, INSTRUCTION_KEYS, ReviewInstruction, type InstructionFields, type InstructionKey, type ReviewInstructionDoc } from './models.ts'

// The review instructions of a lesson, for the examiner and for the draft of the coach's check. Only an approved
// version is read, never a draft. They go in at run time next to the lesson's standard (ai/knowledge.ts,
// standardOfTask), like the lesson's method: the examiner's own prompt and its release gate do not change.

/** The field names as the team sees them, and as the AI reads them. */
export const INSTRUCTION_FIELDS: Record<InstructionKey, { he: string; hint: string; en: string }> = {
  goal: { he: 'המטרה האמיתית של השיעור', hint: 'מה העסק של הלקוח מרוויח מהעבודה הזו', en: 'The real goal of the lesson' },
  understand: { he: 'מה הלקוח צריך להבין', hint: 'ההבנה שבלעדיה העבודה לא עוזרת', en: 'What the participant must understand' },
  minimum: { he: 'התוצר המינימלי כדי להתקדם', hint: 'מה חייב להיות בעבודה כדי לעבור לשלב הבא', en: 'The minimum product to move on' },
  substantive: { he: 'מה נחשב תיקון מהותי', hint: 'מה עוצר את האישור', en: 'What is a substantive fix (blocks approval)' },
  recommendOnly: { he: 'מה רק המלצה', hint: 'מה משפר אבל לא עוצר', en: 'What is a recommendation only (does not block)' },
  imperfect: { he: 'מתי לאשר תשובה לא מושלמת', hint: 'למשל: לא מעכבים על ניסוח בלבד', en: 'When to approve an imperfect answer' },
  earlier: { he: 'אילו נתונים משיעורים קודמים לבדוק', hint: 'למשל: האווטאר העדכני, החסמים מהמחקר', en: 'Which data from earlier lessons to check against' },
  examples: { he: 'דוגמאות לתשובה טובה ולפידבק נכון', hint: 'תשובה טובה, ופידבק שהייתם שולחים עליה', en: 'Examples of a good answer and of the right feedback' },
}

export const emptyFields = (): InstructionFields => Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, ''])) as InstructionFields

export function fieldsOf(value: unknown): InstructionFields {
  const source = (value ?? {}) as Partial<Record<InstructionKey, unknown>>
  return Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, typeof source[k] === 'string' ? (source[k] as string) : ''])) as InstructionFields
}

export const hasText = (fields: InstructionFields) => INSTRUCTION_KEYS.some((k) => fields[k].trim())
const sameFields = (a: InstructionFields, b: InstructionFields) => INSTRUCTION_KEYS.every((k) => a[k].trim() === b[k].trim())

export type InstructionStatus = 'none' | 'draft' | 'approved' | 'changed'

/** none = nothing written; draft = only a draft; approved = the draft is the approved version; changed = approved, and the draft has changes. */
export function statusOf(doc: ReviewInstructionDoc | null): InstructionStatus {
  if (!doc) return 'none'
  const draft = fieldsOf(doc.draft)
  if (!doc.approved) return hasText(draft) ? 'draft' : 'none'
  return sameFields(draft, fieldsOf(doc.approved.fields)) ? 'approved' : 'changed'
}

export function toInstructionView(doc: ReviewInstructionDoc | null) {
  return {
    status: statusOf(doc),
    draft: doc ? fieldsOf(doc.draft) : emptyFields(),
    draftBy: doc?.draftBy ?? '',
    draftSource: doc?.draftSource ?? 'team',
    draftAt: doc?.draftAt ?? null,
    approved: doc?.approved ? { fields: fieldsOf(doc.approved.fields), version: doc.approved.version ?? 1, by: doc.approved.by ?? '', at: doc.approved.at ?? null } : null,
    history: (doc?.history ?? []).map((h) => ({ version: h.version ?? 0, by: h.by ?? '', at: h.at ?? null })).reverse(),
  }
}

/** The instructions of a lesson: its own, else those of the same lesson in another copy of the plan (by title). */
export async function instructionOf(taskId: string, title = ''): Promise<ReviewInstructionDoc | null> {
  if (!isValidObjectId(taskId)) return null
  const own = await ReviewInstruction.findOne({ taskId })
  if (own || !title) return own
  return ReviewInstruction.findOne({ title, approved: { $ne: null } }).sort({ updatedAt: -1 })
}

/** The newest approved examples of a lesson (few: they go into every check of it). */
export const EXAMPLES_IN_PROMPT = 4

async function examplesOf(taskId: string, title: string) {
  const own = await ApprovedExample.find({ taskId, enabled: true }).sort({ createdAt: -1 }).limit(EXAMPLES_IN_PROMPT)
  if (own.length || !title) return own
  return ApprovedExample.find({ title, enabled: true }).sort({ createdAt: -1 }).limit(EXAMPLES_IN_PROMPT)
}

const FRESH_MS = 60_000
const cache = new Map<string, { at: number; text: string }>()

/** Call after instructions or examples change. */
export function forgetReviewRules(): void {
  cache.clear()
}

/**
 * The approved review instructions and the approved examples of one lesson, as text for the examiner and the draft
 * ('' = none approved). Never a draft.
 */
export async function reviewRulesText(taskId: string): Promise<string> {
  if (!isValidObjectId(taskId)) return ''
  const key = taskId
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.text
  // Copies of a plan hold the same lesson under other ids: they share the instructions by the lesson's title.
  const plan = await Plan.findOne({ 'chapters.tasks._id': taskId })
  const title = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)?.title ?? ''
  const [doc, examples] = await Promise.all([instructionOf(taskId, title), examplesOf(taskId, title)])
  const parts: string[] = []
  const approved = doc?.approved ? fieldsOf(doc.approved.fields) : null
  if (approved && hasText(approved)) {
    parts.push(
      `# How Yarin and Oran check this lesson (approved review instructions, version ${doc!.approved!.version ?? 1})\nThey decide what blocks approval and what is a recommendation only. When they differ from your general habits, they win.\n${INSTRUCTION_KEYS.filter((k) => approved[k].trim())
        .map((k) => `## ${INSTRUCTION_FIELDS[k].en}\n${approved[k].trim()}`)
        .join('\n\n')}`,
    )
  }
  if (examples.length) {
    parts.push(
      `# Feedback that Yarin or Oran corrected and approved for this lesson (write like the "approved" part)\n${examples
        .map(
          (e) =>
            `<approved_example${e.fieldLabel ? ` question="${e.fieldLabel.replace(/"/g, "'")}"` : ''}>\n${e.answer ? `<answer_excerpt>${e.answer.slice(0, 800)}</answer_excerpt>\n` : ''}${e.examiner ? `<examiner_wrote>${e.examiner.slice(0, 800)}</examiner_wrote>\n` : ''}<approved>${e.corrected.slice(0, 1200)}</approved>\n</approved_example>`,
        )
        .join('\n')}`,
    )
  }
  const text = parts.join('\n\n')
  cache.set(key, { at: Date.now(), text })
  return text
}
