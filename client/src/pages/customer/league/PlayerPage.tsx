import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { REPORT_REASONS } from '../../../components/community/kinds'
import { Icon, type IconName } from '../../../components/Icon'
import { Mascot } from '../../../components/mascot/Mascot'
import { Modal } from '../../../components/Modal'
import { api, errorMessage } from '../../../lib/api'
import { formatDate } from '../../../lib/format'
import { SKILL_META } from '../../../lib/game'
import type { LeagueSeason, PlayerProfile, SkillKey, Tier } from '../../../lib/types'
import { monthName, PILLARS, PillarsBar, PlayerPic, points, TIER_LABEL, TierEmblem, TierPill, tierStyle } from './parts'
import './league.css'

// A player's card in the league (PDF task 25): the character, the field, what they can help with,
// the level, the skills and the badges. Never the phone, the e-mail, money or sales calls.

type Loaded = { player: PlayerProfile; tiers: Tier[]; season: LeagueSeason }

export function PlayerPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const publicView = params.get('view') === 'public'
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api<Loaded>(`/me/players/${id}${publicView ? '?view=public' : ''}`)
      .then((res) => {
        if (!live) return
        setData(res)
        setError(null)
      })
      .catch((err) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [id, publicView])

  if (error) {
    return (
      <div className="cx-empty">
        <Icon name="eyeOff" size={36} />
        <h2>הפרופיל לא זמין</h2>
        <p>{error}</p>
        <Link to="/league" className="btn btn--game">
          חזרה לליגה
        </Link>
      </div>
    )
  }
  if (!data || data.player.id !== id) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const { player: p } = data
  const togglePublic = () => setParams(publicView ? {} : { view: 'public' }, { replace: true })

  return (
    <div className="pl-page" style={tierStyle(p.tier.key)}>
      <div className="pl-nav">
        <Link to="/league" className="pl-back">
          <Icon name="chevronRight" size={18} /> לליגה
        </Link>
        {p.me && (
          <div className="pl-own">
            <button type="button" className={`btn btn--sm${publicView ? ' btn--game' : ''}`} onClick={togglePublic} aria-pressed={publicView}>
              <Icon name={publicView ? 'eyeOff' : 'eye'} size={15} /> {publicView ? 'חזרה לתצוגה שלי' : 'איך אחרים רואים אותי'}
            </button>
            <Link to="/league/profile" className="btn btn--sm">
              <Icon name="edit" size={15} /> עריכה ופרטיות
            </Link>
          </div>
        )}
      </div>

      {p.me && publicView && <p className="pl-notice">ככה המשתתפים האחרים רואים את הפרופיל שלכם.</p>}
      {p.me && (p.hidden || p.teamHidden) && (
        <p className="pl-notice is-warn">
          <Icon name="eyeOff" size={16} /> {p.teamHidden ? 'הצוות הסתיר את הפרופיל שלכם מהליגה.' : 'הפרופיל שלכם מוסתר: אחרים לא רואים אותו.'}
        </p>
      )}

      <Hero key={p.id} player={p} />

      <div className="pl-grid">
        {/* Two columns on a computer: the short panels together on one side, the long skills list on the other. */}
        <div className={`pl-stack${p.skills ? '' : ' is-wide'}`}>
          <ScorePanel player={p} />
          {p.journey && <JourneyPanel journey={p.journey} />}
          {p.seasons && <TrophyPanel seasons={p.seasons} />}
        </div>
        {p.skills && <SkillsPanel skills={p.skills} />}
        {p.badges && <BadgesPanel badges={p.badges} me={p.me && !publicView} />}
        {p.wins && p.wins.length > 0 && <WinsPanel wins={p.wins} />}
      </div>
    </div>
  )
}

// ---------- The top of the card ----------

