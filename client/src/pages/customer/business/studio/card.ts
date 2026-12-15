import { CONTENT_STATS } from '../../../../lib/content'
import type { ContentItem, ContentStat, SourceGroup, StudioData } from '../../../../lib/types'

// The fields of the content card (the board item plus the studio fields of Yarin's items 5-12) and its draft.

type Studio = Pick<
  ContentItem,
  'goal' | 'message' | 'source' | 'fit' | 'concept' | 'videoTypeId' | 'templateId' | 'hookTemplateId' | 'visualId' | 'parts' | 'savedParts' | 'picks' | 'scriptMode' | 'prep' | 'editNotes'
>

export type ContentFields = Pick<ContentItem, 'title' | 'stage' | 'format' | 'platform' | 'hook' | 'script' | 'cta' | 'noCta' | 'review' | 'shootOn' | 'publishOn' | 'link' | 'notes'> &
  Studio & { stats: Partial<Record<ContentStat, number | null>> }

export type Draft = Omit<ContentFields, 'shootOn' | 'publishOn' | 'stats'> & { shootOn: string; publishOn: string; stats: Record<ContentStat, string> }

export type SetDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => void

export function draftOf(item: ContentItem | null, preset: Partial<ContentFields> = {}): Draft {
  const from: Partial<Omit<ContentFields, 'stats'>> = item ?? preset
  return {
    title: from.title ?? '',
    stage: from.stage ?? 'idea',
    format: from.format ?? 'reel',
    platform: from.platform ?? 'instagram',
    hook: from.hook ?? '',
    script: from.script ?? '',
    cta: from.cta ?? '',
    noCta: from.noCta ?? false,
    review: from.review ?? null,
    shootOn: from.shootOn ?? '',
    publishOn: from.publishOn ?? '',
    link: from.link ?? '',
    stats: Object.fromEntries(CONTENT_STATS.map((key) => [key, item?.stats[key] != null ? String(item.stats[key]) : ''])) as Record<ContentStat, string>,
    notes: from.notes ?? '',
    goal: from.goal ?? '',
    message: from.message ?? '',
    source: from.source ?? { kind: '', label: '' },
    fit: from.fit ?? { trust: null, connect: null, share: null },
    concept: from.concept ?? '',
    videoTypeId: from.videoTypeId ?? null,
    templateId: from.templateId ?? null,
    hookTemplateId: from.hookTemplateId ?? null,
    visualId: from.visualId ?? null,
    parts: from.parts ?? [],
    savedParts: from.savedParts ?? [],
    picks: from.picks ?? [],
    scriptMode: from.scriptMode ?? '',
    prep: from.prep ?? [],
    editNotes: from.editNotes ?? '',
  }
}

/** The fields of an item that changed (objects and lists compare by value). */
export function changedFields(item: ContentItem, fields: ContentFields): Partial<ContentFields> {
  const { stats, ...rest } = fields
  const same = (a: unknown, b: unknown) => (typeof b === 'object' && b !== null ? JSON.stringify(a) === JSON.stringify(b) : a === b)
  const changes = Object.fromEntries(Object.entries(rest).filter(([key, v]) => !same(item[key as keyof ContentItem], v))) as Partial<ContentFields>
  const statChanges = Object.fromEntries(CONTENT_STATS.filter((key) => item.stats[key] !== stats[key]).map((key) => [key, stats[key]]))
  if (Object.keys(statChanges).length) changes.stats = statChanges
  return changes
}

/** Words in a text (for the "about N seconds" hint: about 2.5 spoken words a second). */
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
export const spokenSeconds = (text: string) => Math.round(wordCount(text) / 2.5)

/** The most sources one script stands on (as the server allows). */
export const MAX_PICKS = 8

/** The name of a source category ("כאבים"), from the categories that the server sent. */
export function categoryLabel(studio: StudioData | null, group: SourceGroup, key: string): string {
  return studio?.sources.categories[group].find((c) => c.key === key)?.label ?? key
}
