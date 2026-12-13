import type { ContentStage } from '../../../../lib/types'

// The 8 steps of the content card's tour (GuideTour.tsx). Each step points at the first of its targets that is on screen.

export type TourStep = {
  /** The section of the card that the step needs open (the tour opens it; the card's stage does not change). */
  stage: ContentStage | null
  /** Where to point, in order: the first one that is on screen wins. */
  targets: string[]
  title: string
  text: string
  /** Said when the first target is missing and a later one is used. */
  missing?: string
  /** For a tall part: the ring ends at the bottom of this element inside it (when it is there). */
  until?: string
}

export const CARD_TOUR: TourStep[] = [
  {
    stage: null,
    targets: ['[data-tour="stages"]'],
    title: 'השלבים של הכרטיס',
    text: 'כל רעיון עובר כאן חמישה שלבים: רעיון, תסריט, לצילום, בעריכה ופורסם. לוחצים על שלב כדי להעביר אליו את הכרטיס, והכלים של השלב נפתחים.',
  },
  {
    stage: 'script',
    targets: ['.stu-structure', '#stu-sec-script'],
    until: '.stu-tp',
    title: 'סוג הסרטון והתבנית',
    text: 'בוחרים איזה סרטון זה, ואז תבנית כתיבה. התבנית נותנת שאלות קצרות לפי הסדר, ומהתשובות נבנה התסריט.',
    missing: 'כשהצוות יפרסם סוגי סרטונים ותבניות, הם יופיעו כאן.',
  },
  {
    stage: 'script',
    targets: ['.sf-progress', '.stu-parts', '.stu-structure'],
    title: 'השאלות והמצב של כל חלק',
    text: 'כל שאלה היא חלק בתסריט. ליד כל חלק יש סימן: 🟢 הושלם, 🟡 דורש דיוק, 🔴 חסר מידע. הפס למעלה מראה כמה חלקים כבר מוכנים.',
    missing: 'השאלות יופיעו כאן אחרי שתבחרו תבנית.',
  },
  {
    stage: 'script',
    targets: ['.ph', '.stu-part', '.stu-structure'],
    title: 'עזרה מתחת לכל שאלה',
    text: '״הציעו מהמקורות שלי״ נותן כמה אפשרויות מהחומר שלכם. ״עזרו לנסח״ מסדר את מה שכתבתם. ״כתיבה עצמאית״ משאיר לכם את השדה. שום דבר לא נכנס בלי שתבחרו.',
    missing: 'הכפתורים יופיעו מתחת לכל שאלה, אחרי שתבחרו תבנית.',
  },
  {
    stage: 'script',
    targets: ['.cnt-dialog__hook', '#cnt-hook'],
    title: 'ההוק',
    text: 'המשפט הראשון, שעוצר את הגלילה. ב״מחסן ההוקים״ יש תבניות לפי סגנון, ואפשר לבקש גרסה מותאמת או 5 וריאציות. הכוכב שומר הוק למועדפים.',
  },
  {
    stage: 'script',
    targets: ['.stu-script__main > .field:has(.longtext)', '#stu-sec-script .longtext'],
    title: 'התסריט והגרסאות',
    text: 'כאן כל מה שאומרים מול המצלמה. מתחת רואים כמה מילים וכמה שניות זה בערך. ״גרסאות״ שומר את השלבים של התסריט, ואפשר לחזור לגרסה קודמת.',
  },
  {
    stage: 'script',
    targets: ['.stu-ai'],
    title: 'עוזר התסריט',
    text: 'העוזר ממלא את השאלות ומשפר את החלקים, רק מהחומר שלכם. כל הצעה מחכה לאישור: רואים לפני ואחרי, ומאשרים או דוחים. בלי העוזר הכול עובד גם בכתיבה עצמאית.',
  },
  {
    stage: 'shoot',
    targets: ['#stu-sec-shoot .stu-box', '#stu-sec-shoot'],
    title: 'צילום ושמירה',
    text: 'בשלב הצילום בוחרים יום, קונספט ויזואלי ואיך מחזיקים את הטקסט: נקודות או מילה במילה. בתסריט יש כפתור לחלון גדול, לקריאה מול המצלמה. בסוף לוחצים ״שמירה״.',
  },
]
