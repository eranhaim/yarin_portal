import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import type { BoardRow, League } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import { MoveMark, monthName, PILLARS, PillarsBar, PlayerPic, plus, points, TIER_COLOR, TIER_LABEL, TierEmblem, TierPill, tierStyle } from './parts'
import './league.css'

// The league (PDF tasks 23 and 25): the participants of the plan compete on what they do, never on money.
// The season is the calendar month; a tier comes from the points, so everybody who works can reach gold.
// The customer's own place is always in sight: in the card at the top and in a bar when their row is out of view.

type Board = 'season' | 'all'
type OnLeague = Extract<League, { on: true }>

export function LeaguePage() {
  const { me: self } = useCustomer()
  const [league, setLeague] = useState<League | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [board, setBoard] = useState<Board>('season')
  const [query, setQuery] = useState('')
  const [field, setField] = useState<string | null>(null)
  // My card in view: then the bar with my row is not needed.
  const [meCard, setMeCard] = useState<HTMLDivElement | null>(null)
  const [meCardInView, setMeCardInView] = useState(true)
  useEffect(() => {
    if (!meCard) return
    const observer = new IntersectionObserver(([entry]) => setMeCardInView(Boolean(entry?.isIntersecting)))
    observer.observe(meCard)
    return () => observer.disconnect()
  }, [meCard])

  const load = useCallback(() => {
    api<League>('/me/league')
      .then(setLeague)
      .catch((err) => setError(errorMessage(err)))
  }, [])
  useEffect(load, [load])

  if (error) {
    return (
      <div className="cx-empty">
        <Icon name="alert" size={36} />
        <h2>הליגה לא נטענה</h2>
        <p>{error}</p>
      </div>
    )
  }
  if (!league) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }
  if (!league.on) {
    return (
      <div className="cx-empty">
        <Icon name="trophy" size={40} />
        <h2>{league.reason === 'off' ? 'הליגה סגורה כרגע' : 'הליגה תיפתח עם התוכנית'}</h2>
        <p>{league.reason === 'off' ? 'ירין ואורן יפתחו אותה בקרוב. בינתיים כל מה שאתם עושים בתוכנית נספר.' : 'ברגע שתשובצו לתוכנית תוכלו להתחרות עם שאר המשתתפים.'}</p>
      </div>
    )
  }

  const rows = league.boards[board]
  const filtered = rows.filter((r) => (!field || r.field?.key === field) && (!query.trim() || `${r.name} ${r.field?.label ?? ''} ${r.field?.text ?? ''}`.includes(query.trim())))
  const searching = Boolean(field || query.trim())
  const podium = searching ? [] : rows.filter((r) => r.rank !== null && r.rank <= 3).slice(0, 3)
  const list = searching || podium.length < 3 ? filtered : filtered.filter((r) => !podium.includes(r))

  return (
    <div className="lg-page">
      <header className="page-head lg-head">
        <span className="gta-eyebrow">
          עונת {monthName(league.season.month)} · {league.season.daysLeft === 0 ? 'היום האחרון!' : `נשארו ${league.season.daysLeft} ימים`}
        </span>
        <h1 className="gta-title">הליגה</h1>
        <p>מתחרים על עשייה, לא על כסף. כל חודש עונה חדשה, וכולם מתחילים מאפס.</p>
      </header>

      {!league.me.introSeen && <Intro fieldSet={league.me.fieldSet} onDone={load} />}

      <div className="lg-layout">
        <div className="lg-layout__me" ref={setMeCard}>
          <MeCard league={league} photoUrl={self.avatarUrl} />
        </div>

        <div className="lg-layout__main">
          {league.hot.length > 0 && (
            <section className="lg-hot" aria-label="בוערים השבוע">
              <h2>
                <Icon name="flame" size={17} /> בוערים השבוע
              </h2>
              <div className="lg-hot__list">
                {league.hot.map((r) => (
                  <Link key={r.id} to={`/players/${r.id}`} className={`lg-hot__item${r.me ? ' is-me' : ''}`}>
                    <PlayerPic name={r.name} avatarUrl={r.avatarUrl} person={r.person} size={34} />
                    <span>
                      <b>{r.name}</b>
                      <small>{plus(r.score)} השבוע</small>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <div className="lg-tabs" role="tablist" aria-label="טבלה">
            <button type="button" role="tab" aria-selected={board === 'season'} onClick={() => setBoard('season')}>
              <Icon name="calendar" size={16} /> העונה
            </button>
            <button type="button" role="tab" aria-selected={board === 'all'} onClick={() => setBoard('all')}>
              <Icon name="trophy" size={16} /> כל הזמנים
            </button>
          </div>

          {podium.length === 3 && <Podium rows={podium} />}

          <div className="lg-filters">
            <label className="lg-search">
              <Icon name="search" size={17} />
              <input className="input" type="search" placeholder="חיפוש לפי שם או תחום" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש משתתפים" />
            </label>
            {league.fields.length > 1 && (
              <div className="lg-chips" role="group" aria-label="סינון לפי תחום">
                <button type="button" className={`lg-chip${field === null ? ' is-on' : ''}`} aria-pressed={field === null} onClick={() => setField(null)}>
                  כל התחומים
                </button>
                {league.fields.map((f) => (
                  <button key={f.key} type="button" className={`lg-chip${field === f.key ? ' is-on' : ''}`} aria-pressed={field === f.key} onClick={() => setField(field === f.key ? null : f.key)}>
                    {f.label} <small>{f.count}</small>
                  </button>
                ))}
              </div>
            )}
          </div>

          <BoardList rows={list} all={rows} searching={searching} board={board} barOff={meCardInView} />
        </div>

        <aside className="lg-layout__side">
          <TierLadder league={league} />
          <HowPoints league={league} />
        </aside>
      </div>
    </div>
  )
}

// ---------- The welcome card ----------

function Intro({ fieldSet, onDone }: { fieldSet: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const done = () => {
    setBusy(true)
    api('/me/league/intro', { method: 'POST' })
      .catch(() => undefined)
      .finally(onDone)
  }
  return (
    <section className="panel lg-intro">
      <div className="lg-intro__badge" aria-hidden="true">
        <Icon name="trophy" size={30} />
      </div>
      <div className="lg-intro__body">
        <h2>ברוכים הבאים לליגה</h2>
        <ul>
          <li>
            <Icon name="target" size={16} /> מתחרים על עשייה: למידה, עבודות שירין ואורן אישרו, התמדה וקהילה.
          </li>
          <li>
            <Icon name="medal" size={16} /> הדרגה נקבעת לפי הנקודות ולא לפי המקום. כל מי שעובד יכול להגיע לזהב.
          </li>
          <li>
            <Icon name="lock" size={16} /> המשתתפים רואים רק שם פרטי ואות, תחום, רמה והישגים. לא טלפון, לא אימייל ולא כסף.
          </li>
        </ul>
        <div className="lg-intro__actions">
          <Link to="/league/profile" className={`btn ${fieldSet ? '' : 'btn--game'}`}>
            <Icon name="edit" size={16} /> {fieldSet ? 'עריכת הפרופיל' : 'בחירת תחום ותמונה'}
          </Link>
          <button type="button" className={`btn ${fieldSet ? 'btn--game' : ''}`} onClick={done} disabled={busy}>
            הבנתי, יאללה
          </button>
        </div>
      </div>
    </section>
  )
}

// ---------- My place ----------

function MeCard({ league, photoUrl }: { league: OnLeague; photoUrl: string | null }) {
  const { me } = league
  const row = league.boards.season.find((r) => r.me)
  const tier = me.season.tier
  const ranked = league.boards.season.filter((r) => r.rank !== null).length
  const toNext = tier.next ? tier.next.min - me.season.score : 0
  const progress = tier.next ? (me.season.score - tier.min) / (tier.next.min - tier.min) : 1

  return (
    <section className="lg-me" style={tierStyle(tier.key)}>
      {(me.hidden || me.teamHidden) && (
        <p className="lg-me__note" role="note">
          <Icon name="eyeOff" size={16} />
          {me.teamHidden ? 'הצוות הסתיר את הפרופיל שלכם מהליגה. לשאלות כתבו לצוות.' : 'יצאתם מהליגה: אחרים לא רואים אתכם בטבלה. אפשר לחזור בהגדרות.'}
        </p>
      )}
      <div className="lg-me__top">
        <PlayerPic name={me.name} avatarUrl={row ? row.avatarUrl : photoUrl} person={row?.person ?? null} size={52} className="lg-me__pic" />
        <div className="lg-me__who">
          <b>{me.name}</b>
          <span>
            רמה {me.level.level}
            {me.streak.current > 0 && (
              <>
                {' · '}
                <Icon name="flame" size={13} /> {me.streak.current} ימים ברצף
              </>
            )}
          </span>
        </div>
        <div className="lg-me__rank">
          {me.season.rank ? (
            <>
              <b>#{me.season.rank}</b>
              <small>מתוך {ranked}</small>
              <MoveMark move={me.season.move} />
            </>
          ) : (
            <small>עוד לא בטבלה</small>
          )}
        </div>
      </div>

      <div className="lg-me__tier">
        <TierEmblem tier={tier.key} size={54} />
        <div className="lg-me__tier-text">
          <span>דרגת העונה</span>
          <b>{tier.label}</b>
          <div className="lg-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="התקדמות לדרגה הבאה">
            <span style={{ width: `${Math.max(3, Math.min(100, progress * 100))}%` }} />
          </div>
          <small>{tier.next ? `עוד ${points(toNext)} נק׳ ל${tier.next.label}` : 'הדרגה הגבוהה ביותר!'}</small>
        </div>
        <div className="lg-me__score">
          <b>{points(me.season.score)}</b>
          <small>נקודות בעונה</small>
        </div>
      </div>

      <PillarsBar pillars={me.season.pillars} />
      <ul className="lg-legend">
        {PILLARS.map((p) => (
          <li key={p.key}>
            <i style={{ background: p.color }} aria-hidden="true" />
            {p.label} <b>{points(me.season.pillars[p.key])}</b>
          </li>
        ))}
      </ul>

      <div className="lg-me__foot">
        <span>
          כל הזמנים: <b>{me.all.rank ? `מקום ${me.all.rank}` : '—'}</b> · {points(me.all.score)} נק׳
        </span>
        <div className="lg-me__links">
          <Link to={`/players/${me.id}`} className="btn btn--sm">
            <Icon name="eye" size={15} /> הפרופיל שלי
          </Link>
          <Link to="/league/profile" className="btn btn--sm" aria-label="עריכה ופרטיות" title="עריכה ופרטיות">
            <Icon name="edit" size={15} /> פרטיות
          </Link>
        </div>
      </div>
    </section>
  )
}

// ---------- The board ----------

function Podium({ rows }: { rows: BoardRow[] }) {
  // Second, first, third: the winner stands in the middle.
  const order = [rows[1], rows[0], rows[2]].filter((r): r is BoardRow => Boolean(r))
  return (
    <ol className="lg-podium" aria-label="שלושת הראשונים">
      {order.map((r) => (
        <li key={r.id} className={`lg-podium__spot is-${r.rank}${r.me ? ' is-me' : ''}`} style={tierStyle(r.tier)}>
          <Link to={`/players/${r.id}`}>
            {r.rank === 1 && <Icon name="crown" size={26} className="lg-podium__crown" />}
            <PlayerPic name={r.name} avatarUrl={r.avatarUrl} person={r.person} size={r.rank === 1 ? 74 : 58} className="lg-podium__pic" />
            <b className="lg-podium__name">{r.name}</b>
            <span className="lg-podium__score">{points(r.score)} נק׳</span>
            <span className="lg-podium__block">
              <span>{r.rank}</span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  )
}

function BoardList({ rows, all, searching, board, barOff }: { rows: BoardRow[]; all: BoardRow[]; searching: boolean; board: Board; barOff: boolean }) {
  const mine = all.find((r) => r.me) ?? null
  const ref = useRef<HTMLLIElement | null>(null)
  const [inView, setInView] = useState(true)
  const listed = useMemo(() => rows.some((r) => r.me), [rows])

  useEffect(() => {
    const el = ref.current
    if (!el || !listed) {
      setInView(false)
      return
    }
    const observer = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { rootMargin: '0px 0px -70px 0px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [listed, rows])

  if (rows.length === 0) {
    return (
      <div className="lg-empty">
        <Icon name={searching ? 'search' : 'flag'} size={26} />
        <p>{searching ? 'אין משתתפים שמתאימים לחיפוש.' : 'עוד אין נקודות בטבלה. הפעולה הראשונה שלכם בתוכנית תכניס אתכם למקום הראשון.'}</p>
      </div>
    )
  }

  return (
    <>
      <ol className="lg-board" aria-label={board === 'season' ? 'טבלת העונה' : 'טבלת כל הזמנים'}>
        {rows.map((r) => (
          <li key={r.id} ref={r.me ? ref : undefined}>
            <Row row={r} />
          </li>
        ))}
      </ol>
      {mine && !inView && !barOff && mine.rank !== null && (
        <div className="lg-mebar">
          <Row row={mine} />
        </div>
      )}
    </>
  )
}

function Row({ row: r }: { row: BoardRow }) {
  return (
    <Link to={`/players/${r.id}`} className={`lg-row${r.me ? ' is-me' : ''}`} style={tierStyle(r.tier)}>
      <span className="lg-row__place">
        <span className="lg-row__rank">{r.rank ?? '–'}</span>
        <MoveMark move={r.move} />
      </span>
      <PlayerPic name={r.name} avatarUrl={r.avatarUrl} person={r.person} size={42} className="lg-row__pic" />
      <span className="lg-row__who">
        <b>
          <span className="lg-row__name">{r.name}</span>
          {r.me && <em>אתם</em>}
          {r.streak > 1 && (
            <span className="lg-row__streak" title={`${r.streak} ימים ברצף`}>
              <Icon name="flame" size={13} />
              {r.streak}
            </span>
          )}
        </b>
        <span className="lg-row__sub">
          <TierPill tier={r.tier} />
          <span className="lg-row__field">{r.field ? r.field.text || r.field.label : 'תחום לא נבחר'}</span>
        </span>
      </span>
      <span className="lg-row__level" title="רמה במשחק">
        <small>רמה</small>
        <b>{r.level}</b>
      </span>
      <span className="lg-row__score">
        <b>{points(r.score)}</b>
        <small>נק׳</small>
      </span>
    </Link>
  )
}

// ---------- The tiers and the rules ----------

function TierLadder({ league }: { league: OnLeague }) {
  const counts = new Map<string, number>()
  for (const r of league.boards.season) counts.set(r.tier, (counts.get(r.tier) ?? 0) + 1)
  const mine = league.me.season.tier.key
  return (
    <section className="panel lg-ladder">
      <h2 className="panel__title">
        <Icon name="medal" size={19} /> דרגות העונה
      </h2>
      <p className="lg-side__lead">הדרגה תלויה בנקודות שלכם בלבד, לא במקום. בתחילת כל חודש מתחילים שוב מברונזה.</p>
      <ol>
        {[...league.tiers].reverse().map((t) => (
          <li key={t.key} className={t.key === mine ? 'is-mine' : ''} style={{ '--tc': TIER_COLOR[t.key] } as CSSProperties}>
            <TierEmblem tier={t.key} size={30} label={false} />
            <b>{TIER_LABEL[t.key]}</b>
            <span>{t.min === 0 ? 'מההתחלה' : `מ-${points(t.min)}`}</span>
            {t.key === mine ? <em>אתם כאן</em> : counts.get(t.key) ? <small>{counts.get(t.key)} משתתפים</small> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

function HowPoints({ league }: { league: OnLeague }) {
  const p = league.points
  return (
    <section className="panel lg-how">
      <h2 className="panel__title">
        <Icon name="bulb" size={19} /> איך צוברים נקודות
      </h2>
      <ul>
        <li>
          <span className="lg-how__icon" style={{ background: PILLARS[0]!.color }}>
            <Icon name="star" size={15} />
          </span>
          <span>
            <b>למידה</b> כל נקודת למידה (שיעורים, משימות, בחנים ושיחות עם מאמנים) שווה נקודה.
          </span>
        </li>
        <li>
          <span className="lg-how__icon" style={{ background: PILLARS[1]!.color }}>
            <Icon name="check" size={15} />
          </span>
          <span>
            <b>עבודות</b> {plus(p.approvedWork)} על עבודה שירין או אורן אישרו, {plus(p.followDone)} על משימת המשך שהושלמה, {plus(p.practiceDone)} על תרגול של מאמן.
          </span>
        </li>
        <li>
          <span className="lg-how__icon" style={{ background: PILLARS[2]!.color }}>
            <Icon name="flame" size={15} />
          </span>
          <span>
            <b>התמדה</b> {plus(p.activeDay)} על כל יום שעשיתם בו משהו בתוכנית.
          </span>
        </li>
        <li>
          <span className="lg-how__icon" style={{ background: PILLARS[3]!.color }}>
            <Icon name="heart" size={15} />
          </span>
          <span>
            <b>קהילה</b> הודעה {plus(p.message)} (עד {p.messageCap} בחודש), סיפור הצלחה {plus(p.success)} (עד {p.successCap}), אתגר {plus(p.challenge)} (עד {p.challengeCap}), פרגון שקיבלתם {plus(p.cheer)} (עד {p.cheerCap}).
          </span>
        </li>
      </ul>
      <p className="lg-how__money">
        <Icon name="lock" size={15} /> כסף לא נספר: הכנסות, מכירות ופרסים נשארים פרטיים ולא משנים את הליגה.
      </p>
    </section>
  )
}
