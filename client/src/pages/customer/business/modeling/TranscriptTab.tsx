import { clock } from './labels'
import { CopyButton, type TabProps } from './shared'

// What is said in the reference, piece by piece, with the Hebrew translation next to it. The times are shown only
// when the source really has them (a video, or a pasted transcript with timestamps): they are never made up.

export function TranscriptTab({ m }: TabProps) {
  const a = m.analysis
  const translated = m.segments.some((s) => s.he)
  const speakers = new Set(m.segments.map((s) => s.speaker)).size > 1
  const time = (start: number | null, end: number | null) => (start === null ? '' : `${clock(start)}${end !== null ? `–${clock(end)}` : ''}`)
  const original = () => m.segments.map((s) => `${m.timed && s.start !== null ? `[${clock(s.start)}] ` : ''}${s.text}`).join('\n')
  const hebrew = () => m.segments.map((s) => `${m.timed && s.start !== null ? `[${clock(s.start)}] ` : ''}${s.he || s.text}`).join('\n')
  return (
    <div className="mdr-stack">
      <section className="panel" aria-labelledby="mdr-transcript-title">
        <div className="mdr-head">
          <h2 id="mdr-transcript-title">התמלול של הסרטון</h2>
          <div className="mdl-tags">
            {a?.language && <span className="chip">שפת המקור: {a.language}</span>}
            <span className="chip">{m.segments.length} קטעים</span>
          </div>
        </div>
        {!m.timed && m.segments.length > 0 && (
          <p className="mdr-hint">{m.source === 'text' ? 'בטקסט שהדבקתם אין חותמות זמן, לכן התמלול מחולק לקטעים לפי הסדר, בלי זמנים. אנחנו לא ממציאים זמנים.' : 'אין לנו זמנים לסרטון הזה, לכן הקטעים מוצגים לפי הסדר.'}</p>
        )}
        {a && a.version === 2 && !translated && m.segments.length > 0 && <p className="mdr-hint">הסרטון בעברית, לכן אין צורך בתרגום.</p>}
        {m.segments.length === 0 ? (
          <p className="mdr-hint">אין דיבור בסרטון הזה.</p>
        ) : (
          <>
            <table className={`mdr-table mdr-table--transcript${translated ? '' : ' mdr-table--single'}`}>
              <thead>
                <tr>
                  <th scope="col">{m.timed ? 'זמן' : 'קטע'}</th>
                  <th scope="col">{translated ? 'המקור' : 'מה נאמר'}</th>
                  {translated && <th scope="col">תרגום לעברית</th>}
                </tr>
              </thead>
              <tbody>
                {m.segments.map((s, i) => (
                  <tr key={i}>
                    <td data-label={m.timed ? 'זמן' : 'קטע'} className="mdr-table__time">
                      {m.timed && s.start !== null ? <bdi dir="ltr">{time(s.start, s.end)}</bdi> : i + 1}
                      {speakers && <small> · דובר {s.speaker + 1}</small>}
                    </td>
                    <td data-label={translated ? 'המקור' : 'מה נאמר'} dir="auto">
                      {s.text}
                      {s.unsure && <span className="chip chip--warn mdr-unsure">לא בטוח ששמענו נכון</span>}
                    </td>
                    {translated && (
                      <td data-label="תרגום לעברית" dir="auto">
                        {s.he || <span className="mdr-none">—</span>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mdr-actions">
              <CopyButton text={original} label={translated ? 'העתקת המקור' : 'העתקת התמלול'} />
              {translated && <CopyButton text={hebrew} label="העתקת התרגום" />}
            </div>
          </>
        )}
      </section>

      {a && a.screenText.length > 0 && (
        <section className="panel" aria-labelledby="mdr-screen-title">
          <h2 id="mdr-screen-title">טקסט שמופיע על המסך</h2>
          <ul className="mdr-screen">
            {a.screenText.map((t, i) => (
              <li key={i}>
                {t.at && (
                  <bdi dir="auto" className="mdr-screen__at">
                    {t.at}
                  </bdi>
                )}
                <span dir="auto">{t.text}</span>
                {t.he && <span className="mdr-he">{t.he}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
