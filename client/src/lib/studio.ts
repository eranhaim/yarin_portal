import type { IconName } from '../components/Icon'
import { api } from './api'
import type { ContentConcept, ContentItem, ContentGoal, FitKey, HookStyle, IdeaSource, MethodItem, MethodKind, MethodTag, PrepKey, SourceGroup, StudioData } from './types'

// The content studio (Yarin, items 5-12): labels, and the method library and the customer's sources, loaded once.

export const CONTENT_GOALS: Exclude<ContentGoal, ''>[] = ['reach', 'trust', 'connect', 'leads', 'sale']
export const GOAL_LABEL: Record<Exclude<ContentGoal, ''>, string> = {
  reach: 'חשיפה לקהל חדש',
  trust: 'אמון ומקצועיות',
  connect: 'חיבור אישי',
  leads: 'פניות',
  sale: 'מכירה',
}

export const IDEA_SOURCES: Exclude<IdeaSource, ''>[] = ['avatar', 'me', 'method', 'lesson', 'model', 'ai', 'own']
export const SOURCE_LABEL: Record<Exclude<IdeaSource, ''>, string> = {
  avatar: 'מהאווטאר',
  me: 'ממי אני',
  method: 'משיטת רעיונות',
  lesson: 'מהשיעורים',
  model: 'מידול תוכן',
  ai: 'הצעת AI',
  own: 'עלה לי',
}

export const GROUP_LABEL: Record<SourceGroup, string> = { avatar: 'האווטאר', me: 'מי אני' }

/** The kinds of the customer's material (server: content/sources.ts), for the team's mapping of a template's questions. */
export const SOURCE_OPTIONS: { group: SourceGroup; label: string; items: { key: string; label: string }[] }[] = [
  {
    group: 'avatar',
    label: 'הקהל (האווטאר)',
    items: [
      { key: 'avatar:pains', label: 'כאבים' },
      { key: 'avatar:situations', label: 'סיטואציות אמיתיות' },
      { key: 'avatar:limiting', label: 'אמונות מגבילות' },
      { key: 'avatar:mistakes', label: 'טעויות' },
      { key: 'avatar:bridges', label: 'גשרים' },
      { key: 'avatar:advancing', label: 'אמונות מקדמות' },
      { key: 'avatar:desires', label: 'רצונות' },
      { key: 'avatar:goals', label: 'מטרות' },
    ],
  },
  {
    group: 'me',
    label: 'אני (מי אני)',
    items: [
      { key: 'me:past', label: 'חוויות עבר' },
      { key: 'me:hardships', label: 'קשיים' },
      { key: 'me:wants', label: 'רצונות' },
      { key: 'me:blockers', label: 'חסמים' },
      { key: 'me:failures', label: 'כישלונות' },
      { key: 'me:wins', label: 'הישגים' },
      { key: 'me:turning', label: 'נקודות מפנה' },
      { key: 'me:values', label: 'ערכים' },
      { key: 'me:goals', label: 'מטרות' },
    ],
  },
]

/** "avatar:pains" -> "האווטאר · כאבים". */
export function sourceKeyLabel(key: string): string {
  for (const g of SOURCE_OPTIONS) {
    const item = g.items.find((i) => i.key === key)
    if (item) return `${GROUP_LABEL[g.group]} · ${item.label}`
  }
  return key
}

export const CONCEPT_LABEL: Record<Exclude<ContentConcept, ''>, string> = { avatar: 'אווטארי', viral: 'ויראלי' }

/** The three relevance questions of lesson 08. */
export const FIT_QUESTIONS: { key: FitKey; label: string; short: string }[] = [
  { key: 'trust', label: 'האם התוכן גורם לקהל לסמוך עליי יותר?', short: 'אמון' },
  { key: 'connect', label: 'האם התוכן מחבר את הקהל אליי?', short: 'חיבור' },
  { key: 'share', label: 'האם הצופה ירצה לשתף או לשמור אותו?', short: 'שיתוף' },
]

