import { z } from 'zod'
import { aiJson, AiError } from './ai/claude.ts'
import { businessFile } from './ai/businessFile.ts'
import { readSpeech } from './ai/media.ts'
import { israelDay } from './game/crm.ts'
import { AdiMeeting } from './models/Adi.ts'
import { Customer } from './models/Customer.ts'
import { FollowTask } from './models/FollowTask.ts'
import { MeetingDraft, type MeetingDraftDoc } from './models/MeetingDraft.ts'
import { deleteObject, signedUrl } from './storage.ts'

// A meeting summary from a transcript or a recording (PDF task 48: "יצירת סיכום פגישה באמצעות AI — העלאת תמלול
// או הקלטה בהסכמה ויצירת סיכום לאישור המלווה"). The recording is written down on this server, the AI fills
// Yarin's six fields, and the mentor checks, changes and saves them in the summary form.

/** The longest transcript the AI reads (about two hours of talk). */
export const MAX_TRANSCRIPT = 200_000
/** A job that did not finish in this time was cut (for example by a restart). */
const STALE_MS = 45 * 60_000

const WITH_NAME = { yarin: 'Yarin (ירין)', oren: 'Oran (אורן)', both: 'Yarin and Oran (ירין ואורן)' } as const
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const weekday = (day: string) => DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]!

const draftSchema = z.object({
  workedOn: z
    .string()
    .describe('"על מה עבדנו": 2-5 short Hebrew lines, each starting with "- ", the topics of the meeting in order, with the concrete things looked at (a post, a price, a sales script, a number).'),
  decisions: z.string().describe('"מה החלטנו": what was really agreed, each decision on its own line starting with "- ". Empty when nothing was decided.'),
  problem: z.string().describe('"הבעיה המרכזית": the one main problem of the business that came up, 1-2 Hebrew sentences. Empty when none came up.'),
  tasks: z
    .array(z.string())
    .describe('"המשימות שקיבל": 0-8 tasks the participant took on in the meeting, each concrete and checkable, in Hebrew, starting with an infinitive verb (לפרסם…, לשלוח…, להתקשר…). Only tasks that were said.'),
  due: z.string().describe('The due date of the tasks as YYYY-MM-DD, only when a date or a time span was said ("עד יום חמישי", "בשבוע הבא"); count from the meeting date. Else an empty string.'),
  goal: z.string().describe('"המטרה עד הפגישה הבאה": one measurable goal in Hebrew, with a number when one was said. Empty when none was set.'),
  personal: z
    .string()
    .describe('"דגשים אישיים ומנטליים": how the participant felt and what helps them (fears, confidence, load, what motivates them), 1-3 factual and respectful Hebrew lines. Empty when nothing came up.'),
  nextMeeting: z.string().describe('When the next meeting was set, in short Hebrew words as said in the meeting (for example "יום שלישי הבא ב-10:00"). Empty when it was not set.'),
  check: z
    .array(z.string())
    .describe('0-4 short Hebrew notes for the mentor: what the transcript did not make clear (a number that was heard badly, a task without a date, two voices that were hard to tell apart). Empty when all is clear.'),
})
export type DraftFields = z.infer<typeof draftSchema>

const DRAFT_SYSTEM = `You write the summary of a one-on-one coaching meeting of Skill Organic (סקיל אורגני), the six-month program in which Yarin and Oran grow small Israeli service businesses. Yarin teaches marketing and content; Oran teaches sales. You get the transcript of the meeting; the mentor will read your summary, correct it and save it.

The summary has Yarin's fields. The participant sees "על מה עבדנו", "מה החלטנו", the tasks and the goal (when the mentor shares the summary); "הבעיה המרכזית" and "דגשים אישיים ומנטליים" stay with the team and with Adi, the program's assistant, who follows the tasks with the participant.

How to write:
- Hebrew, short lines, everyday words. No titles, no greetings, no emojis.
- Use only what was said in the meeting. Never invent results, numbers, tasks or feelings. When something is not clear, write it in "check" and leave it out of the fields.
- The transcript comes from speech recognition and has errors. Fix a word when the context makes it clear; never guess a number, a price or a name.
- In a recording the voices are marked "דובר 1", "דובר 2" by sound only. Tell the mentor and the participant apart by what they say; the mentor asks, explains and gives tasks.
- Tasks are what the participant agreed to do, each one small, concrete and checkable. Do not turn advice into a task unless the participant took it on.
- Write the fields that the participant sees in a neutral, respectful voice, without gendered verbs where you can (use infinitives: "לפרסם", "לשלוח").
- "דגשים אישיים ומנטליים" helps the team and Adi choose the tone: what worries the participant, what gives them confidence. Write it with respect, never as a diagnosis.
- The participant's open tasks are listed with the facts. Do not add a task that is already open; when the meeting changed an open task, write that in "check".`

