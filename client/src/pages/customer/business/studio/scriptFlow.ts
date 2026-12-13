import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../../../../lib/api'
import type { ContentPart } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'

// One central script (Yarin's script system, items 4 and 5): with a writing template, the template's parts ARE the
// script. The assistant proposes a text for each part; nothing replaces the customer's words until they approve it,
// part by part or all at once. Each approval (and each "שמירת גרסה") keeps a version of the parts and the script on
// the card, so any earlier version can come back. Each part shows its state with a word and an icon, not brackets.

export type PartState = 'done' | 'needs' | 'missing'
/** What the server says about a part. */
export type AiStatus = 'complete' | 'needs' | 'missing'

export const STATE_LABEL: Record<PartState, string> = { done: 'הושלם', needs: 'דורש דיוק', missing: 'חסר מידע' }
export const STATE_EMOJI: Record<PartState, string> = { done: '🟢', needs: '🟡', missing: '🔴' }

/** The assistant's word about one part, valid while the part's text is still `text`. */
export type PartFlag = { text: string; status: AiStatus; question: string }

/** A proposed new text for one part. */
export type Change = { index: number; title: string; before: string; after: string; why: string; status: AiStatus; question: string }
/** fill / improve = all the parts; merge = an answer woven into one part; rewrite = one action on one part; review = an improvement from the script review. */
export type ProposalKind = 'fill' | 'improve' | 'merge' | 'rewrite' | 'review'
export type Proposal = { kind: ProposalKind; templateId: string | null; changes: Change[]; notes: string[]; local: boolean }

export type ScriptVersion = { id: string; label: string; templateId: string | null; parts: ContentPart[]; script: string; hook: string; createdAt: string }

/** The server's answer for one part (/me/content/ai/fill and /me/content/ai/merge). */
export type FilledPart = { index: number; text: string; status: AiStatus; question: string; why: string }

const SCRIPT_MAX = 6000

/** Text that still holds a gap: [brackets], «חסר», a line of ___ or a trailing "...". */
const GAP = /\[[^\]\n]*\]|«?חסר:|_{3,}|(\.\.\.|…)\s*$/
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

export function partState(part: ContentPart, flag?: PartFlag | null): PartState {
  const text = part.text.trim()
  if (!text) return 'missing'
  if (flag && flag.text.trim() === text && flag.status !== 'complete') return flag.status === 'missing' ? 'missing' : 'needs'
  if (GAP.test(text) || words(text) < 3) return 'needs'
  return 'done'
}

/** The focused question of a part: the assistant's, or one built from the template's question. */
export function partQuestion(part: ContentPart, flag?: PartFlag | null): string {
  if (flag && flag.text.trim() === part.text.trim() && flag.question) return flag.question
  const text = part.text.trim()
  if (text && GAP.test(text)) return 'מה לכתוב במקום החלק החסר?'
  if (text) return part.question ? `כדי לחדד: ${firstLine(part.question)}` : 'מה עוד חשוב להגיד בחלק הזה?'
  return part.question ? firstLine(part.question) : `מה תרצו להגיד ב„${part.title}”?`
}

const firstLine = (text: string) => {
  const line = text.trim().split('\n')[0]!.trim()
  return line.length > 160 ? `${line.slice(0, 157)}…` : line
}

/** The parts as one script (the "העתקה לתסריט" join). */
export const joinParts = (parts: ContentPart[]) =>
  parts
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join('\n\n')

/** Weaves an answer into a part without the assistant (AI off or failing): it fills the first gap, or adds a line. */
export function localMerge(text: string, answer: string): string {
  const a = answer.trim()
  const t = text.trim()
  if (!t) return a
  const gap = t.match(/\[[^\]\n]*\]|«?חסר:[^»\n]*»?|_{3,}/)
  if (gap) return t.replace(gap[0], a)
  return `${t}\n${a}`
}

// ---------- A word diff (a small LCS: the texts are short) ----------

export type DiffPiece = { kind: 'same' | 'del' | 'ins'; text: string }

const tokens = (text: string) => text.split(/(\s+)/).filter(Boolean)

export function diffWords(before: string, after: string): DiffPiece[] {
  const a = tokens(before)
  const b = tokens(after)
  if (a.length * b.length > 250_000) return [...(before ? [{ kind: 'del' as const, text: before }] : []), ...(after ? [{ kind: 'ins' as const, text: after }] : [])]
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const out: DiffPiece[] = []
  const push = (kind: DiffPiece['kind'], text: string) => {
    const last = out.at(-1)
    if (last && last.kind === kind) last.text += text
    else out.push({ kind, text })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i]!)
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push('del', a[i++]!)
    else push('ins', b[j++]!)
  }
  while (i < n) push('del', a[i++]!)
  while (j < m) push('ins', b[j++]!)
  // Whitespace alone between two changes reads as part of them.
  return out
}

