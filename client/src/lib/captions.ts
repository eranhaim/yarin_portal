// Caption files (SRT and WebVTT) of a recorded lesson: read into lines with times, and written back as SRT.

export type CaptionLine = { start: number; end: number; text: string }

const TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/

function seconds(text: string): number | null {
  const m = TIME.exec(text)
  if (!m) return null
  const ms = m[4] ? Number(m[4].padEnd(3, '0')) : 0
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + ms / 1000
}

/** The cues of an SRT or VTT file, in time order. Text without times gives no lines. */
export function parseCaptions(file: string): CaptionLine[] {
  const out: CaptionLine[] = []
  const blocks = file
    .replace(/^﻿/, '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
  for (const block of blocks) {
    const rows = block
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean)
    const at = rows.findIndex((r) => r.includes('-->'))
    if (at < 0) continue
    const [from, to] = rows[at].split('-->')
    const start = seconds(from)
    const end = seconds(to ?? '')
    if (start === null || end === null) continue
    const text = rows
      .slice(at + 1)
      .join(' ')
      // Style marks of the two formats: <i>, <v Name>, {\an8}.
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) out.push({ start, end: Math.max(start, end), text })
  }
  return out.sort((a, b) => a.start - b.start)
}

function srtTime(value: number): string {
  const ms = Math.round(value * 1000)
  const pad = (n: number, size = 2) => String(n).padStart(size, '0')
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`
}

export function toSrt(lines: CaptionLine[]): string {
  return lines.map((l, i) => `${i + 1}\n${srtTime(l.start)} --> ${srtTime(l.end)}\n${l.text}\n`).join('\n')
}