// The mentor's own spoken feedback (PDF task 44: "פידבק באמצעות הקלטה קולית — הקלטת פידבק והמרתו למשימות וסיכום
// מסודר"). One voice, said freely after a meeting or after the mentor looked at the participant's work.
const FEEDBACK_SYSTEM = `You turn a mentor's spoken feedback into the summary form of Skill Organic (סקיל אורגני), the six-month program in which Yarin and Oran grow small Israeli service businesses. Yarin teaches marketing and content; Oran teaches sales. After a meeting, or after looking at the participant's work, the mentor talked freely into the microphone about the participant. You get what they said; the mentor will read your draft, correct it and save it.

The summary has Yarin's fields. The participant sees "על מה עבדנו", "מה החלטנו", the tasks and the goal (when the mentor shares the summary); "הבעיה המרכזית" and "דגשים אישיים ומנטליים" stay with the team and with Adi, the program's assistant, who follows the tasks with the participant.

How to write:
- Hebrew, short lines, everyday words. No titles, no greetings, no emojis.
- There is one voice: the mentor's. They talk about the participant in the third person, jump between topics and repeat themselves. Put each thing they said in its field, once.
- "על מה עבדנו": what the mentor says was worked on or looked at. "מה החלטנו": what the mentor decided, or asks the participant to change.
- Tasks: every concrete action that the mentor says the participant must do is a task, each one small, concrete and checkable. Keep the mentor's own content (numbers, names, examples, wording they want); do not add advice they did not give.
- Use only what the mentor said. Never invent results, numbers, tasks or feelings. When something is not clear, write it in "check" and leave it out of the fields.
- The text comes from speech recognition and has errors. Fix a word when the context makes it clear; never guess a number, a price or a name.
- Write the fields that the participant sees in a neutral, respectful voice, without gendered verbs where you can (use infinitives: "לפרסם", "לשלוח").
- "דגשים אישיים ומנטליים": what the mentor said about how the participant feels and what helps them. Write it with respect, never as a diagnosis.
- The participant's open tasks are listed with the facts. Do not add a task that is already open; when the mentor changed an open task, write that in "check".`

/** The facts around the meeting: who, when, the business, and what the last meeting set. */
async function context(d: MeetingDraftDoc): Promise<string> {
  const c = await Customer.findById(d.customerId)
  if (!c) throw new AiError(404, 'הלקוח לא נמצא')
  const [file, last, open] = await Promise.all([
    businessFile(c).catch(() => ''),
    AdiMeeting.findOne({ customerId: c._id, at: { $lt: new Date(`${d.day}T00:00:00Z`) } }).sort({ at: -1 }),
    FollowTask.find({ customerId: c._id, status: { $ne: 'done' } }).select('title').sort({ createdAt: -1 }).limit(30),
  ])
  const who = WITH_NAME[d.with as keyof typeof WITH_NAME] ?? WITH_NAME.yarin
  const lines = [
    `The participant: ${c.name}`,
    d.kind === 'feedback' ? `The feedback: recorded on ${d.day} (${weekday(d.day)}) by ${who}.` : `The meeting: ${d.day} (${weekday(d.day)}), with ${who}.`,
  ]
  if (last) {
    lines.push('', `# The previous meeting (${israelDay(last.at)})`)
    if (last.workedOn) lines.push(`Worked on: ${last.workedOn}`)
    if (last.decisions) lines.push(`Decided: ${last.decisions}`)
    if (last.goal) lines.push(`Goal: ${last.goal}`)
    for (const t of last.tasks) lines.push(`- Task: ${t.text} (${t.doneAt ? 'done' : 'not marked done'})`)
  }
  lines.push('', '# Open tasks of the participant', ...(open.length ? open.map((t) => `- ${t.title}`) : ['(none)']))
  lines.push('', '# The business file', file.slice(0, 8000) || '(empty)')
  return lines.join('\n')
}

/** Keeps only a date the AI could have heard: from the meeting day to two months after it. */
function cleanDue(due: string, day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return ''
  const from = Date.parse(`${day}T00:00:00Z`)
  const at = Date.parse(`${due}T00:00:00Z`)
  return at >= from && at <= from + 62 * 86_400_000 ? due : ''
}

