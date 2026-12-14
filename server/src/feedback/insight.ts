import { z } from 'zod'
import { aiJson } from '../ai/claude.ts'
import { UNTRUSTED } from '../ai/prompts.ts'
import { kindOf, type ComplaintDoc } from '../models/Complaint.ts'
import { FeedbackInsight, type FeedbackInsightDoc } from '../models/FeedbackTask.ts'
import { KIND_HE, placeLabel, withoutPersonal } from './groups.ts'

// The optional AI part of the feedback screen: one group of reports as a short summary of what repeats, and a
// proposed fix for the team to read before it approves a development task. It reads only the reports' texts and
// where they were written. It never gets a name, a customer id or a screenshot, and it decides nothing.

const SYSTEM = `You help the team of a Hebrew coaching portal (a web app for small business owners: lessons with worksheets, business tools, AI coaches) read feedback that its users sent with the feedback button.

You get one group of reports about the same place in the portal: where they were written and what each person wrote. Write for the team:
- title: one short line that names the problem or the request, as a development task would be named.
- problem: what the people report, in 1 to 3 sentences. When several reports say the same thing, say so and say how many. When they say different things, say that too.
- proposal: what to change in the portal so it stops, in 1 to 4 short sentences. Concrete and small. When the reports do not say enough to propose a change, say what must be checked first.

Use only what the reports say. Never invent a cause, a number, a screen or a feature that the reports do not mention. Do not name people. Do not promise a date.
Write in plain, natural Hebrew for the team (not for the customer), short sentences, no emojis.
${UNTRUSTED}`

const out = z.object({ title: z.string(), problem: z.string(), proposal: z.string() })

/** Reads the open reports of one group (20 at most) and stores the summary. One AI call. */
export async function writeInsight(groupKey: string, reports: ComplaintDoc[], by: string): Promise<FeedbackInsightDoc> {
  const first = reports[0]!
  const lines = reports.slice(0, 20).map((c, i) => {
    const where = [c.pageTitle ? `screen heading "${c.pageTitle}"` : '', c.section ? `open tab "${c.section}"` : '', c.field ? `last field touched "${c.field}"` : ''].filter(Boolean).join(', ')
    return `<report n="${i + 1}" from="${c.side === 'admin' ? 'team' : 'customer'}"${where ? ` where='${where.replace(/'/g, '’')}'` : ''}>\n${withoutPersonal(c.text).slice(0, 1200)}\n</report>`
  })
  const result = await aiJson({
    schema: out,
    system: SYSTEM,
    messages: [{ role: 'user', content: [`Kind of feedback: ${KIND_HE[kindOf(first)]}`, `Place: ${placeLabel(first)}`, `Reports (${reports.length}):`, ...lines].join('\n\n') }],
    effort: 'low',
    maxTokens: 2000,
  })
  return FeedbackInsight.findOneAndUpdate(
    { groupKey },
    { $set: { title: withoutPersonal(result.title).slice(0, 200), problem: withoutPersonal(result.problem).slice(0, 1500), proposal: withoutPersonal(result.proposal).slice(0, 2000), reports: reports.length, by, at: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
}
