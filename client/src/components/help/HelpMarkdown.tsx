import type { ReactNode } from 'react'

export type HelpSide = 'customer' | 'admin'

// ---------- A small Markdown renderer: paragraphs, numbered and bulleted lists, **bold** ----------

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part))
}

export function HelpMarkdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[][] } | null = null
  const flush = () => {
    if (!list) return
    const items = list.items.map((lines, i) => (
      <li key={i}>
        {lines.map((line, j) => (
          <span key={j} className={j ? 'help-md__sub' : undefined}>
            {inline(line)}
          </span>
        ))}
      </li>
    ))
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>)
    list = null
  }
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    const ordered = /^\s{0,2}(\d+)[.)]\s+(.*)$/.exec(line)
    const bullet = /^\s{0,2}[-*•]\s+(.*)$/.exec(line)
    const nested = /^\s{3,}[-*•]\s+(.*)$/.exec(line)
    if (nested && list) {
      list.items[list.items.length - 1]!.push(`• ${nested[1]}`)
    } else if (ordered || bullet) {
      const isOrdered = Boolean(ordered)
      if (!list || list.ordered !== isOrdered) {
        flush()
        list = { ordered: isOrdered, items: [] }
      }
      list.items.push([ordered ? ordered[2]! : bullet![1]!])
    } else if (!line.trim()) {
      flush()
    } else if (/^#{1,4}\s/.test(line)) {
      flush()
      blocks.push(<p key={blocks.length} className="help-md__head">{inline(line.replace(/^#+\s*/, ''))}</p>)
    } else {
      flush()
      const tip = line.startsWith('טוב לדעת')
      blocks.push(
        <p key={blocks.length} className={tip ? 'help-md__tip' : undefined}>
          {inline(line)}
        </p>,
      )
    }
  }
  flush()
  return <div className="help-md">{blocks}</div>
}