async function writeDraft(d: MeetingDraftDoc): Promise<DraftFields> {
  const facts = await context(d)
  const transcript = d.transcript.slice(0, MAX_TRANSCRIPT)
  const out = await aiJson({
    schema: draftSchema,
    system: d.kind === 'feedback' ? FEEDBACK_SYSTEM : DRAFT_SYSTEM,
    messages: [{ role: 'user', content: `${facts}\n\n# ${d.kind === 'feedback' ? 'What the mentor said' : 'The transcript of the meeting'}\n${transcript}` }],
    effort: 'medium',
    maxTokens: 6000,
  })
  return {
    workedOn: out.workedOn.slice(0, 3000),
    decisions: out.decisions.slice(0, 2000),
    problem: out.problem.slice(0, 2000),
    tasks: out.tasks
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 15)
      .map((t) => t.slice(0, 400)),
    due: cleanDue(out.due.trim(), d.day),
    goal: out.goal.slice(0, 2000),
    personal: out.personal.slice(0, 2000),
    nextMeeting: out.nextMeeting.slice(0, 200),
    check: out.check.slice(0, 5).map((t) => t.slice(0, 300)),
  }
}

const running = new Set<string>()

/** Writes the recording down (when there is one), then asks the AI for the summary. Runs in the background. */
export async function runDraft(id: string): Promise<void> {
  if (running.has(id)) return
  running.add(id)
  const d = await MeetingDraft.findById(id)
  try {
    if (!d) return
    if (d.source === 'recording') {
      d.status = 'listening'
      d.progress = 0
      await d.save()
      let saved = 0
      const reading = await readSpeech(await signedUrl(d.key), (share) => {
        // The progress is saved at most every five seconds.
        if (Date.now() - saved < 5000) return
        saved = Date.now()
        void MeetingDraft.updateOne({ _id: d._id }, { $set: { progress: Math.round(share * 100) / 100 } }).catch(() => undefined)
      })
      d.seconds = reading.seconds
      if (reading.transcript === null) throw new AiError(503, 'זיהוי הדיבור לא זמין עכשיו בשרת. אפשר להדביק תמלול במקום.')
      if (!reading.transcript.trim()) throw new AiError(422, 'לא נשמע דיבור בהקלטה.')
      d.transcript = reading.cut ? `${reading.transcript}\n[ההקלטה נקראה רק עד השעתיים הראשונות]` : reading.transcript
    }
    d.status = 'writing'
    d.progress = 1
    await d.save()
    d.set('draft', await writeDraft(d))
    d.status = 'ready'
    d.error = ''
    await d.save()
  } catch (err) {
    console.warn('Meeting draft failed:', err)
    if (d) {
      d.status = 'failed'
      d.error = err instanceof AiError ? err.message : 'לא הצלחנו לכתוב את הטיוטה. נסו שוב.'
      await d.save().catch(() => undefined)
    }
  } finally {
    running.delete(id)
    // The recording itself is not kept: only what was said, for the draft.
    if (d?.key && d.status !== 'uploading') {
      await deleteObject(d.key).catch(() => undefined)
      await MeetingDraft.updateOne({ _id: d._id }, { $set: { key: '' } }).catch(() => undefined)
    }
  }
}

export function draftView(d: MeetingDraftDoc) {
  // A job that stopped in the middle (a restart) is shown as failed, so the mentor can try again.
  const cut = (d.status === 'listening' || d.status === 'writing') && !running.has(d.id as string) && Date.now() - d.updatedAt.getTime() > STALE_MS
  return {
    id: d.id as string,
    day: d.day,
    with: d.with,
    source: d.source,
    kind: d.kind === 'feedback' ? 'feedback' : 'meeting',
    fileName: d.fileName,
    status: cut ? 'failed' : d.status,
    progress: d.progress,
    seconds: d.seconds,
    error: cut ? 'העבודה נקטעה באמצע. נסו שוב.' : d.error,
    transcript: d.transcript,
    draft: d.draft
      ? {
          workedOn: d.draft.workedOn ?? '',
          decisions: d.draft.decisions ?? '',
          problem: d.draft.problem ?? '',
          tasks: d.draft.tasks ?? [],
          due: d.draft.due ?? '',
          goal: d.draft.goal ?? '',
          personal: d.draft.personal ?? '',
          nextMeeting: d.draft.nextMeeting ?? '',
          check: d.draft.check ?? [],
        }
      : null,
    consentBy: d.consentBy,
    consentAt: d.consentAt,
    createdAt: d.createdAt,
  }
}
