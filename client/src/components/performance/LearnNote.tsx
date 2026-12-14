import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import { loadPerformance, STRENGTH_LABEL, videosText, type PerfDimension, type PerfFinding } from '../../lib/performance'
import './performance.css'

// One short line on a content card, from the customer's own counted comparison ("what works for me"): first about
// what is chosen on the card, otherwise the strongest finding of these dimensions. Without a finding it shows nothing.

type Props = {
  dims: PerfDimension[]
  /** The group that the card has now in a dimension (a method item's id, a format, a concept). */
  chosen?: Partial<Record<PerfDimension, string | null>>
  /** Which of the fitting findings to show (0 = the strongest): two screens of one card say two different things when they can. */
  nth?: number
  /** Only a finding that is about these dimensions themselves, not one that merely holds the same posts. */
  own?: boolean
}

export function LearnNote({ dims, chosen = {}, nth = 0, own = false }: Props) {
  const [findings, setFindings] = useState<{ better: PerfFinding[]; weaker: PerfFinding[] } | null>(null)
  useEffect(() => {
    let live = true
    loadPerformance()
      .then((data) => live && setFindings({ better: data.insight.findings, weaker: data.insight.weaker }))
      // The note is an extra: the card works without it.
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!findings) return null

  // A finding also speaks about the choices that hold exactly the same posts.
  const about = (f: PerfFinding) => [{ dimension: f.dimension, groupId: f.groupId }, ...(own ? [] : f.same)]
  const mine = (f: PerfFinding) => about(f).some((g) => dims.includes(g.dimension) && chosen[g.dimension] === g.groupId)
  const near = (f: PerfFinding) => about(f).some((g) => dims.includes(g.dimension))
  // About what is chosen on the card first (what works, then what works less), then the customer's other strong findings.
  const fitting = [...new Set([...findings.better.filter(mine), ...findings.weaker.filter(mine), ...findings.better.filter(near)])]
  const note = fitting[Math.min(nth, fitting.length - 1)]
  if (!note) return null
  return (
    <p className="learn-note">
      <Icon name={note.kind === 'better' ? 'trendUp' : 'chart'} size={15} />
      <span>
        <b>מהמספרים שלך:</b> {note.text}.
        <small>
          {STRENGTH_LABEL[note.strength]}, לפי {videosText(note.posts)} מול {note.others.toLocaleString('he-IL')}. הפירוט ב״ביצועים״.
        </small>
      </span>
    </p>
  )
}
