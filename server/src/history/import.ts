import { z } from 'zod'
import { aiJson, aiText } from '../ai/claude.ts'
import { kindOf, officeText } from '../ai/files.ts'
import { HISTORY_KINDS, MAX_HISTORY_TEXT, type HistoryKind } from '../models/HistoryItem.ts'

// The import of a customer's old history (PDF task 70): read the text of a file or a Google Docs link, and split
// a long text into items (one meeting, one feedback, one decision ...), each with its day. Nothing is saved here:
// the team checks the items first (routes/admin/history.ts).

export class ImportError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** The longest text that one split takes (about 60 pages). */
export const MAX_IMPORT_TEXT = 150_000
const MAX_ITEMS = 200

const normalize = (text: string) =>
  text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()

// ---------- Reading ----------

/** The text of a file: text files and Word, PowerPoint and Excel are read here; a PDF is read by the AI. */
export async function fileText(data: Buffer, name: string, contentType: string): Promise<string> {
  const kind = kindOf({ name, contentType })
  let text = ''
  if (kind === 'text') text = new TextDecoder('utf-8').decode(data)
  else if (kind === 'office') {
    try {
      text = officeText(new Uint8Array(data), name)
    } catch {
      throw new ImportError(422, `לא הצלחנו לפתוח את הקובץ ${name}. שמרו אותו שוב ב-Word ונסו שוב.`)
    }
  } else if (kind === 'pdf') {
    text = await aiText({
      system:
        'You copy the text of a PDF document exactly as it is written, in its own language (usually Hebrew). Keep every date, heading, list and line break. Do not summarize, translate, explain or add anything. Tables: one row per line, cells separated by " | ". If the PDF has no readable text, answer only: NO_TEXT',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data.toString('base64') } },
            { type: 'text', text: 'Copy all the text of this document.' },
          ],
        },
      ],
      effort: 'low',
      maxTokens: 16000,
    })
    if (text.trim() === 'NO_TEXT') text = ''
  } else {
    throw new ImportError(415, `אי אפשר לקרוא טקסט מהקובץ ${name}. כאן מעלים Word, PDF או טקסט. תמונות וקבצים אחרים מוסיפים ב"מסמכי העסק".`)
  }
  text = normalize(text)
  if (!text) throw new ImportError(422, `לא מצאנו טקסט בקובץ ${name}.`)
  return text
}

