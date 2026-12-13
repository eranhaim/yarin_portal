import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { isRunning, TYPE_LABELS, type VideoType } from '../../../lib/modeling'
import type { LibraryItem, LibraryPage, LibraryPeriod, LibraryState } from '../../../lib/modelingLibrary'
import { BusinessTabs } from './BusinessTabs'
import { ModelingQuota } from './ModelingQuota'
import './crm.css'
import './modelingLibrary.css'

// The modeling library (Stage 3): every analysis the customer saved, in one place. Search, filters (state, video
// type, source, time, favorites), and from each row: the analysis itself and the content card made from it.
// The filters live in the address, so "back" from an analysis returns to the same list.

type Filters = { q: string; state: LibraryState; type: VideoType | ''; source: 'video' | 'text' | ''; period: LibraryPeriod; fav: boolean }

const STATES: { id: LibraryState; label: string; count?: 'all' | 'open' | 'saved' }[] = [
  { id: 'all', label: 'הכול', count: 'all' },
  { id: 'open', label: 'עוד לא בשימוש', count: 'open' },
  { id: 'saved', label: 'הפכו לפריט תוכן', count: 'saved' },
  { id: 'failed', label: 'נכשלו' },
]
const PERIODS: { id: LibraryPeriod; label: string }[] = [
  { id: 'all', label: 'כל הזמן' },
  { id: 'week', label: '7 הימים האחרונים' },
  { id: 'month', label: '30 הימים האחרונים' },
  { id: 'quarter', label: '3 החודשים האחרונים' },
]
const TYPES = Object.keys(TYPE_LABELS) as VideoType[]

const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback)

function readFilters(params: URLSearchParams): Filters {
  return {
    q: (params.get('q') ?? '').slice(0, 80),
    state: oneOf(params.get('state'), ['all', 'open', 'saved', 'failed', 'running'] as const, 'all'),
    type: oneOf(params.get('type'), ['', ...TYPES] as const, ''),
    source: oneOf(params.get('source'), ['', 'video', 'text'] as const, ''),
    period: oneOf(params.get('period'), ['all', 'week', 'month', 'quarter'] as const, 'all'),
    fav: params.get('fav') === '1',
  }
}

/** The filters as the query of the address and of the request (only what is not the default). */
function queryOf(f: Filters): string {
  const out = new URLSearchParams()
  if (f.q) out.set('q', f.q)
  if (f.state !== 'all') out.set('state', f.state)
  if (f.type) out.set('type', f.type)
  if (f.source) out.set('source', f.source)
  if (f.period !== 'all') out.set('period', f.period)
  if (f.fav) out.set('fav', '1')
  return out.toString()
}

type Shown = 'running' | 'failed' | 'saved' | 'open'
const shownOf = (m: LibraryItem): Shown => (isRunning(m.status) ? 'running' : m.status === 'failed' ? 'failed' : m.saved ? 'saved' : 'open')
const SHOWN: Record<Shown, string> = { running: 'בעבודה', failed: 'נכשל', saved: 'הפך לפריט תוכן', open: 'עוד לא בשימוש' }

const day = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })

export function ModelingLibraryPage() {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params), [params])
  const key = queryOf(filters)
  const [text, setText] = useState(filters.q)
  const [result, setResult] = useState<{ key: string; page: LibraryPage; items: LibraryItem[] } | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [moreBusy, setMoreBusy] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)

  const change = useCallback(
    (patch: Partial<Filters>) => {
      setParams((prev) => new URLSearchParams(queryOf({ ...readFilters(prev), ...patch })), { replace: true })
    },
    [setParams],
  )

  // The search waits until the typing stops.
  useEffect(() => {
    const q = text.trim()
    if (q === filters.q) return
    const t = window.setTimeout(() => change({ q }), 300)
    return () => window.clearTimeout(t)
  }, [text, filters.q, change])

  useEffect(() => {
    let alive = true
    api<LibraryPage>(`/me/modeling-library${key ? `?${key}` : ''}`)
      .then((page) => {
        if (!alive) return
        setResult({ key, page, items: page.items })
        setError('')
      })
      .catch((err: unknown) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [key, tick])

  // An analysis that still runs: look again until it is done.
  const running = result?.items.some((m) => isRunning(m.status)) ?? false
  useEffect(() => {
    if (!running) return
    const t = window.setInterval(() => setTick((n) => n + 1), 8000)
    return () => window.clearInterval(t)
  }, [running])

  const loading = result?.key !== key
  const page = result?.page ?? null
  const items = result?.items ?? []
  const filtered = key !== ''

  const clear = () => {
    setText('')
    setParams(new URLSearchParams(), { replace: true })
  }

  const showMore = async () => {
    const last = items[items.length - 1]
    if (!result || !last) return
    setMoreBusy(true)
    try {
      const next = await api<LibraryPage>(`/me/modeling-library?${key ? `${key}&` : ''}before=${encodeURIComponent(last.createdAt)}`)
      setResult((now) => (now && now.key === key ? { key, page: { ...now.page, more: next.more }, items: [...now.items, ...next.items.filter((m) => !now.items.some((old) => old.id === m.id))] } : now))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setMoreBusy(false)
    }
  }

  const patchItem = (id: string, favorite: boolean) =>
    setResult((now) =>
      now && {
        ...now,
        items: now.items.map((m) => (m.id === id ? { ...m, favorite } : m)),
        page: { ...now.page, counts: { ...now.page.counts, favorites: Math.max(0, now.page.counts.favorites + (favorite ? 1 : -1)) } },
      },
    )

  const star = async (m: LibraryItem) => {
    const favorite = !m.favorite
    patchItem(m.id, favorite)
    try {
      await api(`/me/modeling-library/${m.id}/favorite`, { method: 'PUT', body: { favorite } })
    } catch (err) {
      patchItem(m.id, m.favorite)
      setError(errorMessage(err))
    }
  }

  const remove = async (m: LibraryItem) => {
    setAsking(null)
    try {
      await api(`/me/modeling/${m.id}`, { method: 'DELETE' })
      setTick((n) => n + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="metric metric--biz crm mlib">
      <BusinessTabs />
      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">דוגמנות סרטון</span>
          <h1 className="gta-title">הספרייה שלכם</h1>
          <p>כל הניתוחים ששמרתם במקום אחד. חפשו, סננו, וחזרו לתסריט או לפריט התוכן שנוצר ממנו.</p>
        </div>
        <div className="tool-head__actions">
          <Link className="btn btn--game" to="/business/content/modeling">
            <Icon name="plus" size={16} /> ניתוח חדש
          </Link>
          <Link className="btn btn--ghost" to="/business/content">
            <Icon name="arrowLeft" size={16} /> חזרה לניהול תוכן
          </Link>
        </div>
      </header>

      {page && <ModelingQuota usage={page.usage} />}
      {page && !page.ai && <p className="alert alert--info">הבינה המלאכותית לא זמינה כרגע, אז אי אפשר להתחיל ניתוח חדש. הספרייה שלכם זמינה כרגיל.</p>}
      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      {!page ? (
        !error && <span className="spinner" />
      ) : page.counts.all === 0 ? (
        <section className="panel">
          <div className="crm-empty mlib-empty">
            <Icon name="layers" size={30} />
            <b>הספרייה עוד ריקה</b>
            <p>מצאתם סרטון שעבד למישהו אחר? העלו אותו או הדביקו את הטקסט שלו. הניתוח והתסריט החדש יישמרו כאן, ותוכלו לחזור אליהם מתי שתרצו.</p>
            <Link className="btn btn--game" to="/business/content/modeling">
              <Icon name="sparkles" size={16} /> לניתוח הראשון
            </Link>
          </div>
        </section>
      ) : (
        <section className="panel mlib-panel" aria-label="הניתוחים שלכם">
          <div className="mlib-bar">
            <label className="crm-search mlib-search">
              <Icon name="search" size={17} />
              <input type="search" className="input" placeholder="חיפוש בכותרת, בנושא או בטקסט של הסרטון" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} aria-label="חיפוש בספרייה" />
            </label>
            <div className="mlib-selects">
              <select className="input" value={filters.type} onChange={(e) => change({ type: e.target.value as Filters['type'] })} aria-label="סוג הסרטון">
                <option value="">כל סוגי הסרטונים</option>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <select className="input" value={filters.source} onChange={(e) => change({ source: e.target.value as Filters['source'] })} aria-label="המקור">
                <option value="">כל המקורות</option>
                <option value="video">קובץ וידאו</option>
                <option value="text">תמלול שהודבק</option>
              </select>
              <select className="input" value={filters.period} onChange={(e) => change({ period: e.target.value as LibraryPeriod })} aria-label="תקופה">
                {PERIODS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="crm-filters mlib-filters" role="group" aria-label="מצב">
            {STATES.map((s) => (
              <button key={s.id} type="button" className={`crm-filter${filters.state === s.id ? ' is-on' : ''}`} aria-pressed={filters.state === s.id} onClick={() => change({ state: s.id })}>
                {s.label}
                {s.count && <span>{page.counts[s.count]}</span>}
              </button>
            ))}
            <button type="button" className={`crm-filter mlib-filter-fav${filters.fav ? ' is-on' : ''}`} aria-pressed={filters.fav} onClick={() => change({ fav: !filters.fav })}>
              <Icon name="star" size={14} />
              מועדפים
              <span>{page.counts.favorites}</span>
            </button>
          </div>

          <p className="mlib-found" role="status">
            {loading ? 'מחפשים…' : filtered ? (page.found === 0 ? 'לא נמצאו ניתוחים' : page.found === 1 ? 'נמצא ניתוח אחד' : `נמצאו ${page.found} ניתוחים`) : page.found === 1 ? 'ניתוח אחד בספרייה' : `${page.found} ניתוחים בספרייה`}
            {filtered && (
              <button type="button" className="crm-link mlib-clear" onClick={clear}>
                ניקוי הסינון
              </button>
            )}
          </p>

          {items.length === 0 && !loading ? (
            <div className="crm-empty mlib-empty">
              <Icon name="search" size={26} />
              <b>אין ניתוחים שמתאימים לסינון</b>
              <p>נסו מילה אחרת, או נקו את הסינון כדי לראות את כל הספרייה.</p>
              <button type="button" className="btn btn--sm btn--ghost-light" onClick={clear}>
                ניקוי הסינון
              </button>
            </div>
          ) : (
            <ul className="mlib-list" aria-busy={loading}>
              <li className="mlib-row mlib-head" aria-hidden="true">
                <span />
                <span>הניתוח</span>
                <span>סוג הסרטון</span>
                <span>מקור</span>
                <span>תאריך</span>
                <span>מצב</span>
                <span>פעולות</span>
              </li>
              {items.map((m) => {
                const shown = shownOf(m)
                const sub = m.summary || m.hook || (m.topic && m.topic !== m.title ? m.topic : '')
                return (
                  <li key={m.id} className={`mlib-row${m.favorite ? ' is-fav' : ''}`}>
                    <button type="button" className="mlib-star" aria-pressed={m.favorite} aria-label={m.favorite ? `הסרת ${m.title} מהמועדפים` : `הוספת ${m.title} למועדפים`} title={m.favorite ? 'הסרה מהמועדפים' : 'הוספה למועדפים'} onClick={() => void star(m)}>
                      <Icon name="star" size={18} />
                    </button>
                    <div className="mlib-row__main">
                      <Link className="mlib-row__title" to={`/business/content/modeling?id=${m.id}`}>
                        {m.title}
                      </Link>
                      {sub && <p className="mlib-row__sub">{sub}</p>}
                    </div>
                    <div className="mlib-row__meta">
                      <span className="mlib-row__type">{m.type ? TYPE_LABELS[m.type] : <span className="mlib-none">עוד לא ידוע</span>}</span>
                      <span className="mlib-row__source">
                        <Icon name={m.source === 'video' ? 'video' : 'file'} size={14} />
                        {m.source === 'video' ? 'וידאו' : 'תמלול'}
                      </span>
                      <time className="mlib-row__date" dateTime={m.createdAt}>
                        {day.format(new Date(m.createdAt))}
                      </time>
                    </div>
                    <span className={`mlib-state mlib-state--${shown}`}>
                      {shown === 'saved' && <Icon name="check" size={13} />}
                      {shown === 'failed' && <Icon name="alert" size={13} />}
                      {SHOWN[shown]}
                    </span>
                    <div className="mlib-row__actions">
                      {asking === m.id ? (
                        <>
                          <span className="mlib-ask">למחוק את הניתוח?</span>
                          <button type="button" className="btn btn--sm btn--ghost mlib-danger" onClick={() => void remove(m)}>
                            כן, למחוק
                          </button>
                          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking(null)}>
                            ביטול
                          </button>
                        </>
                      ) : (
                        <>
                          <Link className="btn btn--sm btn--ghost" to={`/business/content/modeling?id=${m.id}`}>
                            <Icon name="eye" size={15} /> לניתוח
                          </Link>
                          {m.contentId && (
                            <Link className="btn btn--sm btn--ghost" to={`/business/content?card=${m.contentId}`}>
                              <Icon name="cards" size={15} /> לפריט התוכן
                            </Link>
                          )}
                          {shown !== 'running' && (
                            <button type="button" className="mlib-trash" aria-label={`מחיקת ${m.title}`} title="מחיקה" onClick={() => setAsking(m.id)}>
                              <Icon name="trash" size={16} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {page.more && items.length > 0 && (
            <button type="button" className="btn btn--ghost mlib-more" onClick={() => void showMore()} disabled={moreBusy || loading}>
              {moreBusy ? <span className="spinner" /> : <Icon name="chevronDown" size={16} />} עוד ניתוחים
            </button>
          )}
        </section>
      )}
    </div>
  )
}
