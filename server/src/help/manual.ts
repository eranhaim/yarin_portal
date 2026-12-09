import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { HelpNote, type HelpSide } from '../models/Help.ts'

// The portal manual as a searchable index, for the help assistant.
//
// The manual is server/manual/manual.md: a customer part ("#" 1) and a team part ("#" 2). Each "##" is one
// section: one task in the portal, with numbered steps. A section is the unit we search, read and cite, so an
// answer always has the whole procedure (a fixed-size chunk could cut steps 4-6 away from steps 1-3).
// Answers the team writes in the admin ("HelpNote") join the index as more sections.
//
// Why not vectors (FAISS and the like): the manual is small (tens of sections) and in Hebrew, and the model reads
// whole sections. Lexical search tuned for Hebrew finds the right sections well here, needs no second AI provider
// for embeddings, and costs nothing to rebuild. The model then searches again with its own words when the first
// results are not enough (agentic retrieval). See agent.ts.
//
// The search: BM25 over Hebrew-normalized words, BM25 over character trigrams (catches inflections and typos),
// fused with reciprocal rank fusion, plus a small boost for sections of the screen the person is on.

export type ManualSection = {
  id: string
  part: HelpSide
  title: string
  route: string | null
  keywords: string
  body: string
  fromTeam: boolean
}

const FILE = fileURLToPath(new URL('../../manual/manual.md', import.meta.url))

// ---------- Hebrew text ----------

const NIQQUD = /[֑-ׇ]/g
const FINAL: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }
const PREFIX = new Set(['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ'])

const STOP = new Set(
  (
    'מה איך את של על אני זה זו זאת יש אין לא כן עם אם או כל גם רק כדי אפשר איפה למה מתי כמה מי הוא היא הם הן ' +
    'אנחנו אתם אתן אתה את שלי שלכם שלך שלנו לי לכם לך לנו אותו אותה אותם עוד כבר אבל כי היה היתה יהיה ' +
    'רוצה רוצים צריך צריכה צריכים יכול יכולה יכולים עושים עושה לעשות שם פה כאן הזה הזאת האם ממש בבקשה תודה ' +
    'the a an and or of to in on for is are how what where why can do i my'
  )
    .split(/\s+/)
    .map((w) => normalize(w)),
)

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(NIQQUD, '')
    .replace(/[׳'"״`]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINAL[c] ?? c)
}

/** A light Hebrew stem: up to two one-letter prefixes and a plural or feminine ending. */
function stem(word: string): string {
  let w = word
  for (let i = 0; i < 2 && w.length > 3 && PREFIX.has(w[0]!); i++) w = w.slice(1)
  if (w.length > 4 && /(ים|ות)$/.test(w)) w = w.slice(0, -2)
  else if (w.length > 3 && /[הת]$/.test(w)) w = w.slice(0, -1)
  return w
}

function words(text: string): string[] {
  return normalize(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !STOP.has(w))
}

const terms = (text: string) => words(text).map(stem)

function trigrams(text: string): string[] {
  const out: string[] = []
  for (const w of words(text)) {
    const padded = ` ${w} `
    for (let i = 0; i + 3 <= padded.length; i++) out.push(padded.slice(i, i + 3))
  }
  return out
}

// ---------- BM25 ----------

class Bm25 {
  private docs: Map<string, number>[]
  private lengths: number[]
  private df = new Map<string, number>()
  private avg: number

  constructor(docTerms: string[][]) {
    this.docs = docTerms.map((list) => {
      const tf = new Map<string, number>()
      for (const t of list) tf.set(t, (tf.get(t) ?? 0) + 1)
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1)
      return tf
    })
    this.lengths = docTerms.map((list) => list.length)
    this.avg = this.lengths.reduce((a, b) => a + b, 0) / Math.max(1, this.lengths.length)
  }

  scores(query: string[]): number[] {
    const n = this.docs.length
    const unique = [...new Set(query)]
    return this.docs.map((tf, i) => {
      let score = 0
      for (const q of unique) {
        const f = tf.get(q)
        if (!f) continue
        const df = this.df.get(q) ?? 0
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
        score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (this.lengths[i]! / this.avg)))
      }
      return score
    })
  }
}

// ---------- The index ----------

type Index = { sections: ManualSection[]; byId: Map<string, ManualSection>; words: Bm25; grams: Bm25 }

function parse(markdown: string): ManualSection[] {
  const sections: ManualSection[] = []
  let part: HelpSide | null = null
  let parts = 0
  let current: ManualSection | null = null
  const counters = { customer: 0, admin: 0 }
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
  const close = () => {
    if (current) {
      current.body = current.body.trim()
      sections.push(current)
    }
    current = null
  }
  for (const line of lines) {
    if (/^# /.test(line)) {
      close()
      part = parts++ === 0 ? 'customer' : 'admin'
      continue
    }
    if (/^## /.test(line) && part) {
      close()
      counters[part]++
      current = { id: `${part === 'customer' ? 'c' : 'a'}${counters[part]}`, part, title: line.slice(3).trim(), route: null, keywords: '', body: '', fromTeam: false }
      continue
    }
    if (!current) continue
    const route = /^נתיב:\s*(\S+)/.exec(line)
    if (route && !current.body.trim()) {
      current.route = route[1]!
      continue
    }
    const keys = /^מילות חיפוש:\s*(.*)$/.exec(line)
    if (keys && !current.body.trim()) {
      current.keywords = keys[1]!.trim()
      continue
    }
    current.body += `${line}\n`
  }
  close()
  return sections
}

