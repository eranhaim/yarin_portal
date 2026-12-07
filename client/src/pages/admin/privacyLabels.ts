import type { IconName } from '../../components/Icon'
import type { AutoDraftView, AutomationLevel, DraftState } from '../../lib/types'

// Labels for the permissions and privacy center (PDF task 67), shared with Adi's panel in the customer card.

export const LEVELS: { key: AutomationLevel; title: string; text: string; icon: IconName }[] = [
  { key: 'trial', title: 'ניסיון', text: 'הודעות אוטומטיות ללקוחות לא יוצאות. הן נשמרות כאן, ואתם רואים מה היה נשלח.', icon: 'eye' },
  { key: 'approval', title: 'אישור אנושי', text: 'כל הודעה אוטומטית ללקוח מחכה לכם: שליחה, עריכה ושליחה, או דחייה.', icon: 'check' },
  { key: 'auto', title: 'אוטומטי', text: 'ההודעות יוצאות לבד, לפי הכללים: שעות שקטות, שבת, ולא שתי הודעות צמודות.', icon: 'send' },
]

export const LEVEL_LABEL: Record<AutomationLevel, string> = { trial: 'ניסיון', approval: 'אישור אנושי', auto: 'אוטומטי' }

export const DRAFT_STATE: Record<DraftState, { label: string; chip: string }> = {
  rehearsal: { label: 'ניסיון: לא נשלחה', chip: 'chip--brand' },
  pending: { label: 'מחכה לאישור', chip: 'chip--warn' },
  sent: { label: 'אושרה ונשלחה', chip: 'chip--success' },
  rejected: { label: 'נדחתה', chip: 'chip--danger' },
  replaced: { label: 'הוחלפה בהודעה חדשה', chip: '' },
}

const ADI_KIND: Record<string, string> = {
  reply: 'תשובה ללקוח',
  customer: 'תשובה ללקוח',
  welcome: 'הודעת פתיחה',
  intro: 'היכרות',
  weekStart: 'פתיחת שבוע',
  midWeek: 'בקרת התקדמות',
  weekEnd: 'סיכום שבועי',
  noTasks: 'תזכורת משימות',
  noReply: 'לא עונה',
  followUp: 'בדיקת מענה',
  prep: 'הכנה לפגישה',
  overdue: 'בדיקת משימה מהפגישה',
  followTask: 'בדיקת משימת המשך',
}

export function draftTitle(d: AutoDraftView): string {
  if (d.channel === 'reminder') return 'תזכורת אחרי ימים שקטים'
  if (d.channel === 'monthly') return 'בקשת המספרים של החודש'
  return `עדי · ${ADI_KIND[d.kind] ?? 'הודעה'}`
}