function Hero({ player: p }: { player: PlayerProfile }) {
  const pic = <PlayerPic name={p.name} avatarUrl={p.avatarUrl} person={p.person} size={150} className="pl-hero__pic" />
  const top3 = p.season.rank !== null && p.season.rank <= 3
  // The photo or the initials stay until the 3D models are in (they can take a few seconds on a phone).
  const [ready, setReady] = useState(false)
  const onReady = useCallback(() => setReady(true), [])
  return (
    <section className="pl-hero">
      <div className="pl-hero__figure">
        <span className="pl-hero__glow" aria-hidden="true" />
        {/* The 3D character only for a player who designed one; otherwise the photo or the initials. */}
        {p.person ? (
          <>
            {!ready && pic}
            <Mascot className="pl-hero__mascot" look={p.look} pose={top3 ? 'cheer' : 'wave'} framing="full" onReady={onReady} />
          </>
        ) : (
          pic
        )}
        {p.person && p.avatarUrl && <PlayerPic name={p.name} avatarUrl={p.avatarUrl} person={null} size={54} className="pl-hero__face" />}
        <TierEmblem tier={p.tier.key} size={58} />
      </div>

      <div className="pl-hero__body">
        <span className="gta-eyebrow">
          <TierPill tier={p.tier.key} /> רמה {p.level.level}
        </span>
        <h1 className="pl-hero__name">{p.name}</h1>
        <p className="pl-hero__field">
          <Icon name="briefcase" size={16} />
          {p.field ? (p.field.text ? `${p.field.label} · ${p.field.text}` : p.field.label) : 'עוד לא בחר/ה תחום'}
        </p>

        <dl className="pl-stats">
          <div>
            <dt>מקום בעונה</dt>
            <dd>
              {p.season.rank ? `#${p.season.rank}` : '—'}
              <small>מתוך {p.players}</small>
            </dd>
          </div>
          <div>
            <dt>נקודות בעונה</dt>
            <dd>{points(p.season.score)}</dd>
          </div>
          <div>
            <dt>רצף</dt>
            <dd>
              <Icon name="flame" size={16} /> {p.streak.current}
              <small>שיא {p.streak.best}</small>
            </dd>
          </div>
          <div>
            <dt>רמה</dt>
            <dd>
              {p.level.level}
              <small>{points(p.xp)} XP</small>
            </dd>
          </div>
        </dl>

        {p.bio && <p className="pl-bio">{p.bio}</p>}
        {(p.canHelp || p.lookingFor) && (
          <div className="pl-asks">
            {p.canHelp && (
              <p>
                <b>
                  <Icon name="heart" size={15} /> יכול/ה לעזור ב:
                </b>{' '}
                {p.canHelp}
              </p>
            )}
            {p.lookingFor && (
              <p>
                <b>
                  <Icon name="search" size={15} /> מחפש/ת:
                </b>{' '}
                {p.lookingFor}
              </p>
            )}
          </div>
        )}
        {p.since && <p className="pl-since">בתוכנית מאז {formatDate(p.since)}</p>}

        {!p.me && <OtherActions player={p} />}
      </div>
    </section>
  )
}

