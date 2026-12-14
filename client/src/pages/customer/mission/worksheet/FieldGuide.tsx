import { textDir } from '../../../../lib/fields'
import type { FieldGuide as Guide } from './help'

// The explanation of one question, in the words of the lesson (Yarin's list of 12/10, item 1). Yarin and Oran write
// it; a part that they left empty is not shown.

const PARTS: { key: keyof Guide; title: string }[] = [
  { key: 'what', title: 'מה כותבים כאן' },
  { key: 'why', title: 'למה שואלים את זה' },
  { key: 'how', title: 'איך מגיעים לתשובה' },
  { key: 'example', title: 'דוגמה לתשובה טובה' },
]

export function FieldGuide({ id, guide }: { id: string; guide: Guide }) {
  return (
    <dl id={id} className="wsx-guide">
      {PARTS.filter((p) => guide[p.key].trim()).map((p) => (
        <div key={p.key} className={`wsx-guide__part wsx-guide__part--${p.key}`}>
          <dt>{p.title}</dt>
          <dd dir={textDir(guide[p.key])}>{guide[p.key]}</dd>
        </div>
      ))}
    </dl>
  )
}
