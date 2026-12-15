import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'
import './richText.css'

// The details of a task as Yarin and Oran wrote them (Yarin, 15 Dec): line breaks, numbered points, bullets, links
// and *bold*, the way they write in WhatsApp. The text is shown as React text, never as HTML, so nothing in it can
// run. A link opens in a new tab; a link to a page of the portal ("/business/crm") opens inside the portal.

// A web address, or a path of the portal after a space or at the start of the line. (No look-behind in the pattern:
// older iPhones do not read it.)
const LINK = /(https?:\/\/[^\s<>"']+)|(^|[^\w/])(\/(?:level|business|tasks|focus|coaching|coach|learning|library|my-calendar|community|league|rewards|diagnosis|map)[\w/\-?=&#%.]*)/g
const TRAIL = /[.,;:!?)\]]+$/

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let n = 0
  const bold = (part: string, k: string): ReactNode[] =>
    part.split(/(\*[^*\n]+\*)/g).map((piece, i) => (piece.length > 2 && piece.startsWith('*') && piece.endsWith('*') ? <b key={`${k}-b${i}`}>{piece.slice(1, -1)}</b> : <Fragment key={`${k}-t${i}`}>{piece}</Fragment>))
  for (const m of text.matchAll(LINK)) {
    const raw = m[1] ?? m[3]!
    // A portal path comes with the character before it: the link starts after that character.
    const at = (m.index ?? 0) + (m[1] ? 0 : (m[2] ?? '').length)
    const tail = raw.match(TRAIL)?.[0] ?? ''
    const url = tail ? raw.slice(0, -tail.length) : raw
    if (at > last) out.push(...bold(text.slice(last, at), `${key}-${n}`))
    out.push(
      url.startsWith('/') ? (
        <Link key={`${key}-l${n}`} to={url} className="rich__link">
          {url}
        </Link>
      ) : (
        <a key={`${key}-l${n}`} href={url} target="_blank" rel="noopener noreferrer" className="rich__link" dir="ltr">
          {url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}
        </a>
      ),
    )
    if (tail) out.push(<Fragment key={`${key}-e${n}`}>{tail}</Fragment>)
    last = at + raw.length
    n += 1
  }
  if (last < text.length) out.push(...bold(text.slice(last), `${key}-end`))
  return out
}

type Block = { kind: 'p'; lines: string[] } | { kind: 'ol' | 'ul'; items: string[]; start?: number }

const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/
const BULLET = /^\s*[-•·–]\s+(.*)$/

/** Splits the text into paragraphs and lists. A numbered list keeps its own first number. */
function blocksOf(text: string): Block[] {
  const blocks: Block[] = []
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const last = blocks[blocks.length - 1]
    const num = line.match(NUMBERED)
    const bullet = line.match(BULLET)
    if (num) {
      if (last?.kind === 'ol') last.items.push(num[2]!)
      else blocks.push({ kind: 'ol', items: [num[2]!], start: Number(num[1]) })
    } else if (bullet) {
      if (last?.kind === 'ul') last.items.push(bullet[1]!)
      else blocks.push({ kind: 'ul', items: [bullet[1]!] })
    } else if (line.trim() === '') {
      if (last && !(last.kind === 'p' && last.lines.length === 0)) blocks.push({ kind: 'p', lines: [] })
    } else if (last?.kind === 'p') last.lines.push(line)
    else if (last && (last.kind === 'ol' || last.kind === 'ul') && /^\s{2,}\S/.test(line)) {
      // An indented line continues the point above it.
      last.items[last.items.length - 1] += `\n${line.trim()}`
    } else blocks.push({ kind: 'p', lines: [line] })
  }
  return blocks.filter((b) => (b.kind === 'p' ? b.lines.length > 0 : b.items.length > 0))
}

export function RichText({ text, className = '' }: { text: string; className?: string }) {
  const blocks = blocksOf(text)
  return (
    <div className={`rich ${className}`.trim()} dir="auto">
      {blocks.map((b, i) =>
        b.kind === 'p' ? (
          <p key={i}>
            {b.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(line, `${i}-${j}`)}
              </Fragment>
            ))}
          </p>
        ) : b.kind === 'ol' ? (
          <ol key={i} start={b.start}>
            {b.items.map((item, j) => (
              <li key={j}>{item.split('\n').map((line, k) => <Fragment key={k}>{k > 0 && <br />}{inline(line, `${i}-${j}-${k}`)}</Fragment>)}</li>
            ))}
          </ol>
        ) : (
          <ul key={i}>
            {b.items.map((item, j) => (
              <li key={j}>{item.split('\n').map((line, k) => <Fragment key={k}>{k > 0 && <br />}{inline(line, `${i}-${j}-${k}`)}</Fragment>)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}
