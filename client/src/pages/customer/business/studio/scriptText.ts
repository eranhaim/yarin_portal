import { useEffect, useState } from 'react'
import type { ContentPart } from '../../../../lib/types'

// The text side of the script views (ScriptViews.tsx, ShootView.tsx): the kept view, what is said in front of the
// camera, and the shooting points. The points are cut from the customer's own words, without the assistant.

export type ScriptView = 'questions' | 'script' | 'points'

const isView = (v: unknown): v is ScriptView => v === 'questions' || v === 'script' || v === 'points'
const viewKey = (itemId: string) => `cnt-script-view:${itemId}`

function readView(itemId: string | null): ScriptView {
  if (!itemId) return 'questions'
  try {
    const saved = localStorage.getItem(viewKey(itemId))
    return isView(saved) ? saved : 'questions'
  } catch {
    return 'questions'
  }
}

/** The view of the card's script stage, kept per card on this device. */
export function useScriptView(itemId: string | null) {
  const [view, setView] = useState<ScriptView>(() => readView(itemId))
  useEffect(() => {
    if (!itemId) return
    try {
      localStorage.setItem(viewKey(itemId), view)
    } catch {
      // Private mode or a full storage: the view just is not kept.
    }
  }, [itemId, view])
  return [view, setView] as const
}

/** What is said in front of the camera: the hook, the script and the call to action. */
export type Spoken = { hook: string; script: string; cta: string; parts: ContentPart[] }

export const spokenText = ({ hook, script, cta }: Spoken) =>
  [hook, script, cta]
    .map((t) => t.trim())
    .filter(Boolean)
    .join('\n\n')

/** "45 שניות" or "1:20 דקות". */
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} שניות`
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')} דקות`
}

/** n counts the body points (1, 2, 3...); the hook and the call to action have 0. */
export type ShootPoint = { kind: 'hook' | 'body' | 'cta'; label: string; text: string; n: number }

const POINT_MAX = 90
const MAX_POINTS = 12
const squash = (text: string) => text.replace(/\s+/g, ' ').trim()
const same = (a: string, b: string) => squash(a).replace(/[.!?…,]+$/u, '') === squash(b).replace(/[.!?…,]+$/u, '')

/** The first sentence of a text, cut at a word near 90 letters. Only the customer's words; nothing is added. */
export function keyPhrase(text: string): string {
  const clean = squash(text)
  const first = clean.match(/^.+?[.!?…](?=\s|$)/u)?.[0] ?? clean
  if (first.length <= POINT_MAX) return first
  const cut = first.slice(0, POINT_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > POINT_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/u, '')}…`
}

const sentences = (text: string) =>
  squash(text)
    .split(/(?<=[.!?…])\s+/u)
    .filter(Boolean)

/**
 * The points for the camera: the hook first, then one point for each line of the script (or for each sentence, when the
 * script is one paragraph), or, before there is a script, one for each answered question; the call to action last.
 */
export function shootPoints(spoken: Spoken): ShootPoint[] {
  const hook = spoken.hook.trim()
  const cta = spoken.cta.trim()
  const points: ShootPoint[] = []
  if (hook) points.push({ kind: 'hook', label: 'הוק', text: hook, n: 0 })

  let body: ShootPoint[] = []
  const lines = spoken.script
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length) {
    const blocks = lines.length === 1 ? sentences(lines[0]!) : lines
    body = blocks.filter((b) => !(hook && same(b, hook)) && !(cta && same(b, cta))).map((b, i) => ({ kind: 'body', label: '', text: keyPhrase(b), n: i + 1 }))
  } else {
    body = spoken.parts
      .filter((p) => p.text.trim())
      .map((p, i) => ({ kind: 'body', label: p.title.trim(), text: keyPhrase(p.text), n: i + 1 }))
  }
  points.push(...body.slice(0, MAX_POINTS))
  if (cta) points.push({ kind: 'cta', label: 'קריאה לפעולה', text: cta, n: 0 })
  return points
}

/** The points as plain text, for the clipboard. */
export function pointsText(points: ShootPoint[]): string {
  return points
    .map((p) => {
      if (p.kind === 'hook') return `הוק: ${p.text}`
      if (p.kind === 'cta') return `קריאה לפעולה: ${p.text}`
      return `${p.n}. ${p.label ? `${p.label}: ` : ''}${p.text}`
    })
    .join('\n')
}
