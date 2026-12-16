import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { CustomerSelf, MyPlan } from '../../lib/types'
import { Icon, type IconName } from '../Icon'
import { Modal } from '../Modal'
import './PortalTour.css'

// The portal tour for new customers: one screen of the portal per step, with a short text and a button that opens
// that screen. It opens by itself once, on the "now" screen, for a customer who has not finished a task yet.
// "See the screen" leaves a small pill at the bottom that brings the tour back. The help drawer opens it again
// at any time (window event 'yp:tour'). The place in the tour is kept in this browser only.

type Step = { key: string; icon: IconName; title: string; text: string; route?: string }

const STEPS: Step[] = [
  {
    key: 'welcome',
    icon: 'sparkles',
    title: 'ברוכים הבאים לסקיל אורגני',
    text: 'הפורטל הוא הליווי העסקי של ירין ואורן. בכל רגע מחכה לכם משימה אחת ברורה. הסיור לוקח בערך דקה.',
  },
  {
    key: 'now',
    icon: 'map',
    title: 'המשימה שלכם עכשיו',
    text: 'במסך "עכשיו" תמיד מחכה המשימה הבאה. משימות המשך מירין ואורן מופיעות שם ראשונות.',
    route: '/map',
  },
  {
    key: 'diagnosis',
    icon: 'target',
    title: 'אבחון העסק',
    text: 'בערך 8 דקות של שאלות על העסק. ממנו נבנה המסלול האישי: מה עוצר את העסק עכשיו ושלוש עדיפויות ל-90 יום.',
    route: '/diagnosis',
  },
  {
    key: 'learning',
    icon: 'star',
    title: 'שיעורים ודפי עבודה',
    text: 'בכל שיעור צופים בסרטון וממלאים דף עבודה על העסק שלכם. השלב הבא נפתח אחרי הקודם.',
    route: '/learning',
  },
  {
    key: 'review',
    icon: 'check',
    title: 'משוב על כל עבודה',
    text: 'הבוחן קורא כל דף עבודה ומחזיר משוב: מה כבר טוב ומה עוד לתקן. לכל תיקון יש הצעה מוכנה או שאלה אחת.',
  },
  {
    key: 'coaching',
    icon: 'calendar',
    title: 'הפגישות עם ירין ואורן',
    text: 'הפגישות הקרובות, הסיכומים ומשימות ההמשך מכל פגישה נמצאים במקום אחד.',
    route: '/coaching',
  },
  {
    key: 'business',
    icon: 'chart',
    title: 'העסק במספרים',
    text: 'מדד העסק, מכירות (CRM), כספים, תוכן ובוסטים. עדכון קבוע מראה לכם כמה העסק גדל.',
    route: '/business',
  },
  {
    key: 'coach',
    icon: 'brain',
    title: 'מאמני ה-AI',
    text: 'מאמנים שמכירים את העסק שלכם. אפשר לשאול אותם, לתרגל שיחת מכירה ולנתח הודעות DM.',
    route: '/coach',
  },
  {
    key: 'community',
    icon: 'chat',
    title: 'הקהילה',
    text: 'חדרי השיחה של המשתתפים וקיר ההצלחות. שם שואלים, משתפים ומצטרפים לאתגרים.',
    route: '/community',
  },
  {
    key: 'league',
    icon: 'medal',
    title: 'הליגה',
    text: 'שיעורים, עבודות ועדכונים מביאים נקודות. בליגה רואים את הדרגה שלכם בין המשתתפים.',
    route: '/league',
  },
  {
    key: 'rewards',
    icon: 'trophy',
    title: 'פרסים וחבר מביא חבר',
    text: 'קישור אישי להזמנת חברים, ופרסים שנפתחים לאורך הדרך.',
    route: '/rewards',
  },
  {
    key: 'library',
    icon: 'video',
    title: 'הספרייה',
    text: 'כל השיעורים המוקלטים וכל קבצי התוכנית במקום אחד.',
    route: '/library',
  },
  {
    key: 'character',
    icon: 'image',
    title: 'הדמות וההגדרות',
    text: 'התמונה שלכם למעלה פותחת את מסך הדמות: תמונת פרופיל, הדמות שלכם וההודעות בוואטסאפ.',
    route: '/character',
  },
  {
    key: 'help',
    icon: 'bulb',
    title: 'עזרה בכל רגע',
    text: 'כפתור "עזרה" בצד המסך עונה על כל שאלה של "איך עושים". ועדי זמינה לכם בוואטסאפ.',
  },
]

