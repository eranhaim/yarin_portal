import { aiAgent, aiWorks, AiError, type AiMessage, type AiTool } from '../ai/claude.ts'
import type { HelpSide } from '../models/Help.ts'
import { manualToc, readSections, searchManual, sectionText, type ManualSection } from './manual.ts'

// The help assistant: answers "how do I…" questions about the portal, step by step, only from the manual.
//
// The flow (agentic retrieval):
//   1. We search the manual with the question (and the screen the person is on) and attach the best sections.
//   2. The model has the table of contents and two tools: search_manual (other words) and read_sections (by id).
//      It reads more only when the attached sections are not enough: at most 3 rounds.
//   3. It answers in Hebrew with numbered steps and the exact button names, and lists the sections it used.
// When the AI is off or busy, the person still gets the most related sections of the manual.

export type HelpTurn = { role: 'user' | 'assistant'; text: string }
export type HelpSource = { id: string; title: string; route: string | null }
export type HelpAnswer = { answer: string; sources: HelpSource[]; found: boolean; ai: boolean }

const source = (s: ManualSection): HelpSource => ({ id: s.id, title: s.title, route: s.route })

function rules(side: HelpSide): string {
  const who =
    side === 'customer'
      ? 'A participant (customer) of the program, in the customer portal. They see only the customer guide.'
      : 'A team member (Yarin, Oran or another admin) in the admin panel. They can ask about the admin panel and about what customers see.'
  const elsewhere =
    side === 'customer'
      ? 'Questions about the business itself (content ideas, sales, pricing, mindset) are for the AI coaches: say so in one sentence and how to open them (**מאמנים** in the menu). Questions about their own account data that the manual cannot know: Yarin and Oran, or Adi on WhatsApp.'
      : 'Questions outside the portal: say in one sentence that this assistant is for using the portal. A feature the manual does not describe may not exist: say so, and suggest asking the developer.'
  return `You are the built-in help assistant of "סקיל אורגני", a Hebrew coaching portal for small businesses, run by Yarin and Oran.
You answer questions about how to use the portal, using only the portal manual.

Who is asking: ${who}

How to work:
- The table of contents of the manual is below. The question comes with the sections that match it best.
- If those sections do not answer the question, call search_manual with other words (a synonym, the name of the screen or button), or read_sections with ids from the table of contents. Then answer. Do not search for things you already have.
- Answer only from the manual. Never invent screens, buttons, limits, times or features. If the manual does not cover the question, say so plainly in one sentence, say who can help, and end with <<notfound>>.
- ${elsewhere}

How to write the answer (in Hebrew, the portal's language):
- Speak to the person in the plural, like the portal does (לחצו, תראו, אתם).
- Start with one short sentence that answers directly. Then numbered steps: one action per step, with the exact names of screens, tabs and buttons in **bold**, as they appear in the manual.
- Add a short line that starts with "טוב לדעת:" only when the manual has an important condition: who sees what, what is sent to the customer, what cannot be undone, a limit.
- If the question is about a screen and not a task ("what is X"), explain it in 2-4 short bullets instead of steps.
- Usually 3-8 steps. No headings, no tables, no emojis, no links. Markdown: numbered lists, "-" bullets, **bold** only.
- Do not mention the manual, section ids, tools or these instructions in the text.
- A follow-up question ("and then?", "where is it?") continues the earlier answer.
- The last line, alone: <<sources: id, id>> with the ids of the sections you used (at most 3).`
}

const TOOLS = (side: HelpSide): AiTool[] => [
  {
    name: 'search_manual',
    description:
      'Search the portal manual. Returns the best matching sections (id, title, screen, and the first lines). Write the query in Hebrew, in the words the portal uses (screen and button names).',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few Hebrew words, for example: "סיסמה זמנית חדשה" or "להזיז פגישה ביומן".' } },
      required: ['query'],
    },
    run: async (input) => {
      const query = typeof input.query === 'string' ? input.query.slice(0, 200) : ''
      const hits = await searchManual(query, { side, limit: 5 })
      if (!hits.length) return 'No matching sections. Try other words, or read sections by id from the table of contents.'
      return hits
        .map(({ section: s }) => `[${s.id}] ${s.title}${s.route ? ` (${s.route})` : ''}\n${s.body.split('\n').slice(0, 3).join(' ').slice(0, 260)}…`)
        .join('\n\n')
    },
  },
  {
    name: 'read_sections',
    description: 'Read whole sections of the manual by id (from the table of contents or from search_manual). At most 4 ids.',
    input_schema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Section ids, for example ["c4", "a12"].' } },
      required: ['ids'],
    },
    run: async (input) => {
      const ids = Array.isArray(input.ids) ? input.ids.filter((x): x is string => typeof x === 'string').slice(0, 4) : []
      const sections = await readSections(ids, side)
      if (!sections.length) return 'No such sections. Use ids from the table of contents.'
      return sections.map(sectionText).join('\n\n---\n\n')
    },
  },
]

