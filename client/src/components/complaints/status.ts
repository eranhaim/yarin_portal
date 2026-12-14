// The states of a problem report, shared by the "תקלה" tab and the team page.

export type ComplaintSide = 'customer' | 'admin'
export type ComplaintStatus = 'open' | 'in_progress' | 'fixed' | 'needs_human' | 'wont_fix'

export const STATUS_LABEL: Record<ComplaintStatus, { label: string; chip: string }> = {
  open: { label: 'התקבל', chip: 'chip--brand' },
  in_progress: { label: 'בטיפול', chip: 'chip--warn' },
  fixed: { label: 'תוקן', chip: 'chip--success' },
  needs_human: { label: 'הצוות בודק', chip: 'chip--warn' },
  wont_fix: { label: 'סגור בלי שינוי', chip: '' },
}

// The kinds of feedback (Yarin's list of 12/10, item 18), shared by the side tab and the team page.

export type ComplaintKind = 'bug' | 'question' | 'task' | 'idea'
export const KIND_ORDER: ComplaintKind[] = ['bug', 'question', 'task', 'idea']

export const KIND_LABEL: Record<ComplaintKind, { label: string; icon: 'alert' | 'chat' | 'list' | 'bulb'; ask: string; placeholder: string }> = {
  bug: {
    label: 'תקלה',
    icon: 'alert',
    ask: 'מה לא עבד?',
    placeholder: 'למשל: לחצתי על „הגשה” בדף העבודה, וקיבלתי הודעת שגיאה. ציפיתי שהעבודה תישלח.',
  },
  question: {
    label: 'שאלה לא מובנת',
    icon: 'chat',
    ask: 'איזו שאלה לא ברורה, ומה לא הבנתם בה?',
    placeholder: 'למשל: בשאלה על „הכאב המרכזי” לא הבנתי אם לכתוב על הלקוח שלי או על עצמי.',
  },
  task: {
    label: 'משימה מבלבלת',
    icon: 'list',
    ask: 'מה מבלבל במשימה?',
    placeholder: 'למשל: לא ברור לי מה צריך להגיש בסוף, ואיפה ממלאים את זה.',
  },
  idea: {
    label: 'הצעה לשיפור',
    icon: 'bulb',
    ask: 'מה הייתם משפרים?',
    placeholder: 'למשל: הייתי רוצה לראות את כל המשימות של השבוע במקום אחד.',
  },
}
