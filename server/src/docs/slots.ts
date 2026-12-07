import type { DocSlotKey } from '../models/BusinessDoc.ts'

// The fixed slots of "מסמכי העסק", in the order the customer sees them, and the first guess of the slot of a
// lesson from its title. The guess is written once into the plan (task.docSlot, see migrate.ts); after that Yarin
// changes the slot of a lesson in the plan editor, and the stored value wins.

export const DOC_SLOTS: { key: DocSlotKey; label: string; hint: string }[] = [
  { key: 'startMap', label: 'מפת נקודת ההתחלה', hint: 'איפה העסק עמד כשהתחלתם: שאלון הכניסה והמפה הראשונה.' },
  { key: 'moneyMap', label: 'מפת הכסף', hint: 'לאן הכסף הולך: הכנסות, הוצאות ורווח.' },
  { key: 'diagnosisMap', label: 'מפת האבחון', hint: 'מה עוצר את העסק, והמיקוד שבחרתם.' },
  { key: 'avatar', label: 'מסמך האווטאר', hint: 'מי הלקוח שלכם: טבלת האווטאר.' },
  { key: 'research', label: 'מחקר לקוחות', hint: 'השיחות עם לקוחות, ומה למדתם מהן.' },
  { key: 'offer', label: 'מסמך ההצעה', hint: 'מה מוכרים, למי ובאיזה מחיר.' },
  { key: 'brand', label: 'המותג האישי ומי אני', hint: 'הסיפור שלכם, הערכים והפרופיל.' },
  { key: 'messages', label: 'מסמך המסרים', hint: 'המסרים שהקהל שלכם צריך לשמוע.' },
  { key: 'scripts', label: 'מחברת התסריטים', hint: 'תסריטים, סיפורים וטיוטות לסרטונים.' },
  { key: 'ideas', label: 'בנק רעיונות לתוכן', hint: 'רעיונות לתוכן, מוכנים לימים שאין השראה.' },
  { key: 'hooks', label: 'בנק הוקים', hint: 'פתיחות חזקות לסרטונים.' },
  { key: 'modeling', label: 'מחברת מידולים של יוצרים', hint: 'יוצרים שאתם לומדים מהם, ומה לוקחים מהם.' },
  { key: 'salesScripts', label: 'תסריטי מכירה', hint: 'שיחות מכירה ותסריטים לפגישה עם לקוח.' },
  { key: 'objections', label: 'מאגר התנגדויות', hint: 'ההתנגדויות של הלקוחות, והתשובות שלכם.' },
  { key: 'meetings', label: 'סיכומי פגישות', hint: 'מה עשינו בפגישות, ההחלטות וההקלטות.' },
  { key: 'workPlans', label: 'תוכניות עבודה', hint: 'התוכניות, השגרה והיעדים של העסק.' },
  { key: 'other', label: 'אחר', hint: 'כל מסמך אחר של העסק.' },
]

/** First match wins, so the specific words come before the general ones. */
const RULES: [RegExp, DocSlotKey][] = [
  [/התנגד|objection/i, 'objections'],
  [/מפת האבחון|החלטת המיקוד|diagnos/i, 'diagnosisMap'],
  [/נקודת ההתחלה|שאלון כניסה|אבחון ראשוני|starting point/i, 'startMap'],
  [/כסף|מספרים|הכנסות|הוצאות|רווח|money|profit|income|expenses|revenue/i, 'moneyMap'],
  [/לוח זמנים|לוח שבועי|calendar/i, 'workPlans'],
  [/שיחת מכירה|שיחות מכירה|תסריט מכירה|מכירה|sales|follow-up template/i, 'salesScripts'],
  [/אווטאר|הלקוח האידיאלי|avatar|ideal customer|customer profile/i, 'avatar'],
  [/מחקר|ראיון|ראיונות|interview|where your customers|customer research/i, 'research'],
  [/הצעה|offer|pitch|products and prices/i, 'offer'],
  [/מי אני|מותג|ערכים|פרופיל|brand|profile/i, 'brand'],
  [/מסר|message/i, 'messages'],
  [/הוק|hook/i, 'hooks'],
  [/רעיונות|ideas/i, 'ideas'],
  [/מידול|סוגי סרטונים|modeling|creators/i, 'modeling'],
  [/תסריט|סרטון|סרטונ|סיפור|סטורי|מצלמה|script|video|story/i, 'scripts'],
  [/אבחון|מיקוד|תוכנית|30 יום|מערכת|שגרה|כחלק קבוע|plan|routine|track|goal|review/i, 'workPlans'],
]

export function guessDocSlot(title: string): DocSlotKey {
  for (const [pattern, slot] of RULES) if (pattern.test(title)) return slot
  return 'other'
}
