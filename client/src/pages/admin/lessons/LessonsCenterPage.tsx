import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { MATERIAL_KEYS, MATERIALS, needsCare, STATE_ICON, STATE_LABEL, type LessonAudit, type MaterialKey, type PlanOption } from './types'
import './lessons.css'

// "חומרי השיעורים" (Yarin, Dec 2026, items 2 and 3): every lesson of a plan in one table, with what it has and what it
// misses. A click on a lesson opens its page, where each missing material is filled or linked.

type Data = { plans: PlanOption[]; planId: string | null; lessons: LessonAudit[]; ai: boolean }
type Show = 'care' | 'all' | 'full'

const SHOWS: { id: Show; label: string }[] = [
  { id: 'care', label: 'חסר משהו' },
  { id: 'all', label: 'כל השיעורים' },
  { id: 'full', label: 'מלאים' },
]

export function LessonsCenterPage() {
  const [search, setSearch] = useSearchParams()
  const planParam = search.get('plan') ?? ''
  const show = (search.get('show') as Show | null) ?? 'care'
  const only = (search.get('m') as MaterialKey | null) ?? null
  const [data, setData] = useState<Data | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const setParam = useCallback(
    (key: string, value: string | null) =>
      setSearch(
        (old) => {
          const next = new URLSearchParams(old)
          if (value) next.set(key, value)
          else next.delete(key)
          return next
        },
        { replace: true },
      ),
    [setSearch],
  )

  const load = useCallback(() => {
    setError('')
    api<Data>(`/admin/lesson-center${planParam ? `?planId=${planParam}` : ''}`)
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
  }, [planParam])

  useEffect(() => {
    load()
  }, [load])

  const checkAll = async () => {
    if (!data?.planId) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const res = await api<{ checked: number; failed: number; lessons: LessonAudit[] }>(`/admin/lesson-center/plans/${data.planId}/check-docs`, { body: {} })
      setData({ ...data, lessons: res.lessons })
      setNotice(res.checked === 0 ? 'אין עדיין קישורים לגוגל דוקס בתוכנית הזו.' : `נבדקו ${res.checked} מסמכים. ${res.failed ? `ב-${res.failed} יש מה לתקן.` : 'כולם פתוחים ומתאימים לשיעורים.'}`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const lessons = useMemo(() => data?.lessons ?? [], [data])
  const counts = useMemo(() => {
    const out = {} as Record<MaterialKey, { missing: number; warn: number; unchecked: number }>
    for (const k of MATERIAL_KEYS) out[k] = { missing: 0, warn: 0, unchecked: 0 }
    for (const l of lessons)
      for (const k of MATERIAL_KEYS) {
        const s = l.items[k].state
        if (s === 'missing' || s === 'warn' || s === 'unchecked') out[k][s]++
      }
    return out
  }, [lessons])
  const full = lessons.filter((l) => !needsCare(l)).length

  const q = query.trim()
  const shown = lessons.filter((l) => {
    if (q && !l.title.includes(q) && !l.chapter.includes(q)) return false
    if (only) return ['missing', 'warn', 'unchecked'].includes(l.items[only].state)
    if (show === 'care') return needsCare(l)
    if (show === 'full') return !needsCare(l)
    return true
  })
  const chapters = [...new Map(shown.map((l) => [l.chapterId, { id: l.chapterId, title: l.chapter, level: l.level }])).values()]
  const plan = data?.plans.find((p) => p.id === data.planId)

  return (
    <div className="adm-page lc">
      <header className="adm-page__head">
        <div>
          <h1>חומרי השיעורים</h1>
          <p>כל שיעור, מה יש בו ומה חסר. לוחצים על שיעור כדי להשלים: קישור לגוגל דוקס, סיכום, השוואה למסמך המקורי.</p>
        </div>
        <div className="adm-page__actions">
          {data && data.plans.length > 1 && (
            <select className="input lc__plan" value={data.planId ?? ''} onChange={(e) => setParam('plan', e.target.value)} aria-label="תוכנית">
              {data.plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.customers} לקוחות)
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn--primary btn--sm" onClick={() => void checkAll()} disabled={busy || !data?.planId}>
            {busy ? <span className="spinner" /> : <Icon name="refresh" size={15} />} בדיקת כל הקישורים
          </button>
        </div>
      </header>

      {error && <div className="alert alert--error">{error}</div>}
      {notice && <div className="alert alert--info">{notice}</div>}
      {!data && !error && (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      )}

      {data && !plan && <p className="empty-note">אין עדיין תוכניות.</p>}

      {data && plan && (
        <>
          <section className="lc-sum" aria-label="מה חסר בתוכנית">
            <div className="lc-sum__total">
              <strong>
                {full}/{lessons.length}
              </strong>
              <span>שיעורים מלאים</span>
              <div className="lc-meter" aria-hidden>
                <i style={{ width: `${lessons.length ? (100 * full) / lessons.length : 0}%` }} />
              </div>
            </div>
            {MATERIAL_KEYS.map((k) => {
              const c = counts[k]
              const open = c.missing + c.warn
              return (
                <button
                  key={k}
                  type="button"
                  className={`lc-sum__tile${only === k ? ' is-on' : ''}${open === 0 ? ' is-clear' : ''}`}
                  onClick={() => setParam('m', only === k ? null : k)}
                  aria-pressed={only === k}
                >
                  <Icon name={MATERIALS[k].icon} size={16} />
                  <span className="lc-sum__label">{MATERIALS[k].short}</span>
                  {open === 0 && c.unchecked === 0 ? (
                    <span className="lc-sum__ok">
                      <Icon name="check" size={13} />
                    </span>
                  ) : (
                    <span className="lc-sum__counts">
                      {c.missing > 0 && <b className="lc-n lc-n--missing">{c.missing}</b>}
                      {c.warn > 0 && <b className="lc-n lc-n--warn">{c.warn}</b>}
                      {c.unchecked > 0 && <b className="lc-n lc-n--unchecked">{c.unchecked}</b>}
                    </span>
                  )}
                </button>
              )
            })}
          </section>

          <div className="lc-bar">
            <div className="adm-tabs" role="tablist" aria-label="סינון">
              {SHOWS.map((s) => (
                <button key={s.id} type="button" role="tab" className="adm-tab" aria-selected={!only && show === s.id} onClick={() => (setParam('m', null), setParam('show', s.id === 'care' ? null : s.id))}>
                  {s.label}
                </button>
              ))}
            </div>
            {only && (
              <span className="chip chip--brand lc-bar__only">
                {MATERIALS[only].label}: חסר או לבדוק
                <button type="button" onClick={() => setParam('m', null)} aria-label="ביטול הסינון">
                  <Icon name="x" size={13} />
                </button>
              </span>
            )}
            <label className="adm-search">
              <Icon name="search" size={16} />
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש שיעור" aria-label="חיפוש שיעור" />
            </label>
          </div>

          <p className="lc-legend">
            {(['ok', 'missing', 'warn', 'unchecked', 'na'] as const).map((s) => (
              <span key={s} className={`lc-cell lc-cell--${s}`}>
                <Icon name={STATE_ICON[s]} size={12} /> {STATE_LABEL[s]}
              </span>
            ))}
          </p>

          {shown.length === 0 ? (
            <div className="lc-empty">
              <Icon name="check" size={22} />
              <p>{show === 'care' && !only && !q ? 'לכל השיעורים בתוכנית יש את כל החומרים.' : 'אין שיעורים שמתאימים לסינון.'}</p>
            </div>
          ) : (
            <div className="lc-table" role="table" aria-label="החומרים של כל שיעור">
              <div className="lc-row lc-row--head" role="row">
                <span role="columnheader">שיעור</span>
                {MATERIAL_KEYS.map((k) => (
                  <span key={k} role="columnheader" className="lc-row__col" title={MATERIALS[k].hint}>
                    {MATERIALS[k].short}
                  </span>
                ))}
                <span role="columnheader">מוכן</span>
              </div>
              {chapters.map((c) => (
                <div key={c.id} role="rowgroup" className="lc-group">
                  <h2 className="lc-group__title">
                    שלב {c.level}: {c.title}
                  </h2>
                  {shown
                    .filter((l) => l.chapterId === c.id)
                    .map((l) => (
                      <LessonRow key={l.taskId} lesson={l} />
                    ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function LessonRow({ lesson: l }: { lesson: LessonAudit }) {
  return (
    <Link to={`/admin/lessons/${l.planId}/${l.taskId}`} className="lc-row" role="row">
      <span className="lc-row__title" role="cell">
        <small>{l.index}</small> {l.title}
      </span>
      {MATERIAL_KEYS.map((k) => {
        const item = l.items[k]
        return (
          <span key={k} role="cell" className={`lc-cell lc-cell--${item.state}`} title={`${MATERIALS[k].label}: ${STATE_LABEL[item.state]}${item.note ? `. ${item.note}` : ''}`}>
            <Icon name={STATE_ICON[item.state]} size={13} />
            <span className="lc-cell__label">{MATERIALS[k].short}</span>
          </span>
        )
      })}
      <span role="cell" className={`lc-row__done${l.done === l.total ? ' is-full' : ''}`}>
        {l.done}/{l.total}
      </span>
    </Link>
  )
}
