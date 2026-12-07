import { useMemo } from 'react'
import { Icon } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'
import type { CheckEntry, HumanComment, WorkCompare } from '../../lib/types'
import { wordDiff } from '../../lib/wordDiff'
import { HumanComments } from '../customer/mission/HumanComments'
import '../customer/mission/mission.css'

// PDF tasks 38-39: one work file with its versions. What changed from the previous version, answer by answer, next
// to what the previous check asked, and every check that was sent (a newer check never deletes an older one).

const FIELD_STATUS = {
  changed: { label: 'שונתה', tone: 'brand' },
  added: { label: 'תשובה חדשה', tone: 'success' },
  removed: { label: 'נמחקה', tone: 'danger' },
  same: { label: 'לא השתנתה', tone: '' },
} as const

const CHECK_LABEL: Record<CheckEntry['status'], { label: string; tone: string }> = {
  approved: { label: 'אושר', tone: 'success' },
  returned: { label: 'הוחזר לתיקון', tone: 'warn' },
  note: { label: 'הערה', tone: 'brand' },
}

export function VersionCompare({ compare }: { compare: WorkCompare }) {
  const changed = compare.fields.filter((f) => f.status !== 'same')
  const same = compare.fields.filter((f) => f.status === 'same')
  const check = compare.check
  const comments = check?.comments ?? []
  const byField = new Map<string, HumanComment[]>()
  for (const c of comments) if (c.fieldId) byField.set(c.fieldId, [...(byField.get(c.fieldId) ?? []), c])
  // A must comment on an answer that did not change was not fixed.
  const changedIds = new Set(changed.map((f) => f.fieldId))
  const stuck = comments.filter((c) => c.level === 'must' && c.fieldId && !changedIds.has(c.fieldId))
  const general = comments.filter((c) => !c.fieldId)
  const filesAdded = compare.filesAfter.filter((f) => !compare.filesBefore.includes(f))
  const filesRemoved = compare.filesBefore.filter((f) => !compare.filesAfter.includes(f))
  const count = (status: keyof typeof FIELD_STATUS) => compare.fields.filter((f) => f.status === status).length

  return (
    <section className="adm-compare" aria-label="מה השתנה">
      <header className="adm-compare__head">
        <h3>
          מה השתנה מגרסה {compare.from} לגרסה {compare.to}
        </h3>
        {compare.fields.length > 0 && (
          <p className="adm-compare__counts">
            {(['changed', 'added', 'removed', 'same'] as const).map(
              (s) =>
                count(s) > 0 && (
                  <span key={s} className={`chip${FIELD_STATUS[s].tone ? ` chip--${FIELD_STATUS[s].tone}` : ''}`}>
                    {count(s)} {s === 'changed' ? 'שונו' : s === 'added' ? 'חדשות' : s === 'removed' ? 'נמחקו' : 'בלי שינוי'}
                  </span>
                ),
            )}
          </p>
        )}
      </header>

      {check && (
        <p className="adm-compare__check">
          <Icon name="users" size={16} />
          <span>
            לפני הגרסה הזאת הלקוח קיבל: <b>{CHECK_LABEL[check.status].label}</b> על גרסה {check.attempt}
            {check.by && ` · ${check.by}`} · {formatDateTime(check.at)}
          </span>
        </p>
      )}

      {stuck.length > 0 && (
        <div className="adm-compare__stuck" role="note">
          <Icon name="alert" size={17} />
          <div>
            <b>
              {stuck.length === 1 ? 'הערת חובה אחת על תשובה שלא השתנתה' : `${stuck.length} הערות חובה על תשובות שלא השתנו`}
            </b>
            <ul>
              {stuck.map((c, i) => (
                <li key={i}>
                  {c.label || 'כל העבודה'}: {c.problem || c.fix}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {general.length > 0 && (
        <div className="adm-compare__general">
          <h4>הערות על כל העבודה מהבדיקה הקודמת</h4>
          <HumanComments comments={general} labels={false} />
        </div>
      )}

      {compare.fields.length > 0 && changed.length === 0 && <p className="empty-note">אף תשובה לא השתנתה מהגרסה הקודמת.</p>}

      {changed.length > 0 && (
        <ol className="adm-compare__list">
          {changed.map((f) => (
            <li key={f.fieldId} className={`adm-diff is-${f.status}`}>
              <p className="adm-diff__head">
                <span>
                  {f.section && <small>{f.section}</small>}
                  <b>{f.label}</b>
                </span>
                <span className={`chip chip--${FIELD_STATUS[f.status].tone}`}>{FIELD_STATUS[f.status].label}</span>
              </p>
              <DiffView before={f.before} after={f.after} fieldId={f.fieldId} />
              {byField.has(f.fieldId) && (
                <div className="adm-diff__asked">
                  <h5>מה ביקשתם בבדיקה הקודמת</h5>
                  <HumanComments comments={byField.get(f.fieldId)!} labels={false} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {same.length > 0 && (
        <details className="adm-compare__same">
          <summary>{same.length === 1 ? 'תשובה אחת לא השתנתה' : `${same.length} תשובות לא השתנו`}</summary>
          <ul>
            {same.map((f) => (
              <li key={f.fieldId}>
                <b>{f.label}</b>
                <p data-quote-field={f.fieldId}>{f.after}</p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(filesAdded.length > 0 || filesRemoved.length > 0) && (
        <div className="adm-compare__files">
          {filesAdded.length > 0 && (
            <p>
              <b>קבצים חדשים:</b> {filesAdded.map((f) => <bdi key={f}>{f}</bdi>)}
            </p>
          )}
          {filesRemoved.length > 0 && (
            <p>
              <b>קבצים שהוסרו:</b> {filesRemoved.map((f) => <bdi key={f}>{f}</bdi>)}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/** One answer before and now: deleted words struck out, new words marked. */
function DiffView({ before, after, fieldId }: { before: string; after: string; fieldId: string }) {
  const parts = useMemo(() => (before && after ? wordDiff(before, after) : null), [before, after])
  // The new text can be quoted in a comment (AnswerSheet's QuotePicker).
  if (!before)
    return (
      <div className="adm-diff__text is-after">
        <span data-quote-field={fieldId}>{after}</span>
      </div>
    )
  if (!after) return <div className="adm-diff__text is-before">{before}</div>
  return (
    <div className="adm-diff__pair">
      <div className="adm-diff__text is-before">
        <span className="adm-diff__tag">לפני</span>
        {parts ? parts.map((p, i) => (p.kind === 'del' ? <del key={i}>{p.text}</del> : p.kind === 'same' ? <span key={i}>{p.text}</span> : null)) : before}
      </div>
      <div className="adm-diff__text is-after">
        <span className="adm-diff__tag">עכשיו</span>
        <span data-quote-field={fieldId}>{parts ? parts.map((p, i) => (p.kind === 'add' ? <ins key={i}>{p.text}</ins> : p.kind === 'same' ? <span key={i}>{p.text}</span> : null)) : after}</span>
      </div>
    </div>
  )
}

/** Every check that was sent on this work, newest first. */
export function CheckHistory({ checks }: { checks: CheckEntry[] }) {
  if (checks.length === 0) return null
  return (
    <details className="adm-checks">
      <summary>
        <Icon name="clock" size={16} /> כל הבדיקות שנשלחו ({checks.length})
      </summary>
      <ol>
        {checks.map((c, i) => (
          <li key={`${c.at}-${i}`} className="adm-checks__item">
            <p className="adm-checks__head">
              <span className={`chip chip--${CHECK_LABEL[c.status].tone}`}>{CHECK_LABEL[c.status].label}</span>
              <b>גרסה {c.attempt}</b>
              <small>
                {c.by && `${c.by} · `}
                {formatDateTime(c.at)}
              </small>
            </p>
            {c.note && <p className="adm-checks__note">{c.note}</p>}
            <HumanComments comments={c.comments} />
          </li>
        ))}
      </ol>
    </details>
  )
}
