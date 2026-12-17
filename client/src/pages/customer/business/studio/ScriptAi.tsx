import { useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import { api, errorMessage } from '../../../../lib/api'
import type { StudioData } from '../../../../lib/types'
import { categoryLabel, type Draft, type SetDraft } from './card'
import type { FilledPart, ScriptFlow } from './scriptFlow'
import { ScriptReview } from './ScriptReview'

// The script assistant (Yarin, item 6): it suggests connections between the picked sources, writes a first draft
// or improves the customer's script. It uses only what was picked and written; a missing fact becomes a question,
// and the customer's answers go with the next request.
// With a writing template (the script system, items 4 and 5) it does not write a separate draft: it fills or improves
// the template's parts, as a proposal that the customer approves part by part (scriptFlow.ts, ScriptDiff.tsx).
// Under it, "בדקו את התסריט שלי" (ScriptReview.tsx): musts, recommendations and "ready to shoot"; it works also with the assistant off.

type Mode = 'connect' | 'draft' | 'improve' | 'fill' | 'parts'
type Result = {
  mode: Mode
  connections: { title: string; uses: string[]; why: string; hook: string }[]
  script: string
  notes: string[]
  questions: string[]
  picks: number
}

type Props = {
  draft: Draft
  set: SetDraft
  studio: StudioData | null
  flow?: ScriptFlow
  /** Moves the card to the shoot stage, from "the script is ready". */
  onShoot?: () => void
}

const MODES: { mode: Mode; label: string; icon: 'route' | 'edit' | 'sparkles' }[] = [
  { mode: 'connect', label: 'הציעו חיבורים', icon: 'route' },
  { mode: 'draft', label: 'כתבו טיוטה', icon: 'edit' },
  { mode: 'improve', label: 'דייקו את התסריט שלי', icon: 'sparkles' },
]

/** With a template: the assistant works on the template's parts. */
const PART_MODES: typeof MODES = [
  { mode: 'connect', label: 'הציעו חיבורים', icon: 'route' },
  { mode: 'fill', label: 'מלאו את השאלות', icon: 'edit' },
  { mode: 'parts', label: 'שפרו את החלקים', icon: 'sparkles' },
]

export function ScriptAi({ draft, set, studio, flow, onShoot }: Props) {
  const [busy, setBusy] = useState<Mode | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [answers, setAnswers] = useState('')
  const [undo, setUndo] = useState<string | null>(null)

  if (!studio) return null
  if (!studio.ai.works) {
    return (
      <div className="stu-ai">
        <p className="stu-ai__off">
          <Icon name="sparkles" size={15} />
          עוזר התסריט לא זמין כרגע. אפשר לכתוב לבד, והמקורות שבחרתם נשמרים בכרטיס.
        </p>
        <ScriptReview draft={draft} set={set} studio={studio} flow={flow} onShoot={onShoot} />
      </div>
    )
  }

  const onParts = Boolean(flow && draft.templateId && draft.parts.length)
  const answered = draft.parts.some((p) => p.text.trim())
  const blocked: Record<Mode, string> = {
    connect: !studio.ai.readsWorks ? 'העוזר לא קורא כרגע את דפי העבודה' : draft.picks.length ? '' : 'בחרו קודם מקור אחד לפחות',
    draft: draft.title.trim() || draft.picks.length || draft.script.trim() ? '' : 'כתבו קודם את הרעיון',
    improve: draft.script.trim() ? '' : 'כתבו קודם טיוטה, גם קצרה',
    fill: draft.title.trim() || draft.picks.length || answered ? '' : 'כתבו קודם את הרעיון',
    parts: answered ? '' : 'ענו קודם על שאלה אחת לפחות',
  }

  async function ask(mode: Mode) {
    setBusy(mode)
    setError('')
    try {
      if (mode === 'fill' || mode === 'parts') {
        const out = await api<{ parts: FilledPart[]; notes: string[] }>('/me/content/ai/fill', {
          method: 'POST',
          body: {
            mode: mode === 'fill' ? 'fill' : 'improve',
            title: draft.title,
            hook: draft.hook,
            cta: draft.cta,
            note: answers,
            picks: draft.picks,
            parts: draft.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 600), text: p.text })),
            videoTypeId: draft.videoTypeId,
            templateId: draft.templateId,
          },
        })
        flow?.receive(mode === 'fill' ? 'fill' : 'improve', out.parts, out.notes)
        setResult(null)
        return
      }
      const out = await api<Omit<Result, 'mode'>>('/me/content/ai/script', {
        method: 'POST',
        body: {
          mode,
          title: draft.title,
          hook: draft.hook,
          script: draft.script,
          cta: draft.cta,
          note: answers,
          picks: draft.picks,
          parts: draft.parts.map((p) => ({ title: p.title, text: p.text })),
          videoTypeId: draft.videoTypeId,
          templateId: draft.templateId,
        },
      })
      setResult({ ...out, mode })
      setUndo(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  function takeScript(how: 'replace' | 'add') {
    if (!result) return
    // The script that goes is kept as a version first (on a card that was saved).
    if (how === 'replace' && draft.script.trim()) void flow?.keep('לפני העוזר')
    setUndo(draft.script)
    set('script', how === 'replace' || !draft.script.trim() ? result.script : `${draft.script.trim()}\n\n${result.script}`)
  }

  const pickName = (id: string) => {
    const p = draft.picks[Number(id.slice(1)) - 1]
    return p ? categoryLabel(studio, p.group, p.category) : id
  }

  return (
    <div className="stu-ai" aria-live="polite">
      <div className="stu-ai__head">
        <h4>
          <Icon name="sparkles" size={16} />
          עוזר התסריט
        </h4>
        <p>משתמש רק במה שבחרתם ובמה שכתבתם. כשחסר פרט, הוא שואל ולא ממציא.</p>
      </div>
      <div className="stu-ai__btns">
        {(onParts ? PART_MODES : MODES).map(({ mode, label, icon }) => (
          <button key={mode} type="button" className="btn btn--sm btn--ghost" disabled={Boolean(busy) || Boolean(blocked[mode])} title={blocked[mode] || undefined} onClick={() => ask(mode)}>
            {busy === mode ? <span className="spinner" aria-hidden /> : <Icon name={icon} size={14} />}
            {label}
          </button>
        ))}
      </div>
      {!draft.picks.length && <p className="field__hint">טיפ: בחרו מקורות בפאנל, ואז ״הציעו חיבורים״ ימצא זוויות שמחברות בין הקהל לבינכם.</p>}
      {onParts && <p className="field__hint">העוזר כותב לתוך השאלות של התבנית. כל שינוי מופיע כהצעה ליד השאלות, ואתם מאשרים חלק חלק.</p>}
      {busy && <p className="field__hint">העוזר חושב, זה לוקח כמה שניות…</p>}
      {error && <p className="field__error">{error}</p>}

      {result && (
        <div className="stu-ai__out">
          {result.mode === 'connect' &&
            result.connections.map((c, i) => (
              <article key={i} className="stu-ai__card">
                <h5>{c.title}</h5>
                {c.uses.length > 0 && (
                  <p className="stu-ai__uses">
                    {c.uses.map((u) => (
                      <span key={u} className="stu-src__tag">
                        {u} · {pickName(u)}
                      </span>
                    ))}
                  </p>
                )}
                <p>{c.why}</p>
                {c.hook && (
                  <p className="stu-ai__hook">
                    <span>״{c.hook}״</span>
                    <button type="button" className="crm-quick-days__btn" onClick={() => set('hook', c.hook)} disabled={draft.hook === c.hook}>
                      <Icon name={draft.hook === c.hook ? 'check' : 'plus'} size={13} />
                      {draft.hook === c.hook ? 'זה ההוק' : 'להשתמש כהוק'}
                    </button>
                  </p>
                )}
              </article>
            ))}
          {result.script && (
            <div className="stu-ai__card">
              <h5>{result.mode === 'improve' ? 'הגרסה המשופרת' : 'טיוטה ראשונה'}</h5>
              <p className="stu-ai__script">{result.script}</p>
              {/(«?חסר:|\[)/.test(result.script) && <p className="field__hint">מה שמסומן ״חסר״ צריך פרט מהחיים שלכם: השלימו אותו, או מחקו.</p>}
              <div className="stu-ai__btns">
                <button type="button" className="btn btn--sm btn--primary" onClick={() => takeScript('replace')}>
                  <Icon name="check" size={14} />
                  {draft.script.trim() ? 'להחליף את התסריט' : 'להכניס לתסריט'}
                </button>
                {draft.script.trim() && result.mode === 'draft' && (
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => takeScript('add')}>
                    <Icon name="plus" size={14} />
                    להוסיף מתחת
                  </button>
                )}
                {undo !== null && (
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    onClick={() => {
                      set('script', undo)
                      setUndo(null)
                    }}
                  >
                    <Icon name="refresh" size={14} />
                    להחזיר את מה שהיה
                  </button>
                )}
              </div>
            </div>
          )}
          {result.notes.length > 0 && (
            <ul className="stu-ai__notes">
              {result.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          {result.questions.length > 0 && (
            <div className="stu-ai__ask">
              <h5>
                <Icon name="chat" size={15} />
                כדי לא להמציא, חסר לנו:
              </h5>
              <ol>
                {result.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
              <LongText label="התשובות שלי" rows={3} value={answers} maxLength={3000} onChange={setAnswers} placeholder="ענו כאן בקצרה, ואז בקשו שוב טיוטה או שיפור" />
            </div>
          )}
          {result.mode !== 'connect' && result.picks === 0 && draft.picks.length > 0 && <p className="field__hint">העוזר לא קרא את המקורות הפעם (הגדרת הצוות).</p>}
        </div>
      )}

      <ScriptReview draft={draft} set={set} studio={studio} flow={flow} onShoot={onShoot} />
    </div>
  )
}