const GOOGLE = /^https:\/\/docs\.google\.com\/(document|spreadsheets)\/d\/([A-Za-z0-9_-]{20,100})(?:\/[^?#]*)?(?:[?#].*)?$/

/**
 * The text of a Google Docs document (or the first sheet of a Google Sheets file) that is shared by link.
 * The address is built here from the document id only, so the server fetches nothing but Google's export.
 */
export async function googleDocText(link: string): Promise<{ name: string; text: string }> {
  const match = GOOGLE.exec(link.trim())
  if (!match) throw new ImportError(400, 'זה לא נראה כמו קישור ל-Google Docs. העתיקו את הקישור מהדפדפן, כשהמסמך פתוח.')
  const [, type, id] = match
  const gid = type === 'spreadsheets' ? /[#?&]gid=(\d{1,12})/.exec(link)?.[1] : undefined
  const url =
    type === 'document'
      ? `https://docs.google.com/document/d/${id}/export?format=txt`
      : `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`
  let response: Response
  try {
    response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
  } catch {
    throw new ImportError(502, 'לא הצלחנו להגיע ל-Google Docs. נסו שוב בעוד רגע.')
  }
  const contentType = response.headers.get('content-type') ?? ''
  const notShared = 'המסמך לא פתוח בקישור. ב-Google Docs: שיתוף ← "כל מי שיש לו את הקישור" (צפייה), או העתיקו את הטקסט והדביקו אותו כאן.'
  if (response.status === 401 || response.status === 403 || response.status === 404 || contentType.includes('text/html')) {
    throw new ImportError(422, notShared)
  }
  if (!response.ok) throw new ImportError(502, 'Google Docs לא החזיר את המסמך. נסו שוב בעוד רגע.')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > 5 * 1024 * 1024) throw new ImportError(413, 'המסמך גדול מדי. חלקו אותו לכמה מסמכים.')
  const text = normalize(new TextDecoder('utf-8').decode(bytes))
  if (!text) throw new ImportError(422, 'המסמך ריק.')
  // The file name of the export holds the title of the document.
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  let name = ''
  try {
    name = encoded ? decodeURIComponent(encoded) : ''
  } catch {
    name = ''
  }
  name = name.replace(/\.(txt|csv)$/i, '').trim() || (type === 'document' ? 'מסמך Google Docs' : 'גיליון Google Sheets')
  return { name: name.slice(0, 120), text }
}

// ---------- Days ----------

const MONTHS: Record<string, number> = {
  ינואר: 1,
  פברואר: 2,
  מרץ: 3,
  מרס: 3,
  אפריל: 4,
  מאי: 5,
  יוני: 6,
  יולי: 7,
  אוגוסט: 8,
  ספטמבר: 9,
  אוקטובר: 10,
  נובמבר: 11,
  דצמבר: 12,
}

/** YYYY-MM-DD when the numbers make a real day between 2015 and next year, else ''. */
function dayOf(year: number, month: number, day: number): string {
  const y = year < 100 ? 2000 + year : year
  const thisYear = new Date().getUTCFullYear()
  if (y < 2015 || y > thisYear + 1 || month < 1 || month > 12 || day < 1 || day > 31) return ''
  const date = new Date(Date.UTC(y, month - 1, day, 12))
  if (date.getUTCMonth() !== month - 1) return ''
  return date.toISOString().slice(0, 10)
}

/**
 * The day at the start of a line, in the ways Israelis write it: 12/3/2025, 12.03.25, [12/03/2025, 10:15],
 * 2025-03-12, 12 במרץ 2025. Day before month. '' when the line does not start with a day.
 */
export function lineDay(line: string): string {
  const head = line
    .trim()
    .replace(/^[[(\-–•*#>\s]+/, '')
    .replace(/^(תאריך|פגישה|סיכום|יום [א-ו]'?)\s*[:\-–,]?\s*/, '')
    .slice(0, 40)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(head)
  if (m) return dayOf(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/.exec(head)
  if (m) return dayOf(Number(m[3]), Number(m[2]), Number(m[1]))
  m = /^(\d{1,2})\s+ב?(ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר),?\s+(\d{4})/.exec(head)
  if (m) return dayOf(Number(m[3]), MONTHS[m[2]!]!, Number(m[1]))
  return ''
}

/** The first day that the text names anywhere (for an item without a day line). */
function firstDayIn(text: string): string {
  for (const line of text.split('\n').slice(0, 8)) {
    const day = lineDay(line)
    if (day) return day
  }
  return ''
}

// ---------- Items ----------

export type DraftItem = { kind: HistoryKind; day: string; title: string; text: string }

/** A first guess of the kind, from the words at the start of the item. */
export function guessKind(text: string): HistoryKind {
  const head = text.slice(0, 300)
  if (/פגישה|פגישת|שיחת ליווי|שיחת זום|זום|zoom|סיכום שיחה|נפגשנו/i.test(head)) return 'meeting'
  if (/פידבק|משוב|הערות על|בדיקת|בדקנו את/.test(head)) return 'feedback'
  if (/החלטנו|החלטה|החלטות|סיכמנו|הוחלט/.test(head)) return 'decision'
  if (/הכנסות|הכנסה|מכירות|לקוחות חדשים|לידים|₪|ש"ח|שקל|התקדמות|הגיע ל|הגיעה ל/.test(head)) return 'progress'
  return 'note'
}

const KIND_TITLE: Record<HistoryKind, string> = {
  meeting: 'סיכום פגישה',
  feedback: 'משוב',
  decision: 'החלטה',
  progress: 'עדכון התקדמות',
  note: 'הערה',
}

/** A short title: the first line without its day, or the kind. */
function titleOf(text: string, kind: HistoryKind): string {
  const first = (text.split('\n').find((line) => line.trim()) ?? '')
    .replace(/^[[(\-–•*#>\s]+/, '')
    .replace(/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s*(\d{1,2}:\d{2}(:\d{2})?\]?)?\s*[-–:]?\s*/, '')
    .replace(/^\d{4}-\d{1,2}-\d{1,2}\s*[-–:]?\s*/, '')
    .trim()
  const words = first.split(/\s+/).filter(Boolean).slice(0, 9).join(' ')
  return (words.length >= 4 ? words : KIND_TITLE[kind]).slice(0, 120)
}

/** Cuts an item that is longer than an item may be into parts, at line ends. */
function bounded(item: DraftItem): DraftItem[] {
  if (item.text.length <= MAX_HISTORY_TEXT) return [item]
  const parts: string[] = []
  let current = ''
  for (const line of item.text.split('\n')) {
    if (current && current.length + line.length + 1 > MAX_HISTORY_TEXT) {
      parts.push(current)
      current = ''
    }
    current = current ? `${current}\n${line}` : line.slice(0, MAX_HISTORY_TEXT)
  }
  if (current) parts.push(current)
  return parts.map((text, i) => ({ ...item, text, title: i === 0 ? item.title : `${item.title} (${i + 1})`.slice(0, 120) }))
}

/** A lone short line without a day (the heading of a document) is not an item: it joins the item after it. */
function joinHeadings(items: DraftItem[]): DraftItem[] {
  const out: DraftItem[] = []
  let heading = ''
  items.forEach((item, i) => {
    const text = heading ? `${heading}\n${item.text}` : item.text
    heading = ''
    if (i < items.length - 1 && !item.day && !text.includes('\n') && text.length <= 80) heading = text
    else out.push({ ...item, text })
  })
  return out
}

function finish(items: DraftItem[]): DraftItem[] {
  return joinHeadings(items.map((item) => ({ ...item, text: item.text.trim() })).filter((item) => item.text))
    .flatMap(bounded)
    .slice(0, MAX_ITEMS)
}

/** One item for the whole text. */
function asOne(text: string): DraftItem[] {
  const kind = guessKind(text)
  return finish([{ kind, day: firstDayIn(text), title: titleOf(text, kind), text }])
}

/**
 * Splits by the days in the text, without the AI: a line that starts with a new day starts a new item. Lines with the
 * same day stay together (a WhatsApp chat becomes one item a day). A "--- file name ---" line starts a new item.
 */
function byDays(text: string): DraftItem[] {
  const items: { day: string; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const marker = /^---\s.+\s---$/.test(line.trim())
    const day = marker ? '' : lineDay(line)
    const current = items[items.length - 1]
    if (!current || marker || (day && day !== current.day)) items.push({ day, lines: marker ? [] : [line] })
    else current.lines.push(line)
  }
  return finish(
    items.map(({ day, lines }) => {
      const body = lines.join('\n').trim()
      const kind = guessKind(body)
      return { kind, day: day || firstDayIn(body), title: titleOf(body, kind), text: body }
    }),
  )
}

const aiSplitSchema = z.object({
  items: z
    .array(
      z.object({
        line: z.number().describe('The number of the line where this item starts.'),
        kind: z.enum(HISTORY_KINDS).describe('meeting = a summary of a meeting or a call; feedback = feedback on the work; decision = what was decided; progress = numbers or results of the business; note = anything else.'),
        date: z.string().describe('The day of the item as YYYY-MM-DD, from the text (Israeli dates are day/month/year). An empty string when the text gives no day for it.'),
        title: z.string().describe('A short Hebrew title, up to 8 words, that says what the item is about.'),
      }),
    )
    .describe('The items in the order of the text. The first item starts at the first line that has text.'),
})

const SPLIT_SYSTEM = `You prepare the old coaching history of one participant of a business-coaching program (Hebrew) for the participant's file.
The text is old meeting summaries, feedback, decisions, business results and notes, pasted from documents or chats. Its lines are numbered ("12| ...").
Split it into items and return where each item starts. One item is one meeting summary, one feedback, one decision, one progress update, or one note.
- Keep together the lines of the same meeting or the same day, and never split inside a list or a paragraph.
- A line "--- name ---" is the start of a new file: it always starts a new item.
- In a chat export (many short dated messages), make one item per day or per subject, not one per message.
- Use only the days written in the text. Never invent a day. Today is {today}.
- Do not copy or rewrite the text: you return only the start lines, the kind, the day and a title.`

async function byAi(text: string): Promise<DraftItem[]> {
  const lines = text.split('\n')
  const numbered = lines.flatMap((line, i) => (line.trim() ? [`${i + 1}| ${line}`] : [])).join('\n')
  const out = await aiJson({
    schema: aiSplitSchema,
    system: SPLIT_SYSTEM.replace('{today}', new Date().toISOString().slice(0, 10)),
    messages: [{ role: 'user', content: numbered }],
    effort: 'low',
    maxTokens: 12_000,
  })
  // The AI gives the start lines; the server cuts the text, so every word stays as it was written.
  const starts = [...new Map(out.items.map((item) => [Math.round(item.line), item])).values()]
    .filter((item) => item.line >= 1 && item.line <= lines.length)
    .sort((a, b) => a.line - b.line)
  if (starts.length === 0) return asOne(text)
  return finish(
    starts.map((item, i) => {
      // Lines before the first start (a heading) belong to the first item.
      const from = i === 0 ? 0 : Math.round(item.line) - 1
      const to = i + 1 < starts.length ? Math.round(starts[i + 1]!.line) - 1 : lines.length
      const body = lines
        .slice(from, to)
        .filter((line) => !/^---\s.+\s---$/.test(line.trim()))
        .join('\n')
      const day = /^\d{4}-\d{2}-\d{2}$/.test(item.date) && dayOf(Number(item.date.slice(0, 4)), Number(item.date.slice(5, 7)), Number(item.date.slice(8, 10))) ? item.date : ''
      return { kind: item.kind, day: day || firstDayIn(body), title: item.title.trim().slice(0, 120) || titleOf(body, item.kind), text: body }
    }),
  )
}

export const SPLIT_MODES = ['ai', 'days', 'one'] as const
export type SplitMode = (typeof SPLIT_MODES)[number]

export async function splitHistory(raw: string, mode: SplitMode): Promise<DraftItem[]> {
  const text = normalize(raw)
  if (!text) return []
  if (mode === 'one') return asOne(text)
  if (mode === 'days') return byDays(text)
  return byAi(text)
}