export const PREP_ITEMS: { key: PrepKey; label: string }[] = [
  { key: 'script', label: 'עברתי על התסריט או הנקודות' },
  { key: 'hook', label: 'ההוק בעל פה' },
  { key: 'light', label: 'אור טוב, מול חלון או מנורה' },
  { key: 'sound', label: 'סאונד: מיקרופון או חדר שקט' },
  { key: 'phone', label: 'טלפון: מקום פנוי, מצב טיסה, עדשה נקייה' },
  { key: 'look', label: 'לבוש ומראה' },
  { key: 'place', label: 'הרקע מסודר ומתאים' },
  { key: 'takes', label: 'מצלמים 2-3 טייקים של ההוק' },
]

/** What the customer has for a shoot; the visual concepts that need more show later. */
export const GEAR_LABEL: Record<MethodTag, string> = {
  tripod: 'חצובה',
  mic: 'מיקרופון',
  helper: 'מישהו שמצלם',
  edit: 'עריכה באפליקציה',
  home: 'בבית',
  outdoor: 'בחוץ',
  work: 'בזמן עבודה',
}
export const GEAR_TAGS = Object.keys(GEAR_LABEL) as MethodTag[]

export const KIND_LABEL: Record<MethodKind, { one: string; many: string; icon: IconName; hint: string }> = {
  strategy: { one: 'קונספט אסטרטגי', many: 'קונספט אסטרטגי', icon: 'compass', hint: 'אווטארי או ויראלי (שיעור 13). שני פריטים קבועים: אפשר לשנות את הטקסט.' },
  videoType: { one: 'סוג סרטון', many: 'סוגי סרטונים', icon: 'video', hint: 'מטרה, מתי משתמשים, דוגמאות והכוונה. מקשרים לכל סוג את תבניות הכתיבה ומשפחות ההוקים שמתאימות לו.' },
  writingTemplate: { one: 'תבנית כתיבה', many: 'תבניות כתיבה', icon: 'file', hint: 'כל שלב בתבנית הוא חלק בתסריט, עם שאלה מכוונת (שיעורים 06, 19, 20).' },
  hookFamily: { one: 'משפחת הוקים', many: 'משפחות הוקים', icon: 'layers', hint: 'המשפחות של מחסן ההוקים (שיעור 12).' },
  hookTemplate: { one: 'תבנית הוק', many: 'תבניות הוקים', icon: 'sparkles', hint: 'כל תבנית שייכת למשפחה. כותבים [סוגריים] במקום שהלקוח ממלא, ודוגמה אחת.' },
  visualConcept: { one: 'קונספט ויזואלי', many: 'קונספטים ויזואליים', icon: 'image', hint: '9 הקונספטים של שיעור 14: דוגמאות, יתרונות, חסרונות, ומה צריך כדי לצלם.' },
  ideaMethod: { one: 'שיטת רעיונות', many: 'שיטות רעיונות', icon: 'bulb', hint: 'חמש השיטות של "אין לי רעיון לתוכן" (שיעור 08). הכלי של כל שיטה קבוע: אפשר לשנות את ההסבר, התרגיל וההכוונה.' },
  cameraDrill: { one: 'קושי מול המצלמה', many: 'קשיים מול המצלמה', icon: 'mic', hint: 'הסבר ותרגיל לכל קושי (שיעור 14).' },
}
export const METHOD_KINDS = Object.keys(KIND_LABEL) as MethodKind[]

/** Yarin's ten hook styles, in his order. */
export const HOOK_STYLE_LABEL: Record<Exclude<HookStyle, ''>, string> = {
  curiosity: 'סקרנות',
  provocation: 'פרובוקציה',
  emotion: 'רגש',
  pain: 'כאב',
  result: 'תוצאה',
  belief: 'שבירת אמונה',
  story: 'סטוריטלינג',
  relate: 'הזדהות',
  authority: 'סמכות מקצועית',
  direct: 'הוק ישיר',
}
export const HOOK_STYLES = Object.keys(HOOK_STYLE_LABEL) as Exclude<HookStyle, ''>[]

