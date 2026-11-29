import { getSetting, putSetting } from '../models/Game.ts'

// Adi's settings: who she talks to, when the weekly messages go out, and Yarin's texts. The texts are Yarin's copy;
// {שם}, {קישור}, {אימייל} and {סיסמה} are filled in, and {masculine|feminine} picks the form for the participant.

export const ADI_SLOTS = ['weekStart', 'midWeek', 'weekEnd'] as const
export type AdiSlot = (typeof ADI_SLOTS)[number]

export const ADI_TEMPLATES = ['welcome', 'intro', 'weekStart', 'midWeek', 'weekEnd', 'noTasks', 'noReply', 'followUp', 'win', 'stuck', 'push'] as const
export type AdiTemplate = (typeof ADI_TEMPLATES)[number]

export type AdiSettings = {
  /** none = Adi writes to nobody; selected = only the chosen participants; all = every active participant. */
  audience: 'none' | 'selected' | 'all'
  selected: string[]
  slots: Record<AdiSlot, { day: number; time: string; on: boolean }>
  /** The weekly report for Yarin and Oren. */
  report: { day: number; time: string; on: boolean }
  /** Nudge after this many days without progress in the program / without an answer to Adi. */
  noTasksDays: number
  noReplyDays: number
  /** Adi adapts the scheduled messages to each participant (otherwise she sends the texts as they are). */
  personalize: boolean
  templates: Record<AdiTemplate, string>
}

export const PROFILE = {
  name: 'עדי | מנהלת הצלחת לקוחות',
  about: 'מנהלת הצלחת הלקוחות הדיגיטלית של ירין ואורן | כאן כדי ללוות אותך בין הפגישות, לעקוב אחר ההתקדמות שלך ולוודא שיש לך את כל הכלים להצליח בעסק שלך ❤️',
}

