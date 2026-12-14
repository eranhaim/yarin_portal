import { LongText } from '../../../../components/LongText'
import { LearnNote } from '../../../../components/performance/LearnNote'
import { CONTENT_FORMAT_LABEL, CONTENT_FORMATS, CONTENT_PLATFORM_LABEL, CONTENT_PLATFORMS } from '../../../../lib/content'
import { CONTENT_GOALS, FIT_QUESTIONS, GOAL_LABEL, IDEA_SOURCES, SOURCE_LABEL } from '../../../../lib/studio'
import type { ContentFormat, ContentPlatform, IdeaSource } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'
import { ChipChoice, YesNo } from './parts'

// Stage 1 of the card: the idea. One sentence is enough (the title, above); the rest helps to choose what to film next.

export function IdeaPart({ draft, set, errors }: { draft: Draft; set: SetDraft; errors: Record<string, string> }) {
  const noes = Object.values(draft.fit).filter((v) => v === false).length
  return (
    <div className="stu-stack">
      <LearnNote dims={['videoType', 'hookFamily', 'template', 'visual', 'concept', 'format']} chosen={{ format: draft.format, concept: draft.concept }} />
      <ChipChoice label="מטרת התוכן" options={CONTENT_GOALS.map((g) => ({ value: g, label: GOAL_LABEL[g] }))} value={draft.goal} onChange={(goal) => set('goal', goal)} />

      <label className="field">
        <span className="field__label">המסר המרכזי</span>
        <input className="input" value={draft.message} maxLength={300} placeholder="מה הצופה צריך להבין מהסרטון, במשפט אחד" onChange={(e) => set('message', e.target.value)} />
        {errors.message && <span className="field__error">{errors.message}</span>}
      </label>

      <div className="crm-dialog__grid">
        <label className="field">
          <span className="field__label">מאיפה הרעיון</span>
          <select className="select" value={draft.source.kind} onChange={(e) => set('source', { ...draft.source, kind: e.target.value as IdeaSource })}>
            <option value="">לא ציינתי</option>
            {IDEA_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">ובדיוק?</span>
          <input
            className="input"
            value={draft.source.label}
            maxLength={200}
            placeholder="למשל: שאלה שלקוחה שאלה השבוע"
            onChange={(e) => set('source', { ...draft.source, label: e.target.value })}
          />
          {errors['source.label'] && <span className="field__error">{errors['source.label']}</span>}
        </label>
        <label className="field">
          <span className="field__label">סוג</span>
          <select className="select" value={draft.format} onChange={(e) => set('format', e.target.value as ContentFormat)}>
            {CONTENT_FORMATS.map((f) => (
              <option key={f} value={f}>
                {CONTENT_FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">איפה מפרסמים</span>
          <select className="select" value={draft.platform} onChange={(e) => set('platform', e.target.value as ContentPlatform)}>
            {CONTENT_PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {CONTENT_PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="stu-box">
        <legend className="field__label">שלוש שאלות לפני שמצלמים</legend>
        {FIT_QUESTIONS.map((q) => (
          <YesNo key={q.key} label={q.label} value={draft.fit[q.key]} onChange={(v) => set('fit', { ...draft.fit, [q.key]: v })} />
        ))}
        {noes >= 2 && <p className="field__hint stu-warn">שתי תשובות ״לא״ ומעלה: אולי כדאי לחדד את הרעיון, או לבחור רעיון אחר מהבנק.</p>}
      </fieldset>

      <div className="field">
        <span className="field__label">הערות</span>
        <LongText label="הערות" rows={2} value={draft.notes} maxLength={2000} onChange={(text) => set('notes', text)} placeholder="רפרנס, לוקיישן, מה ללבוש, מה ללמוד מהפוסט" />
        {errors.notes && <span className="field__error">{errors.notes}</span>}
      </div>
    </div>
  )
}
