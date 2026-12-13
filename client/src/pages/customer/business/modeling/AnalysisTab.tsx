import { Icon } from '../../../../components/Icon'
import { CORE_KEYS, TYPE_LABELS, VISUAL_LABELS } from '../../../../lib/modeling'
import { CORE_LABELS, HOOK_KIND_LABELS, WHY_LABELS } from './labels'
import { Quote, Unknown, type TabProps } from './shared'

// The breakdown of the reference: the three hooks (each on its own), the structure as a table of times, the core of
// the video, and "why it worked" with an open mark on each answer: seen in the reference, or a professional guess.

export function AnalysisTab({ m, patch }: TabProps) {
  const a = m.analysis
  if (!a) return <p className="alert alert--info">אין ניתוח לדוגמנות הזו.</p>
  const h = a.hooks
  const core = a.core ? CORE_KEYS.filter((key) => a.core?.[key]) : []
  const timed = m.timed && a.timeline.some((row) => row.from)
  return (
    <div className="mdr-stack">
      <section className="panel" aria-labelledby="mdr-about-title">
        <h2 id="mdr-about-title">על הסרטון</h2>
        {a.summary && <p className="mdl-summary">{a.summary}</p>}
        <div className="mdl-tags">
          <span className="chip chip--brand">סוג: {TYPE_LABELS[a.type]}</span>
          <span className="chip">קונספט: {VISUAL_LABELS[a.visual]}</span>
          {a.language && <span className="chip">שפה: {a.language}</span>}
        </div>
        <dl className="mdr-facts">
          {a.typeWhy && (
            <div>
              <dt>למה הסוג הזה</dt>
              <dd>{a.typeWhy}</dd>
            </div>
          )}
          {a.cta && (
            <div>
              <dt>קריאה לפעולה</dt>
              <dd>{a.cta}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="panel" aria-labelledby="mdr-hooks-title">
        <h2 id="mdr-hooks-title">ההוק: שלושה סוגים, כל אחד לחוד</h2>
        <div className="mdr-hooks">
          <article className="mdr-hook">
            <h3>
              <Icon name="mic" size={16} /> הוק מילולי
            </h3>
            <small className="mdr-hook__what">מה נאמר</small>
            {h.verbal.text ? <Quote text={h.verbal.text} he={h.verbal.he} /> : <span className="mdr-none">אין דיבור בפתיחה</span>}
            {h.verbal.appeal && (
              <p>
                <b>איך הוא פונה לצופה:</b> {h.verbal.appeal}
              </p>
            )}
            {h.verbal.emotion && (
              <p>
                <b>הרגש או הצורך:</b> {h.verbal.emotion}
              </p>
            )}
          </article>
          <article className="mdr-hook">
            <h3>
              <Icon name="eye" size={16} /> הוק ויזואלי
            </h3>
            <small className="mdr-hook__what">מה רואים</small>
            {h.visual.seen ? (
              <>
                <p>{h.visual.seen}</p>
                {h.visual.stops && (
                  <p>
                    <b>מה עוצר את הגלילה:</b> {h.visual.stops}
                  </p>
                )}
              </>
            ) : (
              <Unknown m={m} seenKey="hook_visual" patch={patch} label="הוק ויזואלי" />
            )}
          </article>
          <article className="mdr-hook">
            <h3>
              <Icon name="captions" size={16} /> הוק טקסטואלי
            </h3>
            <small className="mdr-hook__what">מה כתוב על המסך</small>
            {h.textual.text ? (
              <>
                <Quote text={h.textual.text} he={h.textual.he} />
                {h.textual.place && (
                  <p>
                    <b>איפה על המסך:</b> {h.textual.place}
                  </p>
                )}
                {h.textual.role && (
                  <p>
                    <b>התפקיד שלו:</b> {h.textual.role}
                  </p>
                )}
              </>
            ) : (
              <Unknown m={m} seenKey="hook_textual" patch={patch} label="הוק טקסטואלי" />
            )}
          </article>
        </div>
        {(h.kind || h.principle || h.apply) && (
          <div className="mdr-principle">
            {h.kind && <span className="chip chip--warn">סוג ההוק: {HOOK_KIND_LABELS[h.kind]}</span>}
            {h.principle && (
              <p>
                <b>העיקרון שמאחורי ההוק:</b> {h.principle}
              </p>
            )}
            {h.apply && (
              <p>
                <b>איך להשתמש בו בעסק שלכם:</b> {h.apply}
              </p>
            )}
          </div>
        )}
      </section>

      {a.timeline.length > 0 && (
        <section className="panel" aria-labelledby="mdr-structure-title">
          <h2 id="mdr-structure-title">המבנה של הסרטון</h2>
          {!timed && <p className="mdr-hint">{m.source === 'text' ? 'בטקסט שהדבקתם אין זמנים, לכן החלקים מוצגים לפי הסדר.' : 'אין לנו זמנים מדויקים לסרטון הזה, לכן החלקים מוצגים לפי הסדר.'}</p>}
          <table className="mdr-table">
            <thead>
              <tr>
                <th scope="col">{timed ? 'זמן' : 'סדר'}</th>
                <th scope="col">חלק בסרטון</th>
                <th scope="col">מה קורה</th>
                <th scope="col">התפקיד שלו</th>
              </tr>
            </thead>
            <tbody>
              {a.timeline.map((row, i) => (
                <tr key={i}>
                  <td data-label={timed ? 'זמן' : 'סדר'} className="mdr-table__time">
                    {timed && row.from ? (
                      <bdi dir="ltr">
                        {row.from}
                        {row.to && `–${row.to}`}
                      </bdi>
                    ) : (
                      i + 1
                    )}
                  </td>
                  <td data-label="חלק בסרטון">
                    <strong>{row.part}</strong>
                  </td>
                  <td data-label="מה קורה">{row.happens}</td>
                  <td data-label="התפקיד שלו">{row.role || <span className="mdr-none">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {core.length > 0 && a.core && (
        <section className="panel" aria-labelledby="mdr-core-title">
          <h2 id="mdr-core-title">הליבה של הסרטון</h2>
          <dl className="mdr-facts mdr-facts--grid">
            {core.map((key) => (
              <div key={key}>
                <dt>{CORE_LABELS[key]}</dt>
                <dd>{a.core?.[key]}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {a.why.length > 0 && (
        <section className="panel" aria-labelledby="mdr-why-title">
          <h2 id="mdr-why-title">למה הסרטון עבד</h2>
          <p className="mdr-hint">
            ליד כל תשובה כתוב על מה היא נשענת: על משהו שנמצא בסרטון, או על השערה מקצועית. אין לנו נתוני צפיות של הסרטון, ולכן אין כאן מספרים.
          </p>
          <ul className="mdr-why">
            {a.why.map((w) => (
              <li key={w.q}>
                <div className="mdr-why__head">
                  <strong>{WHY_LABELS[w.q]}</strong>
                  <span className={`chip ${w.basis === 'seen' ? 'chip--success' : 'chip--warn'}`}>{w.basis === 'seen' ? 'נמצא בסרטון' : 'השערה מקצועית'}</span>
                </div>
                <p>{w.a}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(a.copy.length > 0 || a.avoid.length > 0) && (
        <section className="panel" aria-labelledby="mdr-copy-title">
          <h2 id="mdr-copy-title">מה לקחת מהסרטון, ומה לא</h2>
          <div className="mdl-copy">
            <div>
              <h3>
                <Icon name="check" size={15} /> מה להעתיק
              </h3>
              <ul>
                {a.copy.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3>
                <Icon name="x" size={15} /> מה לא להעתיק
              </h3>
              <ul>
                {a.avoid.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