const TEMPLATES: Record<AdiTemplate, string> = {
  welcome: `היי {שם} איזה כיף שהצטרפת אלינו! ❤️

אני עדי, מנהלת הצלחת הלקוחות הדיגיטלית של ירין ואורן ואני הולכת להיות חלק מהדרך שלך איתנו בחודשים הקרובים

התפקיד שלי הוא לוודא שיש לך את כל מה שצריך כדי להתקדם בעסק שלך, לעקוב אחרי הביצועים שלך, להבין איפה יש לך קשיים ולדאוג שירין ואורן יהיו מעודכנים בכל מה שקורה איתך גם בין הפגישות

חשוב לי {שתדע שאתה יכול|שתדעי שאת יכולה} לשתף אותי בהכל, גם בהצלחות שלך וגם בדברים שפחות עובדים כרגע

אני כאן כדי לעזור לך להפיק את המקסימום מהתהליך הזה ואני ממש מתרגשת להתחיל איתך!

מצרפת לך את פרטי הכניסה למערכת שלנו 👇

קישור למערכת: {קישור}
שם משתמש: {אימייל}
סיסמה ראשונית: {סיסמה}

בכניסה הראשונה המערכת תבקש ממך לבחור סיסמה חדשה משלך.

{תעדכן|תעדכני} אותי שהצלחת להיכנס ושהכל ברור לך ❤️`,

  intro: `היי {שם}! ❤️

אני עדי, מנהלת הצלחת הלקוחות הדיגיטלית של ירין ואורן, ומהיום אני חלק מהדרך שלך איתנו

התפקיד שלי הוא לוודא שיש לך את כל מה שצריך כדי להתקדם בעסק שלך, לעקוב אחרי הביצועים שלך, להבין איפה יש לך קשיים ולדאוג שירין ואורן יהיו מעודכנים בכל מה שקורה איתך גם בין הפגישות

חשוב לי {שתדע שאתה יכול|שתדעי שאת יכולה} לשתף אותי בהכל, גם בהצלחות שלך וגם בדברים שפחות עובדים כרגע

אני כאן בוואטסאפ, {תשמור|תשמרי} את המספר ❤️
המערכת שלנו: {קישור}`,

  weekStart: `בוקר טוב {שם} ושבוע מבורך ❤️

אני רוצה שנתחיל את השבוע הזה בצורה מסודרת עם פוקוס על הדברים שבאמת יקדמו אותך בעסק

אשמח {שתשתף|שתשתפי} אותי מה שלושת הדברים המרכזיים {שאתה רוצה|שאת רוצה} להספיק השבוע ומה מבחינתך יגרום לך לסיים את השבוע בתחושה שבאמת התקדמת?

בנוסף יש משהו {שאתה מרגיש שאתה צריך|שאת מרגישה שאת צריכה} בו עזרה מירין או מאורן כדי להתחיל את השבוע בצורה חזקה?`,

  midWeek: `היי {שם} מה שלומך? ❤️

אנחנו כבר באמצע שבוע ורציתי לבדוק איך {אתה מתקדם|את מתקדמת} עם הדברים שהגדרת לעצמך בתחילת השבוע

מה כבר הספקת לבצע ומה עדיין פתוח אצלך? ומ-1 עד 10, איך המוטיבציה שלך השבוע?

חשוב לי גם להבין אם יש משהו {שאתה מסתבך|שאת מסתבכת} איתו או {מרגיש שאתה לא מספיק בטוח|מרגישה שאת לא מספיק בטוחה} בו כדי שאוכל לדאוג {שתקבל|שתקבלי} מענה ולא {תישאר תקוע|תישארי תקועה} עד הפגישה הבאה שלנו`,

  weekEnd: `היי {שם} רגע לפני שאנחנו מסיימים את השבוע אני רוצה שנעשה סיכום קטן ביחד ❤️

1. מה ההישג הכי משמעותי שלך השבוע?
2. איזה משימות הצלחת לסיים?
3. מה לא הצלחת לבצע ולמה?
4. כמה פניות ללקוחות פוטנציאליים יצרת וכמה תכנים העלית?
5. כמה שיחות מכירה ומכירות ביצעת, ובכמה כסף?
6. מה {אתה מרגיש|את מרגישה} שחסר לך מאיתנו כרגע כדי להתקדם יותר מהר?
7. מ-1 עד 10, כמה {אתה מרוצה|את מרוצה} מהליווי השבוע?

חשוב לי להעביר לירין ולאורן תמונת מצב אמיתית שלך כדי שנוכל לדייק את העבודה איתך בשבוע הבא

{תהיה|תהיי} איתי הכי {פתוח|פתוחה} שיש!`,

  noTasks: `היי {שם} שמתי לב שיש כמה משימות שעדיין לא התקדמנו איתן ואני רוצה להבין מה קורה אצלך

זה עניין של זמן? חוסר בהירות? קושי בביצוע? או שמשהו אחר מעסיק אותך כרגע?

חשוב לי שלא יצטברו לך משימות ושנצליח לפתור את מה שמעכב אותך כבר עכשיו`,

  noReply: `היי {שם} לא יצא לי לשמוע ממך בימים האחרונים ורציתי לוודא שהכל בסדר איתך ❤️

חשוב לנו לדעת איפה {אתה נמצא|את נמצאת} גם בתקופות {שאתה פחות פעיל|שאת פחות פעילה} כדי שנוכל לעזור לך ולא לאבד את המומנטום שבנינו ביחד

{תעדכן|תעדכני} אותי אפילו בכמה מילים איך {אתה מרגיש|את מרגישה} ואיפה הדברים עומדים כרגע`,

  followUp: `היי {שם} ❤️ רציתי לוודא {שקיבלת|שקיבלת} מענה על מה שביקשת ({נושא}). הכל ברור עכשיו, או שיש עוד משהו שאני צריכה להעביר לירין ואורן?`,

  win: `איזה כיף לשמוע!! {אלוף|אלופה} ❤️

אני ממש שמחה לראות שהעבודה שלך מתחילה להביא תוצאות

{בוא|בואי} נבין רגע מה עשית נכון הפעם ומה לדעתך גרם לעסקה הזאת להיסגר כדי שנוכל לשחזר את ההצלחה הזאת ולא להשאיר אותה בתור הצלחה חד פעמית

אני מעדכנת גם את ירין ואורן!`,

  stuck: `אני ממש מעריכה את זה {שאתה משתף|שאת משתפת} אותי בכנות ❤️

חשוב לי להבין מה בדיוק גורם לך להרגיש ככה ומה הפער בין המקום שציפית להיות בו היום לבין המקום {שאתה נמצא|שאת נמצאת} בו בפועל

אני רוצה לרכז את הדברים ולהעביר אותם לירין ולאורן כדי שנוכל להבין ביחד מה צריך לשנות ולתת לך מענה מדויק`,

  push: `אני מבינה אותך לגמרי

לא כל יום בעסק ירגיש כמו יום של התקדמות אבל חשוב שלא ניתן ליום פחות טוב להפוך לשבוע שלם בלי עשייה

{בוא|בואי} נבחר פעולה אחת {שאתה מסוגל|שאת מסוגלת} לסיים היום ושבאמת תקדם אותך

מה הפעולה הזאת ומתי {אתה יכול|את יכולה} לבצע אותה?`,
}

export const DEFAULT_ADI: AdiSettings = {
  audience: 'none',
  selected: [],
  slots: {
    weekStart: { day: 0, time: '10:00', on: true },
    midWeek: { day: 2, time: '14:00', on: true },
    weekEnd: { day: 4, time: '17:00', on: true },
  },
  report: { day: 5, time: '10:00', on: true },
  noTasksDays: 5,
  noReplyDays: 4,
  personalize: true,
  templates: TEMPLATES,
}

let cache: { at: number; value: AdiSettings } | null = null

export async function adiSettings(): Promise<AdiSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  const saved = await getSetting<Partial<AdiSettings>>('adi', {})
  const value: AdiSettings = {
    ...DEFAULT_ADI,
    ...saved,
    slots: { ...DEFAULT_ADI.slots, ...saved.slots },
    report: { ...DEFAULT_ADI.report, ...saved.report },
    templates: { ...DEFAULT_ADI.templates, ...saved.templates },
  }
  cache = { at: Date.now(), value }
  return value
}

export async function saveAdiSettings(value: AdiSettings): Promise<void> {
  await putSetting('adi', value)
  cache = null
}

export type Gender = 'male' | 'female' | null

/** Fills a text: {שם} and the other values, and {masculine|feminine} by the participant's gender. */
export function fillTemplate(template: string, values: Record<string, string>, gender: Gender): string {
  return template.replace(/\{([^{}]*)\}/g, (whole, inner: string) => {
    if (inner.includes('|')) {
      const [male = '', female = ''] = inner.split('|')
      return gender === 'female' ? female : male
    }
    return inner in values ? values[inner]! : whole
  })
}