function build(sections: ManualSection[]): Index {
  // The title counts three times and the search words twice: they say what the section is about.
  const docText = (s: ManualSection) => [s.title, s.title, s.title, s.keywords, s.keywords, s.body].join('\n')
  return {
    sections,
    byId: new Map(sections.map((s) => [s.id, s])),
    words: new Bm25(sections.map((s) => terms(docText(s)))),
    grams: new Bm25(sections.map((s) => trigrams(`${s.title} ${s.keywords} ${s.body}`))),
  }
}

let fileCache: { mtime: number; sections: ManualSection[] } | null = null
let notesCache: { at: number; sections: ManualSection[] } | null = null
let indexCache: { file: ManualSection[]; notes: ManualSection[]; index: Index } | null = null

function fileSections(): ManualSection[] {
  let mtime = 0
  try {
    mtime = statSync(FILE).mtimeMs
  } catch {
    if (!fileCache) console.error('The portal manual is missing:', FILE)
    return fileCache?.sections ?? []
  }
  if (!fileCache || fileCache.mtime !== mtime) fileCache = { mtime, sections: parse(readFileSync(FILE, 'utf8')) }
  return fileCache.sections
}

async function noteSections(): Promise<ManualSection[]> {
  if (notesCache && Date.now() - notesCache.at < 60_000) return notesCache.sections
  const notes = await HelpNote.find().sort({ updatedAt: -1 }).limit(300)
  const sections = notes.map((n) => ({
    id: `n${n.id as string}`,
    part: n.side as HelpSide,
    title: n.title,
    route: n.route || null,
    keywords: n.keywords ?? '',
    body: n.body,
    fromTeam: true,
  }))
  notesCache = { at: Date.now(), sections }
  return sections
}

/** Call after a team answer is added, changed or removed. */
export function forgetHelpNotes(): void {
  notesCache = null
}

async function index(): Promise<Index> {
  const file = fileSections()
  const notes = await noteSections()
  if (!indexCache || indexCache.file !== file || indexCache.notes !== notes) {
    indexCache = { file, notes, index: build([...file, ...notes]) }
  }
  return indexCache.index
}

/** The customer sees the customer part only; the team sees both parts. */
const visible = (section: ManualSection, side: HelpSide) => side === 'admin' || section.part === 'customer'

/** Does the section belong to the screen at this path? */
function onScreen(route: string | null, path: string): boolean {
  if (!route || !path) return false
  if (route === '/' || route === '/map') return path === route
  return path === route || path.startsWith(`${route}/`)
}

export type SearchHit = { section: ManualSection; score: number }

export async function searchManual(query: string, options: { side: HelpSide; path?: string; limit?: number }): Promise<SearchHit[]> {
  const idx = await index()
  const wordScores = idx.words.scores(terms(query))
  const gramScores = idx.grams.scores(trigrams(query))
  const rank = (scores: number[]) =>
    scores
      .map((score, i) => ({ i, score }))
      .filter((x) => x.score > 0 && visible(idx.sections[x.i]!, options.side))
      .sort((a, b) => b.score - a.score)
  const fused = new Map<number, number>()
  const k = 60
  rank(wordScores).forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 1 / (k + r + 1)))
  // Trigrams find inflections and typos, but they are noisier: they count a little less.
  rank(gramScores).forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 0.8 / (k + r + 1)))
  // A section must match at least one real word, or a strong share of the trigrams; otherwise it is noise.
  const maxGram = Math.max(0, ...gramScores)
  const hits: SearchHit[] = []
  for (const [i, score] of fused) {
    const section = idx.sections[i]!
    if (wordScores[i]! <= 0 && gramScores[i]! < maxGram * 0.6) continue
    const here = options.path && onScreen(section.route, options.path) ? 0.3 / (k + 1) : 0
    hits.push({ section, score: score + here })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 5)
}

export async function manualSections(side: HelpSide): Promise<ManualSection[]> {
  return (await index()).sections.filter((s) => visible(s, side))
}

/** The table of contents for the model: one line per section. */
export async function manualToc(side: HelpSide): Promise<string> {
  const sections = await manualSections(side)
  const line = (s: ManualSection) => `${s.id} | ${s.title}${s.route ? ` | ${s.route}` : ''}`
  const customer = sections.filter((s) => s.part === 'customer').map(line)
  const admin = sections.filter((s) => s.part === 'admin').map(line)
  return [
    '== Customer guide (what participants see) ==',
    ...customer,
    ...(admin.length ? ['', '== Team guide (the admin panel) ==', ...admin] : []),
  ].join('\n')
}

export const sectionText = (s: ManualSection) =>
  `[${s.id}] ${s.title}${s.fromTeam ? ' (answer written by the team)' : ''}${s.route ? `\nScreen: ${s.route}` : ''}\n\n${s.body}`

export async function readSections(ids: string[], side: HelpSide): Promise<ManualSection[]> {
  const idx = await index()
  return [...new Set(ids)].flatMap((id) => {
    const s = idx.byId.get(id.trim())
    return s && visible(s, side) ? [s] : []
  })
}
