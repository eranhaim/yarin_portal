import { Icon } from '../../../../components/Icon'
import { DELIVERY_KEYS, EDITING_KEYS, SHOOTING_KEYS, VISUAL_LABELS, type Modeling } from '../../../../lib/modeling'
import { DELIVERY_LABELS, EDITING_LABELS, SHOOTING_LABELS, unknownWord } from './labels'
import { Unknown, type TabProps } from './shared'

// The filming, the editing and the delivery of the reference. Only what the system really saw or measured is
// written; every other line says "unknown" and has a short field for what the customer saw themselves.

function Group<K extends string>({ title, icon, group, keys, labels, values, m, patch }: { title: string; icon: 'video' | 'scissors' | 'mic'; group: string; keys: readonly K[]; labels: Record<K, string>; values: Record<K, string>; m: Modeling; patch: TabProps['patch'] }) {
  const known = keys.filter((key) => values[key]).length
  return (
    <section className="panel" aria-labelledby={`mdr-${group}-title`}>
      <h2 id={`mdr-${group}-title`}>
        <Icon name={icon} size={18} /> {title}
      </h2>
      {known === 0 && (
        <p className="mdr-hint">
          {unknownWord(m)}: {m.source === 'text' ? 'יש לנו רק את המילים של הסרטון, ואנחנו לא ממציאים מה רואים בו.' : 'לא הצלחנו לראות את זה בסרטון, ואנחנו לא ממציאים.'} אם ראיתם את הסרטון, כתבו כאן בקצרה מה ראיתם, וזה ייכנס
          לתוכנית הצילום שלכם.
        </p>
      )}
      <dl className="mdr-rows">
        {keys.map((key) => (
          <div key={key} className="mdr-rows__row">
            <dt>{labels[key]}</dt>
            <dd>{values[key] ? values[key] : <Unknown m={m} seenKey={`${group}_${key}`} patch={patch} label={labels[key]} />}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function CraftTab({ m, patch }: TabProps) {
  const a = m.analysis
  if (!a) return <p className="alert alert--info">אין ניתוח לדוגמנות הזו.</p>
  return (
    <div className="mdr-stack">
      <section className="panel" aria-labelledby="mdr-concept-title">
        <h2 id="mdr-concept-title">הקונספט הוויזואלי</h2>
        <div className="mdl-tags">
          <span className="chip">{VISUAL_LABELS[a.visual]}</span>
        </div>
        {a.visualWhy && <p className="mdr-plain">{a.visualWhy}</p>}
        {a.pace && (
          <p className="mdr-plain">
            <b>קצב:</b> {a.pace}
          </p>
        )}
      </section>
      <Group title="ניתוח הצילום" icon="video" group="shooting" keys={SHOOTING_KEYS} labels={SHOOTING_LABELS} values={a.shooting} m={m} patch={patch} />
      <Group title="ניתוח העריכה" icon="scissors" group="editing" keys={EDITING_KEYS} labels={EDITING_LABELS} values={a.editing} m={m} patch={patch} />
      <Group title="ההגשה מול המצלמה" icon="mic" group="delivery" keys={DELIVERY_KEYS} labels={DELIVERY_LABELS} values={a.delivery} m={m} patch={patch} />
      {a.adopt.length > 0 && (
        <section className="panel" aria-labelledby="mdr-adopt-title">
          <h2 id="mdr-adopt-title">מה כדאי לאמץ, גם רק עם טלפון</h2>
          <ul className="mdr-list">
            {a.adopt.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
