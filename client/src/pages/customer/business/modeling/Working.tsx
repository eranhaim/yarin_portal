import { useEffect, useState, type CSSProperties } from 'react'
import { Icon } from '../../../../components/Icon'
import type { Modeling } from '../../../../lib/modeling'

// The work runs on the server in three real stages: reading the video (frames and speech), the breakdown, and the
// personal script. Yarin's eight steps are shown under their stage: a stage that ended is ticked, the steps of the
// stage that runs now are all "in work" (the server does them in one go, so the page does not pretend to know which
// of them is done), and the rest wait.

type Stage = 'read' | 'analysis' | 'script'
const STAGES: Stage[] = ['read', 'analysis', 'script']

const STEPS: { stage: Stage; video: string; text: string }[] = [
  { stage: 'read', video: 'קוראים את הסרטון', text: 'קוראים את הטקסט שהדבקתם' },
  { stage: 'read', video: 'מתמללים את המלל', text: 'מחלקים את המלל לקטעים' },
  { stage: 'analysis', video: 'מתרגמים לעברית', text: 'מתרגמים לעברית' },
  { stage: 'analysis', video: 'מנתחים את ההוק והמבנה', text: 'מנתחים את ההוק והמבנה' },
  { stage: 'analysis', video: 'מנתחים את הצילום והעריכה', text: 'בודקים מה אפשר לדעת על הצילום והעריכה' },
  { stage: 'analysis', video: 'מזהים את העקרונות השיווקיים', text: 'מזהים את העקרונות השיווקיים' },
  { stage: 'script', video: 'מתאימים לקהל היעד שלכם', text: 'מתאימים לקהל היעד שלכם' },
  { stage: 'script', video: 'בונים תסריט אישי מוכן לצילום', text: 'בונים תסריט אישי מוכן לצילום' },
]

export function Working({ m }: { m: Modeling }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const passed = Math.max(0, (now - new Date(m.stepAt).getTime()) / 1000)
  const video = m.source === 'video'
  const stage: Stage = m.status === 'writing' ? (m.phase === 'script' ? 'script' : 'analysis') : 'read'
  // Each stage has its part of the bar; inside a stage the bar moves by the server's progress, or by the clock.
  const inside =
    stage === 'read' ? Math.max(m.progress, Math.min(0.9, passed / Math.max(20, m.eta))) : stage === 'analysis' ? Math.min(0.95, passed / 110) : Math.min(0.95, passed / 80)
  const [from, to] = stage === 'read' ? [0.03, 0.3] : stage === 'analysis' ? (video ? [0.3, 0.7] : [0.08, 0.6]) : video ? [0.7, 1] : [0.6, 1]
  const share = from + (to - from) * inside
  const at = STAGES.indexOf(stage)
  return (
    <section className="panel mdr-working" aria-labelledby="mdr-working-title">
      <h2 id="mdr-working-title">עובדים על זה…</h2>
      <div className="mdl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label="התקדמות העבודה">
        <i style={{ '--p': `${Math.round(Math.max(0.03, Math.min(1, share)) * 100)}%` } as CSSProperties} />
      </div>
      <ol className="mdr-steps">
        {STEPS.map((step, i) => {
          const order = STAGES.indexOf(step.stage)
          const state = order < at ? 'done' : order === at ? 'now' : 'wait'
          return (
            <li key={i} className={`mdr-steps__item is-${state}`}>
              <span className="mdr-steps__mark" aria-hidden="true">
                {state === 'done' ? <Icon name="check" size={14} /> : state === 'now' ? <span className="spinner" /> : null}
              </span>
              <span>
                {video ? step.video : step.text}
                <span className="visually-hidden">{state === 'done' ? ' (הסתיים)' : state === 'now' ? ' (בעבודה עכשיו)' : ' (ממתין)'}</span>
              </span>
            </li>
          )
        })}
      </ol>
      <p className="mdr-working__note">זה לוקח בערך שתיים עד ארבע דקות. אפשר לצאת ולחזור: התוצאה תחכה כאן, ברשימת הדוגמנויות.</p>
    </section>
  )
}
