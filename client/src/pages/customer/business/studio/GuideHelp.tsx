import { Icon } from '../../../../components/Icon'
import { Modal } from '../../../../components/Modal'
import { guideVideo } from '../../../../lib/guideVideo'

// "איך משתמשים בזה?": a small button in the header of the content card, and the help panel it opens (start the tour,
// the guide video that the team set in the method library, and short answers). Everything here works without the AI.

export function GuideHelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="gt-help-btn" onClick={onClick} aria-haspopup="dialog" data-testid="card-help">
      <Icon name="bulb" size={16} />
      <span className="gt-help-btn__long">איך משתמשים בזה?</span>
      <span className="gt-help-btn__short">עזרה</span>
    </button>
  )
}

const FAQ: { q: string; a: string }[] = [
  {
    q: 'מאיפה העוזר לוקח את הרעיונות?',
    a: 'רק מהחומר שלכם: המקורות שבחרתם ומה שכתבתם בכרטיס. כשחסר פרט, העוזר שואל ולא ממציא.',
  },
  {
    q: 'העוזר משנה לי את התסריט לבד?',
    a: 'לא. כל הצעה מחכה לאישור שלכם: רואים לפני ואחרי, ומאשרים או דוחים. לפני האישור הראשון נשמרת גרסה, אז תמיד אפשר לחזור.',
  },
  {
    q: 'איך חוזרים לגרסה קודמת של התסריט?',
    a: 'פותחים ״גרסאות״ מתחת לתסריט, בוחרים גרסה ומחזירים אותה. אחר כך לוחצים ״שמירה״. הגרסאות נשמרות אחרי השמירה הראשונה של הכרטיס, ואפשר לשמור גרסה בעצמכם ב״שמירת גרסה״.',
  },
  {
    q: 'מה אומרים הסימנים ליד כל חלק?',
    a: '🟢 הושלם: החלק מוכן. 🟡 דורש דיוק: יש טקסט, אבל כדאי לחדד. 🔴 חסר מידע: עוד אין מספיק כדי לכתוב את החלק.',
  },
  {
    q: 'אפשר לעבוד בלי העוזר?',
    a: 'כן. בוחרים ״כתיבה עצמאית״ וכותבים לבד. התבנית, השאלות, מחסן ההוקים, הגרסאות והשמירה עובדים גם בלי העוזר.',
  },
  {
    q: 'מה עושים לפני הצילום?',
    a: 'מעבירים את הכרטיס לשלב ״לצילום״, בוחרים יום צילום ואיך מחזיקים את הטקסט, ומסמנים את רשימת ההכנה. לקריאה מול המצלמה, פותחים את התסריט בחלון גדול.',
  },
]

type Props = {
  open: boolean
  onClose: () => void
  onStartTour: () => void
  /** The guide video link from the method library ('' when none is set). */
  video: string
  /** A team member viewing the card: show where the video is set when there is none. */
  team: boolean
}

export function GuideHelp({ open, onClose, onStartTour, video, team }: Props) {
  const clip = video ? guideVideo(video) : null
  return (
    <Modal open={open} onClose={onClose} title="איך משתמשים בכרטיס התוכן">
      <div className="gt-help" data-testid="card-help-panel">
        <div className="gt-help__start">
          <p>סיור קצר של 8 צעדים: איפה כל דבר בכרטיס, ומה עושים בכל שלב.</p>
          <button type="button" className="btn btn--game" onClick={onStartTour}>
            <Icon name="route" size={16} />
            התחלת הסיור
          </button>
        </div>

        {clip ? (
          <section>
            <h3 className="gt-help__h">
              <Icon name="video" size={18} />
              סרטון הדרכה
            </h3>
            <div className="gt-help__video">
              {clip.kind === 'frame' ? (
                <iframe
                  src={clip.src}
                  title="סרטון הדרכה לכרטיס התוכן"
                  loading="lazy"
                  allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              ) : (
                <video src={clip.src} controls preload="metadata" playsInline />
              )}
            </div>
          </section>
        ) : (
          team && (
            <p className="gt-help__note">
              <b>לצוות:</b> עוד אין סרטון הדרכה, אז הלקוחות לא רואים כאן כלום. מגדירים אותו ב״ספריית השיטות״ ← ״סרטון הדרכה לכרטיס התוכן״.
            </p>
          )
        )}

        <section>
          <h3 className="gt-help__h">
            <Icon name="bulb" size={18} />
            שאלות נפוצות
          </h3>
          <div className="gt-help__faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  )
}
