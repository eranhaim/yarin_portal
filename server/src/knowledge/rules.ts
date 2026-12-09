import { getSetting, putSetting } from '../models/Game.ts'
import { rulesText, SUGGESTED_RULES } from './barText.ts'

// The checking rules of the whole program (Yarin, Dec 2026): how every work is judged (the quality of thinking and
// not the length, a beginner's missing experience against low effort...). Team-approved data, kept in the site
// settings: the examiner and the draft of the team's check read only the approved text. The locked prompts do not
// change.

const KEY = 'checkRules'
const KEEP_VERSIONS = 6

type Approved = { text: string; version: number; at: string; by: string }
type Stored = { draft: string; draftAt: string; draftBy: string; approved: Approved | null; versions: Approved[] }

export type RulesView = {
  draft: string
  draftAt: string | null
  draftBy: string
  /** The draft is the suggestion of the portal, and nobody saved it yet. */
  suggested: boolean
  approved: Approved | null
  /** The draft differs from what the AI reads. */
  changed: boolean
  versions: Omit<Approved, 'text'>[]
}

const stored = () => getSetting<Stored | null>(KEY, null)

export async function rulesView(): Promise<RulesView> {
  const s = await stored()
  const draft = s ? s.draft : SUGGESTED_RULES
  return {
    draft,
    draftAt: s?.draftAt ?? null,
    draftBy: s?.draftBy ?? '',
    suggested: !s,
    approved: s?.approved ?? null,
    changed: draft.trim() !== (s?.approved?.text ?? '').trim(),
    versions: (s?.versions ?? []).map(({ version, at, by }) => ({ version, at, by })),
  }
}

export async function saveRules(text: string, by: string): Promise<void> {
  const s = await stored()
  await putSetting(KEY, { draft: text.trim(), draftAt: new Date().toISOString(), draftBy: by, approved: s?.approved ?? null, versions: s?.versions ?? [] } satisfies Stored)
}

export async function approveRules(by: string): Promise<{ ok: true } | { status: number; error: string }> {
  const s = await stored()
  const draft = (s ? s.draft : SUGGESTED_RULES).trim()
  if (!draft) return { status: 409, error: 'הכללים ריקים. כתבו אותם קודם.' }
  if (s?.approved?.text.trim() === draft) return { status: 409, error: 'הכללים האלה כבר מאושרים.' }
  const versions = s?.approved ? [s.approved, ...(s.versions ?? [])].slice(0, KEEP_VERSIONS) : (s?.versions ?? [])
  const version = Math.max(0, ...versions.map((v) => v.version)) + 1
  const approved: Approved = { text: draft, version, at: new Date().toISOString(), by }
  await putSetting(KEY, { draft, draftAt: s?.draftAt ?? approved.at, draftBy: s?.draftBy ?? by, approved, versions } satisfies Stored)
  forgetRules()
  return { ok: true }
}

let cache: { at: number; text: string } | null = null

/** The approved rules as text for the AI ('' until the team approves them). */
export async function approvedRulesText(): Promise<string> {
  if (cache && Date.now() - cache.at < 60_000) return cache.text
  const s = await stored()
  cache = { at: Date.now(), text: rulesText(s?.approved?.text ?? '') }
  return cache.text
}

/** The rules that a test runs with: the draft, as it will be after the approval. */
export async function draftRulesText(): Promise<string> {
  const s = await stored()
  return rulesText(s ? s.draft : SUGGESTED_RULES)
}

export function forgetRules(): void {
  cache = null
}