// ---------- The flow (one per open card) ----------

export type ScriptFlow = ReturnType<typeof useScriptFlow>

type Snapshot = { templateId: string | null; parts: ContentPart[]; script: string; hook: string }

export function useScriptFlow(draft: Draft, set: SetDraft, itemId: string | null) {
  /** The assistant's flags, for the template that they were given on. */
  const [flagsOf, setFlagsOf] = useState<{ templateId: string | null; flags: Record<number, PartFlag> }>({ templateId: null, flags: {} })
  const [proposalOf, setProposal] = useState<Proposal | null>(null)
  /** Whether a version was already kept for the proposal on the screen (one version per proposal, before its first approval). */
  const kept = useRef(false)
  const [notice, setNotice] = useState('')
  /** The parts and script before the last approval, for "ביטול". */
  const [undoOf, setUndo] = useState<Snapshot | null>(null)
  const [versions, setVersions] = useState<ScriptVersion[] | null>(null)
  const [versionsError, setVersionsError] = useState('')
  /** A counter that moves the focus to the review panel when a new proposal comes. */
  const [focusTick, setFocusTick] = useState(0)

  const flags = flagsOf.templateId === draft.templateId ? flagsOf.flags : {}
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  })

  // A proposal (and the undo) belongs to the template it was made for.
  const proposal = proposalOf && proposalOf.templateId === draft.templateId ? proposalOf : null
  const undo = undoOf && undoOf.templateId === draft.templateId ? undoOf : null

  const snapshotOf = (d: Draft): Snapshot => ({ templateId: d.templateId, parts: d.parts, script: d.script, hook: d.hook })

  /** Keeps a version on the card (the server skips an empty one and one that is the same as the newest). */
  const keep = useCallback(
    /** true = kept; false = nothing new to keep; null = the server said no (the error shows in versionsError). */
    async (label: string, snap?: Snapshot): Promise<boolean | null> => {
      if (!itemId) return false
      const s = snap ?? snapshotOf(draftRef.current)
      try {
        const out = await api<{ versions: ScriptVersion[]; kept: boolean }>(`/me/content/${itemId}/versions`, {
          method: 'POST',
          body: { label, templateId: s.templateId, parts: s.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 1500), text: p.text.trim() })), script: s.script.trim(), hook: s.hook.trim() },
        })
        setVersions(out.versions)
        setVersionsError('')
        return out.kept
      } catch (err) {
        setVersionsError(errorMessage(err))
        return null
      }
    },
    [itemId],
  )

  const loadVersions = useCallback(async () => {
    if (!itemId) return
    try {
      const out = await api<{ versions: ScriptVersion[] }>(`/me/content/${itemId}/versions`)
      setVersions(out.versions)
      setVersionsError('')
    } catch (err) {
      setVersionsError(errorMessage(err))
    }
  }, [itemId])

  /** The server's answer becomes flags (parts that stay as they are) and a proposal (parts with a new text). */
  function receive(kind: ProposalKind, filled: FilledPart[], notes: string[] = [], local = false) {
    const d = draftRef.current
    const nextFlags: Record<number, PartFlag> = { ...flags }
    const changes: Change[] = []
    for (const f of filled) {
      const part = d.parts[f.index]
      if (!part) continue
      if (f.text.trim() === part.text.trim()) nextFlags[f.index] = { text: part.text, status: f.status, question: f.question }
      else changes.push({ index: f.index, title: part.title, before: part.text, after: f.text, why: f.why, status: f.status, question: f.question })
    }
    setFlagsOf({ templateId: d.templateId, flags: nextFlags })
    setNotice('')
    if (!changes.length) {
      setProposal(null)
      const asked = filled.find((f) => f.question)
      setNotice(
        kind === 'rewrite'
          ? asked
            ? 'כדי לעשות את זה בלי להמציא, חסר פרט אמיתי. ענו על השאלה שליד החלק, ונסו שוב.'
            : 'העוזר לא מצא מה לשנות בחלק הזה. הטקסט שלכם נשאר כמו שהוא.'
          : kind === 'merge'
          ? 'העוזר לא מצא מה לשנות בחלק הזה.'
          : kind === 'fill'
            ? 'בחומר שלכם אין עדיין מספיק כדי למלא בלי להמציא. ענו על השאלות שליד החלקים, ו״שלב בתסריט״ יכניס את התשובה.'
            : 'אין שינויים להציע. המצב של כל חלק מסומן ליד השאלה.',
      )
      return
    }
    setProposal((old) => {
      // A new answer for one part joins the proposal that waits; a new fill replaces it.
      // One part at a time (an answer, an action, an improvement from the review) joins the proposal that waits.
      const single = kind === 'merge' || kind === 'rewrite' || kind === 'review'
      const rest = old && old.templateId === d.templateId && single ? old.changes.filter((c) => !changes.some((n) => n.index === c.index)) : []
      if (!rest.length) kept.current = false
      return { kind, templateId: d.templateId, changes: [...rest, ...changes].sort((a, b) => a.index - b.index), notes: single && old ? old.notes : notes, local }
    })
    setFocusTick((t) => t + 1)
  }

  async function accept(indexes: number[]) {
    if (!proposal) return
    const d = draftRef.current
    const chosen = proposal.changes.filter((c) => indexes.includes(c.index))
    if (!chosen.length) return
    const before = snapshotOf(d)
    if (!kept.current) {
      kept.current = true
      await keep('לפני העוזר', before)
    }
    const parts = d.parts.map((p, i) => {
      const c = chosen.find((x) => x.index === i)
      return c ? { ...p, text: c.after.slice(0, 2000) } : p
    })
    set('parts', parts)
    const nextFlags = { ...flags }
    for (const c of chosen) nextFlags[c.index] = { text: c.after.slice(0, 2000), status: c.status, question: c.question }
    setFlagsOf({ templateId: d.templateId, flags: nextFlags })
    // The script follows the parts while it is still just their copy (or empty); a script that the customer edited stays.
    const oldJoin = joinParts(d.parts)
    const newJoin = joinParts(parts)
    const follows = !d.script.trim() || d.script.trim() === oldJoin
    if (follows && newJoin.length <= SCRIPT_MAX) set('script', newJoin)
    setUndo(before)
    const left = proposal.changes.filter((c) => !indexes.includes(c.index))
    setProposal(left.length ? { ...proposal, changes: left } : null)
    const n = chosen.length
    setNotice(
      `${n === 1 ? `החלק „${chosen[0]!.title}” עודכן.` : `${n} חלקים עודכנו.`} ${follows ? 'גם התסריט למטה עודכן.' : 'התסריט שכתבתם למטה נשאר כמו שהוא.'} כדי לשמור בכרטיס, לחצו ״שמירה״.`,
    )
  }

  function reject(indexes: number[]) {
    if (!proposal) return
    const left = proposal.changes.filter((c) => !indexes.includes(c.index))
    setProposal(left.length ? { ...proposal, changes: left } : null)
    setNotice(left.length ? '' : 'ההצעה נדחתה. הטקסט שלכם נשאר כמו שהיה.')
  }

  function undoLast() {
    if (!undo) return
    set('parts', undo.parts)
    set('script', undo.script)
    setUndo(null)
    setNotice('השינוי בוטל. החלקים והתסריט חזרו למה שהיה.')
  }

  /** Puts the parts into the script in place of what is there (a version of the old script is kept first). */
  async function scriptFromParts() {
    const d = draftRef.current
    const text = joinParts(d.parts)
    if (!text || text.length > SCRIPT_MAX) return
    await keep('לפני עדכון התסריט')
    setUndo(snapshotOf(d))
    set('script', text)
    setNotice('התסריט עכשיו הוא החלקים, לפי הסדר. כדי לשמור בכרטיס, לחצו ״שמירה״.')
  }

  /** Brings back a version: the current state is kept as a version first. */
  async function restore(v: ScriptVersion) {
    const d = draftRef.current
    await keep('לפני שחזור')
    if (v.templateId !== d.templateId) {
      // The answers of the template that goes wait on the card, as on a switch of template.
      const rest = d.savedParts.filter((s) => s.templateId !== d.templateId && s.templateId !== v.templateId)
      const keepParts = d.templateId && d.parts.some((p) => p.text.trim()) ? [{ templateId: d.templateId, parts: d.parts }, ...rest] : rest
      set('savedParts', keepParts.slice(0, 8))
      set('templateId', v.templateId)
    }
    set('parts', v.parts)
    set('script', v.script)
    set('hook', v.hook)
    setProposal(null)
    setUndo(null)
    setNotice('')
  }

  return {
    itemId,
    flags,
    proposal,
    notice,
    setNotice,
    undo,
    versions,
    versionsError,
    focusTick,
    receive,
    accept,
    reject,
    undoLast,
    scriptFromParts,
    keep,
    loadVersions,
    restore,
  }
}
