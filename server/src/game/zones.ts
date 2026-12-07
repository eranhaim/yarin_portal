// The route as a business journey (PDF task 06): eleven zones, each one a field of the business. Every level
// (chapter) and every lesson (task) of a plan is in one zone. Yarin can choose the zone of a level or of a lesson in
// the plan editor, and change the name, the goal and the target result of each zone. Without a choice the zone comes
// from the title (see guess), so a new plan shows its zones at once.

export const ZONE_KEYS = ['diagnosis', 'research', 'offer', 'brand', 'content', 'content30', 'leads', 'sales', 'service', 'finance', 'growth'] as const
export type ZoneKey = (typeof ZONE_KEYS)[number]

export type Zone = { key: ZoneKey; title: string; goal: string; outcome: string }

/** The zones in the order of the journey, with the words of the plan of 2026-11 as a start. */
export const ZONES: readonly Zone[] = [
  {
    key: 'diagnosis',
    title: 'אבחון העסק והמספרים',
    goal: 'להבין איפה העסק עומד היום: המספרים, נקודת ההתחלה ומה עוצר אותו.',
    outcome: 'תמונה ברורה של העסק ושל הכסף, ויעד אחד להתמקד בו.',
  },
  {
    key: 'research',
    title: 'מחקר לקוחות והיכרות עם קהל היעד',
    goal: 'להכיר לעומק את הלקוח האידיאלי: מה כואב לו, מה הוא רוצה ואיך הוא מחליט.',
    outcome: 'אווטאר לקוח שמבוסס על שיחות עם לקוחות אמיתיים.',
  },
  {
    key: 'offer',
    title: 'בניית מוצר והצעה',
    goal: 'לבנות הצעה שהלקוח מבין מיד ורוצה לקנות.',
    outcome: 'הצעה כתובה ומתומחרת, מוכנה לשיחת מכירה.',
  },
  {
    key: 'brand',
    title: 'מותג אישי ומסרים',
    goal: 'לנסח את הסיפור, הערכים והמסרים שמבדלים אתכם מכל השאר.',
    outcome: 'מסרים ברורים שחוזרים בכל תוכן ובכל שיחה.',
  },
  {
    key: 'content',
    title: 'יצירת תוכן',
    goal: 'ללמוד לכתוב ולצלם תוכן שמושך את הקהל הנכון.',
    outcome: 'תוכן שמביא צפיות ופניות מהקהל הנכון.',
  },
  {
    key: 'content30',
    title: 'תוכנית 30 יום תוכן',
    goal: 'לפרסם בעקביות לפי תוכנית של 30 יום, ולמדוד מה עובד.',
    outcome: '30 ימים של פרסום קבוע, ונוסחה של תוכן שעובד.',
  },
  {
    key: 'leads',
    title: 'יצירת פניות ולידים',
    goal: 'להפוך קהל לפניות: הנעה לפעולה, מעקב ופולואפ.',
    outcome: 'זרם קבוע של פניות מלקוחות מתאימים.',
  },
  {
    key: 'sales',
    title: 'מכירות, תרגול והתנגדויות',
    goal: 'לנהל שיחת מכירה בביטחון ולענות על התנגדויות.',
    outcome: 'יותר שיחות מכירה שנסגרות בעסקה.',
  },
  {
    key: 'service',
    title: 'שירות ושימור לקוחות',
    goal: 'לתת חוויה שגורמת ללקוחות להישאר, לחזור ולהמליץ.',
    outcome: 'לקוחות חוזרים, המלצות והפניות.',
  },
  {
    key: 'finance',
    title: 'ניהול פיננסי מתקדם',
    goal: 'לנהל הכנסות, הוצאות, רווח ותזרים לפי יעדים.',
    outcome: 'עסק רווחי עם תזרים צפוי.',
  },
  {
    key: 'growth',
    title: 'בניית מערכות, גיוס והתרחבות',
    goal: 'לבנות תהליכים וצוות, כדי שהעסק יגדל בלי שהכל תלוי בכם.',
    outcome: 'עסק שגדל בעזרת מערכות וצוות.',
  },
]