export const HOOK_PRINCIPLE_LABEL: Record<string, string> = {
  attention: 'לגרום לקהל להקשיב',
  contrast: 'ניגודיות',
  twist: 'שינוי בעלילה',
  clarity: 'בהירות',
  speed: 'מהירות לערך',
  body: 'התאמה לגוף הסרטון',
  short: 'קיצור',
  visual: 'התאמה להוק ויזואלי',
}

// ---------- Loading ----------

let cache: Promise<StudioData> | null = null

/** The library and the customer's sources: once per visit, again after `reloadStudio()`. */
export function loadStudio(): Promise<StudioData> {
  cache ??= api<StudioData>('/me/content/studio').catch((err) => {
    cache = null
    throw err
  })
  return cache
}

export function reloadStudio(): Promise<StudioData> {
  cache = null
  return loadStudio()
}

export const ofKind = (library: MethodItem[], kind: MethodKind) => library.filter((m) => m.kind === kind)
export const byId = (library: MethodItem[], id: string | null) => (id ? (library.find((m) => m.id === id) ?? null) : null)

// ---------- Writing template categories ----------

/** The groups of the templates that have no category yet (as before categories existed): lesson 06 is the storytelling. */
export const STORY_LESSON = '06'
export const STORY_GROUP = 'תבניות סטוריטלינג (שיעור 6)'
export const FORMAT_GROUP = 'מבנים לתסריט'

/** The group of a writing template: its category, or the old grouping by lesson. */
export const templateCategory = (item: Pick<MethodItem, 'category' | 'lesson'>) => item.category.trim() || (item.lesson === STORY_LESSON ? STORY_GROUP : FORMAT_GROUP)

/** What a template is for: its summary, or (when the team wrote none) its first questions. */
export function templatePurpose(item: MethodItem): string {
  if (item.summary.trim()) return item.summary.trim()
  const parts = item.steps.map((s) => s.title.trim()).filter(Boolean)
  if (!parts.length) return ''
  return `${parts.slice(0, 3).join(' · ')}${parts.length > 3 ? ' …' : ''}`
}

/** The templates by group. The groups keep the team's order: a group comes where its first template is in the list. */
export function groupTemplates(items: MethodItem[]): { name: string; items: MethodItem[] }[] {
  const groups = new Map<string, MethodItem[]>()
  for (const item of [...items].sort((a, b) => a.order - b.order)) {
    const name = templateCategory(item)
    groups.set(name, [...(groups.get(name) ?? []), item])
  }
  return [...groups].map(([name, items]) => ({ name, items }))
}

/** The items of a kind, the ones that `from` links to first (marked `linked`). */
export function linkedFirst(library: MethodItem[], kind: MethodKind, from: MethodItem | null): { item: MethodItem; linked: boolean }[] {
  const links = new Set(from?.links ?? [])
  const list = ofKind(library, kind).map((item) => ({ item, linked: links.has(item.id) }))
  return [...list.filter((x) => x.linked), ...list.filter((x) => !x.linked)]
}

/** A video type fits a concept when it is marked for it, for both, or for none. */
export const fitsConcept = (item: MethodItem, concept: ContentConcept) => !concept || !item.concept || item.concept === 'both' || item.concept === concept

/** The same idea, written a little differently, is the same idea (as the server's `ideaKey`). */
export const ideaKey = (title: string) =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** What the idea bank says after several ideas were added at once. */
export type BulkResult = { items: ContentItem[]; skipped: number; full: boolean }

export function addedText(res: BulkResult): string {
  const n = res.items.length
  const parts = [n === 1 ? 'רעיון אחד נוסף לבנק' : n ? `${n} רעיונות נוספו לבנק` : 'לא נוספו רעיונות']
  if (res.skipped && !res.full) parts.push(res.skipped === 1 ? 'אחד כבר היה בבנק' : `${res.skipped} כבר היו בבנק`)
  if (res.full) parts.push('הבנק מלא: מחקו רעיונות ישנים כדי להוסיף')
  return `${parts.join('. ')}.`
}
