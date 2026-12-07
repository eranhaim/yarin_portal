import type { IconName } from '../components/Icon'
import type { DocSlotKey } from './types'

/** The slots of "מסמכי העסק" (the server sends the same labels with the page: server/src/docs/slots.ts). */
export const DOC_SLOT_META: Record<DocSlotKey, { label: string; icon: IconName }> = {
  startMap: { label: 'מפת נקודת ההתחלה', icon: 'flag' },
  moneyMap: { label: 'מפת הכסף', icon: 'wallet' },
  diagnosisMap: { label: 'מפת האבחון', icon: 'compass' },
  avatar: { label: 'מסמך האווטאר', icon: 'users' },
  research: { label: 'מחקר לקוחות', icon: 'search' },
  offer: { label: 'מסמך ההצעה', icon: 'briefcase' },
  brand: { label: 'המותג האישי ומי אני', icon: 'sparkles' },
  messages: { label: 'מסמך המסרים', icon: 'megaphone' },
  scripts: { label: 'מחברת התסריטים', icon: 'edit' },
  ideas: { label: 'בנק רעיונות לתוכן', icon: 'bulb' },
  hooks: { label: 'בנק הוקים', icon: 'target' },
  modeling: { label: 'מחברת מידולים של יוצרים', icon: 'video' },
  salesScripts: { label: 'תסריטי מכירה', icon: 'phone' },
  objections: { label: 'מאגר התנגדויות', icon: 'shield' },
  meetings: { label: 'סיכומי פגישות', icon: 'chat' },
  workPlans: { label: 'תוכניות עבודה', icon: 'route' },
  other: { label: 'אחר', icon: 'layers' },
}

export const DOC_SLOT_KEYS = Object.keys(DOC_SLOT_META) as DocSlotKey[]

/** The slots in groups, in the order of the plan: so 17 places read as five short lists. */
export const DOC_SLOT_GROUPS: { label: string; keys: DocSlotKey[] }[] = [
  { label: 'נקודת ההתחלה', keys: ['startMap', 'moneyMap', 'diagnosisMap'] },
  { label: 'הלקוח וההצעה', keys: ['avatar', 'research', 'offer'] },
  { label: 'המותג והתוכן', keys: ['brand', 'messages', 'scripts', 'ideas', 'hooks', 'modeling'] },
  { label: 'מכירות', keys: ['salesScripts', 'objections'] },
  { label: 'הליווי', keys: ['meetings', 'workPlans', 'other'] },
]
