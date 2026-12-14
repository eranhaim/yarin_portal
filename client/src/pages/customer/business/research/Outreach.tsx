import { useState } from 'react'
import { Icon } from '../../../../components/Icon'
import type { ResearchHome } from '../../../../lib/research'

// "איך משיגים שיחות": who to turn to, the first message and the follow-up. Yarin and Oran write these texts (the
// admin page "מחקר ושיחות"); nothing here is written by the program. A text that is not written yet is not shown.

export function Outreach({ home }: { home: ResearchHome }) {
  const { who, message, followUp } = home.outreach
  const empty = !who && !message && !followUp
  return (
    <div className="rs-out">
      {empty ? (
        <section className="panel">
          <div className="crm-empty rs-empty">
            <Icon name="send" size={28} />
            <b>הנוסחים בדרך</b>
            <p>ירין ואורן מוסיפים כאן למי לפנות, נוסח פנייה ונוסח פולואפ. בינתיים אפשר לתעד כל שיחה שכבר יש לכם, או להמשיך עם אווטאר ראשוני ולאמת אותו בהמשך.</p>
          </div>
        </section>
      ) : (
        <>
          {who && (
            <section className="panel rs-out__card">
              <h2>
                <Icon name="users" size={18} /> למי פונים
              </h2>
              <p className="rs-out__text">{who}</p>
            </section>
          )}
          {message && <CopyCard title="נוסח פנייה" icon="send" text={message} />}
          {followUp && <CopyCard title="נוסח פולואפ" icon="refresh" text={followUp} hint="למי שלא ענה אחרי כמה ימים." />}
        </>
      )}
      <section className="panel rs-out__card rs-out__tip">
        <h2>
          <Icon name="bulb" size={18} /> אין מספיק שיחות עדיין?
        </h2>
        <p className="rs-out__text">
          אפשר להמשיך עם אווטאר ראשוני שמסומן כהשערה, והאימות נשאר משימה פתוחה. כל שיחה שתתעדו בהמשך, גם שיחת מכירה, תעדכן את האווטאר.
        </p>
      </section>
    </div>
  )
}

function CopyCard({ title, icon, text, hint }: { title: string; icon: 'send' | 'refresh'; text: string; hint?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // No clipboard here (an old browser): the text can still be marked and copied by hand.
    }
  }
  return (
    <section className="panel rs-out__card">
      <header className="rs-out__head">
        <h2>
          <Icon name={icon} size={18} /> {title}
        </h2>
        <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void copy()}>
          <Icon name={copied ? 'check' : 'copy'} size={15} /> {copied ? 'הועתק' : 'העתקה'}
        </button>
      </header>
      {hint && <small className="rs-out__hint">{hint}</small>}
      <p className="rs-out__text rs-out__text--box">{text}</p>
      <small className="rs-out__hint">התאימו את הנוסח לשם של האדם ולקשר שלכם איתו לפני השליחה.</small>
    </section>
  )
}