function OtherActions({ player: p }: { player: PlayerProfile }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState<'report' | 'block' | null>(null)
  const [reason, setReason] = useState<string>(REPORT_REASONS[0])
  const [text, setText] = useState('')
  const [alsoBlock, setAlsoBlock] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const close = () => {
    setOpen(null)
    setError(null)
  }

  const report = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/me/players/${p.id}/report`, { method: 'POST', body: { reason: [reason, text.trim()].filter(Boolean).join(': ').slice(0, 300), block: alsoBlock } })
      if (alsoBlock) {
        navigate('/league', { replace: true })
        return
      }
      setDone(true)
      close()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const block = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/me/players/${p.id}/block`, { method: 'POST', body: { on: true } })
      navigate('/league', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="pl-actions">
      <Link to="/community" className="btn btn--game">
        <Icon name="chat" size={16} /> לכתוב בקהילה
      </Link>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen('report')} disabled={done}>
        <Icon name="flag" size={15} /> {done ? 'הדיווח נשלח לצוות' : 'דיווח'}
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen('block')}>
        <Icon name="eyeOff" size={15} /> חסימה
      </button>

      <Modal
        open={open === 'report'}
        onClose={close}
        title={`דיווח על הפרופיל של ${p.name}`}
        footer={
          <>
            <button type="button" className="btn" onClick={close}>
              ביטול
            </button>
            <button type="button" className="btn btn--primary" onClick={report} disabled={busy}>
              {busy ? 'שולח...' : 'שליחה לצוות'}
            </button>
          </>
        }
      >
        <p className="pl-modal__lead">רק ירין ואורן רואים את הדיווח. מי שדווח לא יודע מי דיווח.</p>
        <div className="lg-chips" role="radiogroup" aria-label="סיבה">
          {REPORT_REASONS.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} className={`lg-chip${reason === r ? ' is-on' : ''}`} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field__label">פרטים (לא חובה)</span>
          <textarea className="textarea" rows={3} maxLength={250} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="pl-check">
          <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} />
          לחסום גם: לא נראה אחד את השני בליגה
        </label>
        {error && <p className="alert alert--error">{error}</p>}
      </Modal>

      <Modal
        open={open === 'block'}
        onClose={close}
        title={`לחסום את ${p.name}?`}
        footer={
          <>
            <button type="button" className="btn" onClick={close}>
              ביטול
            </button>
            <button type="button" className="btn btn--primary" onClick={block} disabled={busy}>
              {busy ? 'חוסם...' : 'חסימה'}
            </button>
          </>
        }
      >
        <p className="pl-modal__lead">לא תראו אחד את השני בטבלאות ובפרופילים. החסימה לא משנה את המקומות של אף אחד, והצד השני לא מקבל הודעה. אפשר לבטל בכל רגע בהגדרות הפרופיל.</p>
        {error && <p className="alert alert--error">{error}</p>}
      </Modal>
    </div>
  )
}

// ---------- The panels ----------

function ScorePanel({ player: p }: { player: PlayerProfile }) {
  return (
    <section className="panel pl-panel pl-score">
      <h2 className="panel__title">
        <Icon name="gauge" size={19} /> הניקוד
      </h2>
      <div className="pl-score__row">
        <div>
          <span>העונה</span>
          <b>{points(p.season.score)}</b>
          <small>{p.season.activeDays} ימי פעילות</small>
        </div>
        <div>
          <span>כל הזמנים</span>
          <b>{points(p.all.score)}</b>
          <small>{p.all.rank ? `מקום ${p.all.rank}` : 'עוד בלי מקום'}</small>
        </div>
      </div>
      <PillarsBar pillars={p.season.pillars} />
      <ul className="lg-legend">
        {PILLARS.map((pl) => (
          <li key={pl.key}>
            <i style={{ background: pl.color }} aria-hidden="true" />
            {pl.label} <b>{points(p.season.pillars[pl.key])}</b>
          </li>
        ))}
      </ul>
      {p.tier.next ? (
        <p className="pl-score__next">
          עוד {points(p.tier.next.min - p.season.score)} נק׳ לדרגת {p.tier.next.label}
        </p>
      ) : (
        <p className="pl-score__next">בדרגה הגבוהה ביותר בעונה הזאת</p>
      )}
    </section>
  )
}