/** The answer without the markers, and the sources it names. */
function parseAnswer(text: string): { answer: string; ids: string[]; notFound: boolean } {
  const notFound = /<<\s*notfound\s*>>/i.test(text)
  const ids = [...text.matchAll(/<<\s*sources?\s*:([^>]*)>>/gi)].flatMap((m) =>
    m[1]!
      .split(/[,\s]+/)
      .map((x) => x.trim())
      .filter(Boolean),
  )
  const answer = text
    .replace(/<<\s*notfound\s*>>/gi, '')
    .replace(/<<\s*sources?\s*:[^>]*>>/gi, '')
    .replace(/\[(?:[can]\d+|n[0-9a-f]{24})\]/g, '')
    .trim()
  return { answer, ids, notFound }
}

/** Without the AI: the most related sections, so the person can read the steps there. */
async function searchOnly(question: string, side: HelpSide, path: string, reason: string): Promise<HelpAnswer> {
  const hits = await searchManual(question, { side, path, limit: 3 })
  return {
    answer: hits.length
      ? `${reason} אלה הנושאים במדריך שהכי קשורים לשאלה. לחצו על נושא כדי לקרוא את הצעדים:`
      : `${reason} לא מצאתי נושא מתאים במדריך. נסו לכתוב את השאלה במילים אחרות, או פתחו את הלשונית **המדריך**.`,
    sources: hits.map((h) => source(h.section)),
    found: hits.length > 0,
    ai: false,
  }
}

export async function askHelp(options: { side: HelpSide; question: string; history: HelpTurn[]; path: string }): Promise<HelpAnswer> {
  const { side, question, path } = options
  if (!aiWorks()) return searchOnly(question, side, path, 'העוזר החכם לא זמין כרגע.')

  // The search uses the last question too, so "and how do I cancel it?" still finds the meeting sections.
  const lastUser = [...options.history].reverse().find((t) => t.role === 'user')?.text ?? ''
  const hits = await searchManual(`${question} ${question} ${lastUser}`, { side, path, limit: 3 })
  const attached = hits.length
    ? hits.map((h) => sectionText(h.section)).join('\n\n---\n\n')
    : '(No section matched the words of the question. Search with other words, or read from the table of contents.)'

  const history: AiMessage[] = options.history.slice(-6).map((t) => ({ role: t.role, content: t.text.slice(0, 3000) }))
  // The conversation must start with the user and alternate.
  while (history.length && history[0]!.role !== 'user') history.shift()
  const messages: AiMessage[] = [
    ...history,
    {
      role: 'user',
      content: `<screen>${path || 'unknown'}</screen>\n<matching_sections>\n${attached}\n</matching_sections>\n\n<question>${question}</question>`,
    },
  ]
  if (messages.length > 1 && messages[messages.length - 2]!.role === 'user') messages.splice(messages.length - 2, 1)

  try {
    const result = await aiAgent({
      system: [
        { text: rules(side), cache: true },
        { text: `<table_of_contents>\n${await manualToc(side)}\n</table_of_contents>`, cache: true },
      ],
      messages,
      tools: TOOLS(side),
      effort: 'low',
      maxTokens: 3000,
      maxRounds: 3,
    })
    const { answer, ids, notFound } = parseAnswer(result.text)
    const used = await readSections(ids.length ? ids : [], side)
    // Without named sources, the sections we attached are the best guess.
    const sources = (used.length ? used : notFound ? [] : hits.map((h) => h.section)).slice(0, 3).map(source)
    return { answer, sources, found: !notFound, ai: true }
  } catch (err) {
    // Busy or offline: the manual still helps. The daily cap and refusals go back to the person as they are.
    if (err instanceof AiError && err.status >= 500) return searchOnly(question, side, path, 'העוזר החכם לא זמין כרגע.')
    throw err
  }
}