export const isZoneKey = (value: unknown): value is ZoneKey => typeof value === 'string' && (ZONE_KEYS as readonly string[]).includes(value)

/** The zones of a plan: the catalog, with the plan's own words where Yarin changed them. */
export function zonesOf(own: readonly { key?: string | null; title?: string | null; goal?: string | null; outcome?: string | null }[] | null | undefined): Zone[] {
  const byKey = new Map((own ?? []).filter((z) => isZoneKey(z.key)).map((z) => [z.key as ZoneKey, z]))
  return ZONES.map((zone) => {
    const mine = byKey.get(zone.key)
    return {
      key: zone.key,
      title: mine?.title?.trim() || zone.title,
      goal: mine?.goal?.trim() || zone.goal,
      outcome: mine?.outcome?.trim() || zone.outcome,
    }
  })
}

// Words in a title that point to a zone. The order matters: the first match is the zone of a level. "30 יום" comes
// before content, service and sales before research (their titles also say "לקוחות").
const GUESSES: readonly [ZoneKey, RegExp][] = [
  ['content30', /30\s*(יום|ימים|days?)/i],
  ['service', /שירות|שימור|חוויית לקוח|לקוחות חוזרים|service|retention|retain/i],
  ['sales', /מכיר|התנגדו|סגירת עסק|שיחת מכירה|sales|sell|objection|closing/i],
  ['leads', /לידים|(^|\s)ליד(\s|$)|פניות|פולואפ|פולו-אפ|leads|inquir/i],
  ['finance', /פיננס|תזרים|רווח|הוצאות|הכנסות|תקציב|financ|cash ?flow|budget/i],
  ['growth', /גיוס|צוות|מערכות|התרחבות|צמיחה|אוטומצי|grow|hiring|team|scal|system/i],
  ['diagnosis', /אבחון|מספרים|נקודת ההתחלה|מפת הכסף|מפת נקודת|numbers|diagnos|starting point/i],
  ['research', /מחקר|אווטאר|קהל היעד|לקוח אידיאלי|לראש של הלקוח|research|avatar|persona|audience|ideal customer/i],
  ['offer', /הצעה|ההצעה|מוצר|תמחור|offer|product|pricing/i],
  ['brand', /מותג|מסרים|הסיפור שלי|ערכים|brand|message|story|values/i],
  ['content', /תוכן|סרטון|הוק|תסריט|רילס|צילום|content|video|hook|script|reel/i],
]

/** Every zone that a text points to, in the order of GUESSES. "30 יום תוכן" is one zone, not two. */
function matches(text: string): ZoneKey[] {
  const keys = GUESSES.filter(([, words]) => words.test(text)).map(([key]) => key)
  return keys.includes('content30') ? keys.filter((key) => key !== 'content') : keys
}

type ChapterLike = { title: string; description?: string | null; zone?: string | null; tasks: readonly { _id: { toString(): string }; title: string; zone?: string | null }[] }

/**
 * The zone of every level and every lesson of a plan.
 * A lesson: its own choice, else its level's choice, else the zone its title points to among the zones of the level's
 * title (a level "מחקר לקוחות ובניית הצעה" holds two zones), else the zone of its level.
 * A level: its own choice, else the zone its title (or its description) points to, else the zone of the level before.
 */
export function placeInZones(chapters: readonly ChapterLike[]): { chapters: ZoneKey[]; tasks: Map<string, ZoneKey> } {
  const tasks = new Map<string, ZoneKey>()
  let before: ZoneKey = 'diagnosis'
  const levels = chapters.map((chapter) => {
    const chosen = isZoneKey(chapter.zone) ? chapter.zone : null
    const guessed = matches(chapter.title)
    const own = guessed.length > 0 ? guessed : matches(chapter.description ?? '')
    const zone: ZoneKey = chosen ?? own[0] ?? before
    for (const task of chapter.tasks) {
      const pick = isZoneKey(task.zone) ? task.zone : !chosen && own.length > 1 ? (matches(task.title).find((key) => own.includes(key)) ?? zone) : zone
      tasks.set(task._id.toString(), pick)
    }
    before = zone
    return zone
  })
  return { chapters: levels, tasks }
}