function SkillsPanel({ skills }: { skills: NonNullable<PlayerProfile['skills']> }) {
  const sorted = [...skills].sort((a, b) => b.points - a.points)
  return (
    <section className="panel pl-panel pl-skills">
      <h2 className="panel__title">
        <Icon name="star" size={19} /> מיומנויות
      </h2>
      <ul>
        {sorted.map((s) => {
          const meta = SKILL_META[s.key as SkillKey]
          // The bar is the way to the top level; the marks between the steps are the levels.
          const step = s.nextAt === null ? 0 : (s.points - s.floor) / Math.max(1, s.nextAt - s.floor)
          const mastery = s.nextAt === null ? 1 : (s.level - 1 + step) / Math.max(1, s.max - 1)
          return (
            <li key={s.key} style={{ '--sk': meta?.color ?? '#6aaaf4', '--steps': Math.max(1, s.max - 1) } as CSSProperties}>
              <span className="pl-skills__icon">
                <Icon name={meta?.icon ?? 'star'} size={15} />
              </span>
              <span className="pl-skills__name">{s.label}</span>
              <span className="pl-skills__bar" aria-hidden="true">
                <span style={{ width: `${s.points === 0 ? 0 : Math.max(3, mastery * 100)}%` }} />
              </span>
              <span className="pl-skills__level">
                רמה {s.level}
                <small>/{s.max}</small>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function JourneyPanel({ journey: j }: { journey: NonNullable<PlayerProfile['journey']> }) {
  const share = j.levels ? j.levelsDone / j.levels : 0
  return (
    <section className="panel pl-panel pl-journey">
      <h2 className="panel__title">
        <Icon name="map" size={19} /> המסע בתוכנית
      </h2>
      <div className="pl-journey__ring" style={{ '--p': share } as CSSProperties}>
        <b>
          {j.levelsDone}/{j.levels}
        </b>
        <small>שלבים</small>
      </div>
      <ul className="pl-journey__facts">
        <li>
          <Icon name="flag" size={15} /> {j.finished ? 'סיים/ה את כל התוכנית!' : j.current ? `עכשיו: ${j.current}` : 'בתחילת הדרך'}
        </li>
        {j.zone?.title && (
          <li>
            <Icon name="pin" size={15} /> באזור: {j.zone.title}
          </li>
        )}
        {j.zonesTotal > 1 && (
          <li>
            <Icon name="compass" size={15} /> {j.zonesReached} מתוך {j.zonesTotal} אזורים במפה
          </li>
        )}
      </ul>
    </section>
  )
}

function BadgesPanel({ badges, me }: { badges: NonNullable<PlayerProfile['badges']>; me: boolean }) {
  const earned = badges.filter((b) => b.earned).length
  return (
    <section className="panel pl-panel pl-badges">
      <h2 className="panel__title">
        <Icon name="medal" size={19} /> תגים
        <small>{me ? `${earned} מתוך ${badges.length}` : earned}</small>
      </h2>
      {badges.length === 0 ? (
        <p className="pl-muted">עוד אין תגים. הם מגיעים עם המשימות, ההתמדה והפרגונים.</p>
      ) : (
        <ul>
          {badges.map((b) => (
            <li key={b.key} className={b.earned ? 'is-earned' : 'is-locked'} title={b.hint}>
              <span className="pl-badges__icon">
                <Icon name={(b.earned ? b.icon : 'lock') as IconName} size={20} />
              </span>
              <b>{b.label}</b>
              <small>{b.hint}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function TrophyPanel({ seasons }: { seasons: NonNullable<PlayerProfile['seasons']> }) {
  return (
    <section className="panel pl-panel pl-trophies">
      <h2 className="panel__title">
        <Icon name="trophy" size={19} /> ארון הגביעים
      </h2>
      {seasons.length === 0 ? (
        <p className="pl-muted">העונה הראשונה עוד לא נגמרה. בסוף החודש התוצאה תישמר כאן.</p>
      ) : (
        <ul>
          {seasons.map((s) => (
            <li key={s.month} style={tierStyle(s.tier)}>
              <TierEmblem tier={s.tier} size={40} label={false} />
              <span>
                <b>{monthName(s.month)}</b>
                <small>
                  {TIER_LABEL[s.tier]} · {points(s.score)} נק׳
                </small>
              </span>
              <span className="pl-trophies__rank">
                {s.rank === 1 && <Icon name="crown" size={15} />}
                {s.rank ? `#${s.rank}` : '—'}
                <small>מתוך {s.players}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function WinsPanel({ wins }: { wins: NonNullable<PlayerProfile['wins']> }) {
  return (
    <section className="panel pl-panel pl-wins">
      <h2 className="panel__title">
        <Icon name="sparkles" size={19} /> הצלחות מהקהילה
      </h2>
      <ul>
        {wins.map((w) => (
          <li key={w.id}>
            <p>{w.text}</p>
            <small>
              {formatDate(w.at)}
              {w.cheers > 0 && (
                <>
                  {' · '}
                  <Icon name="heart" size={12} /> {w.cheers}
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
    </section>
  )
}