type Saved = { step: number; status: 'open' | 'paused' | 'done' }

const storeKey = (customerId: string) => `yp:tour:${customerId}`

function load(customerId: string): Saved | null {
  try {
    const raw = localStorage.getItem(storeKey(customerId))
    const saved = raw ? (JSON.parse(raw) as Saved) : null
    return saved && typeof saved.step === 'number' && ['open', 'paused', 'done'].includes(saved.status) ? saved : null
  } catch {
    return null
  }
}

function save(customerId: string, saved: Saved) {
  try {
    localStorage.setItem(storeKey(customerId), JSON.stringify(saved))
  } catch {
    // Storage blocked: the tour still works on this page.
  }
}

export function PortalTour({ me, plan }: { me: CustomerSelf; plan: MyPlan | null }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const steps = useMemo(() => STEPS.filter((s) => s.key !== 'league' || plan?.league === true), [plan?.league])
  const [state, setState] = useState<Saved | null>(() => load(me.id))
  const last = steps.length - 1
  const step = Math.min(state?.step ?? 0, last)

  const update = (next: Saved) => {
    setState(next)
    save(me.id, next)
  }

  // The first visit: a new customer (no finished task yet) on the "now" screen.
  const isNew = !plan || !plan.chapters.some((c) => c.tasks.some((t) => t.completed))
  useEffect(() => {
    if (state || me.mustChangePassword || !isNew || pathname !== '/map') return
    const timer = window.setTimeout(() => {
      const next: Saved = { step: 0, status: 'open' }
      setState(next)
      save(me.id, next)
    }, 900)
    return () => window.clearTimeout(timer)
  }, [state, me.id, me.mustChangePassword, isNew, pathname])

  useEffect(() => {
    const onOpen = () => setState((s) => {
      const next: Saved = { step: s && s.status !== 'done' ? s.step : 0, status: 'open' }
      save(me.id, next)
      return next
    })
    window.addEventListener('yp:tour', onOpen)
    return () => window.removeEventListener('yp:tour', onOpen)
  }, [me.id])

  if (!state || state.status === 'done') return null
  const current = steps[step]

  if (state.status === 'paused') {
    return (
      <div className="tour-pill" role="status">
        <button type="button" className="tour-pill__go" onClick={() => update({ step, status: 'open' })}>
          <Icon name="compass" size={16} /> להמשיך בסיור <small>{step + 1}/{steps.length}</small>
        </button>
        <button type="button" className="tour-pill__x" onClick={() => update({ step, status: 'done' })} aria-label="סגירת הסיור">
          <Icon name="x" size={14} />
        </button>
      </div>
    )
  }

  const finish = () => {
    update({ step: last, status: 'done' })
    navigate('/map')
  }

  return (
    <Modal
      open
      onClose={() => update({ step, status: 'paused' })}
      title="סיור בפורטל"
      footer={
        <div className="tour-actions">
          {step > 0 && (
            <button type="button" className="btn btn--ghost" onClick={() => update({ step: step - 1, status: 'open' })}>
              הקודם
            </button>
          )}
          {current.route && current.route !== pathname && (
            <button
              type="button"
              className="btn btn--outline"
              onClick={() => {
                update({ step, status: 'paused' })
                navigate(current.route as string)
              }}
            >
              לראות את המסך
            </button>
          )}
          {step < last ? (
            <button type="button" className="btn btn--primary" onClick={() => update({ step: step + 1, status: 'open' })}>
              הבא
            </button>
          ) : (
            <button type="button" className="btn btn--primary" onClick={finish}>
              מתחילים
            </button>
          )}
        </div>
      }
    >
      <div className="tour-step" key={current.key}>
        <span className="tour-step__icon" aria-hidden="true">
          <Icon name={current.icon} size={30} />
        </span>
        <small className="tour-step__count">
          {step + 1} מתוך {steps.length}
        </small>
        <h3>{current.title}</h3>
        <p>{current.text}</p>
        <div className="tour-dots" aria-hidden="true">
          {steps.map((s, i) => (
            <span key={s.key} className={i === step ? 'is-on' : i < step ? 'is-done' : ''} />
          ))}
        </div>
      </div>
    </Modal>
  )
}
