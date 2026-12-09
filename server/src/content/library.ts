import { getSetting, putSetting } from '../models/Game.ts'
import { MethodItem, toMethodView, type MethodConcept, type MethodKind, type MethodTag, type MethodView } from '../models/MethodItem.ts'

// The method library: what the customer's content tools show (models/MethodItem.ts). The team writes it in the admin.
// The first start of the server adds short starter texts, once, so the tools work from day one: the names of the
// methods and the families come from Yarin's plan, the short explanations were written by the developer and are
// marked "starter" in the admin until Yarin or Oran rewrite them. Yarin's own long material (the 16 story templates,
// the 9 visual concepts, the full hook warehouse) is added by the team.

/** The published library, in the order that the team set. */
export async function publishedLibrary(): Promise<MethodView[]> {
  const items = await MethodItem.find({ published: true }).sort({ kind: 1, order: 1, createdAt: 1 }).limit(1500)
  return items.map((item) => toMethodView(item))
}

/** The fixed keys that the tools know. */
export const IDEA_METHOD_KEYS = ['avatar-brainstorm', 'ten-in-ten', 'weekly-journal', 'daily-capture', 'modeling'] as const
export const CAMERA_KEYS = ['energy', 'stutter', 'connection', 'formal', 'natural', 'gear', 'staged'] as const

type Starter = {
  kind: MethodKind
  key?: string
  title: string
  summary?: string
  body?: string
  steps?: [string, string][]
  examples?: string[]
  pros?: string[]
  cons?: string[]
  concept?: MethodConcept
  family?: string
  links?: string[]
  tags?: MethodTag[]
  lesson?: string
}

const STARTERS: Starter[] = [
  // ---------- The two strategic concepts (lesson 13) ----------
  {
    kind: 'strategy',
    key: 'avatar',
    title: 'קונספט אווטארי',
    summary: 'תוכן שמדבר אל הלקוח המדויק שלכם: הכאבים, האמונות והרצונות שלו. בונה אמון ומביא פניות מאנשים שמתאימים לכם.',
    lesson: '13',
  },
  {
    kind: 'strategy',
    key: 'viral',
    title: 'קונספט ויראלי',
    summary: 'תוכן שנועד להגיע לקהל רחב וחדש: נושא שכל אחד מתחבר אליו, קצב מהיר ורצון לשתף. מביא חשיפה ועוקבים חדשים.',
    lesson: '13',
  },
  // ---------- The five idea methods (lesson 08) ----------
  {
    kind: 'ideaMethod',
    key: 'avatar-brainstorm',
    title: 'בריינסטורמינג אווטאר',
    summary: 'בוחרים כאב, אמונה או רצון אחד של הלקוח מהאווטאר, ומוציאים ממנו כמה רעיונות.',
    body: 'התחילו מהפריט שהכי כואב ללקוח. רעיון טוב נשמע כמו משפט שהלקוח היה אומר בעצמו. אם יצאו פחות משלושה רעיונות, בחרו פריט אחר.',
    steps: [
      ['בוחרים פריט אחד', 'כאב, אמונה מגבילה, טעות או רצון מתוך מסמך האווטאר.'],
      ['שואלים עליו שאלות', 'מה הלקוח אומר לעצמו ברגע הזה? מה הוא כבר ניסה? מה הוא עוד לא יודע?'],
      ['כל תשובה היא רעיון', 'רושמים כל תשובה כרעיון לסרטון, במשפט אחד.'],
    ],
    lesson: '08',
  },
  {
    kind: 'ideaMethod',
    key: 'ten-in-ten',
    title: 'עשרה רעיונות בעשר דקות',
    summary: 'מפעילים טיימר של 10 דקות וכותבים 10 רעיונות בלי לשפוט. הכמות פותחת את הראש.',
    body: 'המטרה היא כמות, לא איכות. רק אחרי שהטיימר נגמר בודקים כל רעיון בשלוש השאלות.',
    steps: [
      ['מפעילים טיימר', 'עשר דקות, בלי טלפון ובלי הסחות.'],
      ['כותבים בלי לעצור', 'לא מתקנים ולא מוחקים. גם רעיון חלש נכנס לרשימה.'],
      ['בוחרים שלושה', 'בסוף בודקים כל רעיון בשלוש שאלות הרלוונטיות ושומרים את הטובים.'],
    ],
    lesson: '08',
  },
  {
    kind: 'ideaMethod',
    key: 'weekly-journal',
    title: 'היומן השבועי שלי',
    summary: 'פעם בשבוע עוברים על מה שקרה בעסק ובחיים, ומוצאים בו תוכן אמיתי.',
    body: 'קבעו זמן קבוע בשבוע. כתבו מה קרה באמת, בלי לייפות: הרגעים הקטנים הם התוכן הכי אמין.',
    steps: [
      ['מה לקוח שאל אותי השבוע?', ''],
      ['מה קרה בעבודה שהפתיע אותי?', ''],
      ['מה למדתי או במה שיניתי את דעתי?', ''],
      ['איזה רגע אישי מהשבוע קשור לעסק?', ''],
    ],
    lesson: '08',
  },
  {
    kind: 'ideaMethod',
    key: 'daily-capture',
    title: 'שמירת רעיונות שעולים במהלך היום',
    summary: 'רעיון שלא נרשם, נעלם. רושמים מיד, במשפט אחד, ומפתחים אחר כך.',
    body: 'שמרו את האתר במסך הבית של הטלפון, כדי שהרישום ייקח שנייה. הרעיון מחכה בבנק עד שתבחרו אותו.',
    steps: [
      ['רושמים מיד', 'שאלה של לקוח, משפט ששמעתם, מחשבה בדרך. משפט אחד מספיק.'],
      ['פעם ביום עוברים', 'מוחקים את מה שלא מתאים, ומעבירים לתסריט את מה ששווה.'],
    ],
    lesson: '08',
  },
  {
    kind: 'ideaMethod',
    key: 'modeling',
    title: 'מידול תוכן',
    summary: 'לוקחים סרטון שעבד אצל יוצר אחר, מבינים למה הוא עבד, ובונים רעיון משלכם על אותו עיקרון. לא מעתיקים.',
    body: 'לוקחים את העיקרון, לא את המילים. אם הרעיון שלכם נשמע כמו העתק, שנו את הסיפור או את הזווית.',
    steps: [
      ['בוחרים סרטון', 'סרטון שעבד, בתחום שלכם או בתחום אחר.'],
      ['מפרקים אותו', 'מה ההוק? מה המבנה? למה אנשים שמרו או שיתפו?'],
      ['מתאימים אליכם', 'אותו עיקרון, עם הלקוח שלכם, הסיפור שלכם והשפה שלכם.'],
    ],
    lesson: '08',
  },
  // ---------- Camera difficulties (lesson 14) ----------
  {
    kind: 'cameraDrill',
    key: 'energy',
    title: 'חוסר אנרגיה',
    summary: 'המצלמה "אוכלת" אנרגיה: מה שמרגיש לכם רגיל נראה בסרטון עייף.',
    steps: [
      ['מעלים הילוך', 'לפני הטייק זזים חצי דקה, ומדברים קצת יותר חזק ומהר ממה שנוח.'],
      ['שני טייקים', 'טייק רגיל וטייק "מוגזם". בדרך כלל השני נראה הכי טבעי.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'stutter',
    title: 'גמגום ותקיעות',
    summary: 'תקיעות באות בדרך כלל מהניסיון לזכור משפטים מדויקים.',
    steps: [
      ['מדברים מנקודות', 'שלוש נקודות על פתק במקום טקסט מלא.'],
      ['משפט אחד בכל טייק', 'מצלמים משפט, עוצרים וממשיכים. בעריכה מחברים.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'connection',
    title: 'חוסר חיבור לנושא',
    summary: 'כשהנושא לא באמת חשוב לכם, הצופה מרגיש את זה.',
    steps: [
      ['למה זה חשוב לי?', 'לפני הצילום עונים במשפט אחד: למה הנושא חשוב לי ולמי הוא יעזור.'],
      ['מדברים לאדם אחד', 'מדמיינים לקוח אמיתי אחד ומדברים רק אליו.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'formal',
    title: 'דיבור פורמלי מדי',
    summary: 'שפה של מצגת מרחיקה. בסרטון מדברים כמו בהודעה קולית לחבר.',
    steps: [
      ['הודעה קולית קודם', 'מספרים את הרעיון בהודעה קולית לחבר, ומשתמשים במילים שיצאו.'],
      ['מחליפים מילים גבוהות', 'כל מילה שלא הייתם אומרים בשיחה, מחליפים במילה פשוטה.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'natural',
    title: 'חוסר טבעיות',
    summary: 'כשמנסים "להיראות טוב", האדם שמאחורי העסק נעלם.',
    steps: [
      ['מתחילים באמצע', 'פותחים כאילו השיחה כבר רצה: "אז תקשיבו..."'],
      ['מדברים תוך כדי פעולה', 'הליכה, הכנת קפה או סידור השולחן מורידים את המתח.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'gear',
    title: 'בעיות בציוד',
    summary: 'סאונד חלש ותאורה חשוכה פוגעים בסרטון יותר מכל דבר אחר.',
    steps: [
      ['אור מול הפנים', 'עומדים מול חלון, לא עם הגב אליו.'],
      ['סאונד קרוב', 'הטלפון קרוב, חדר קטן עם רהיטים, או מיקרופון דש פשוט.'],
      ['בדיקה של 10 שניות', 'מצלמים 10 שניות ושומעים באוזניות לפני הטייק האמיתי.'],
    ],
    lesson: '14',
  },
  {
    kind: 'cameraDrill',
    key: 'staged',
    title: 'סיטואציית צילום מהונדסת מדי',
    summary: 'כשהכול מתוכנן ומבוים, הצופה מרגיש פרסומת.',
    steps: [
      ['מצלמים את מה שכבר קורה', 'משלבים את הצילום ביום עבודה רגיל.'],
      ['פחות שליטה', 'לא מתקנים כל פרט. טעות קטנה נותנת אמינות.'],
    ],
    lesson: '14',
  },
  // ---------- Hook families (lesson 12): the names; the team adds the original templates ----------
  { kind: 'hookFamily', title: 'תיעוד מסע', summary: 'מראים תהליך שקורה עכשיו, והקהל רוצה לדעת איך הוא נגמר.', lesson: '12' },
  { kind: 'hookFamily', title: 'שבירת מיתוסים', summary: 'אומרים שמשהו שכולם מאמינים בו לא נכון.', lesson: '12' },
  { kind: 'hookFamily', title: 'תהליך צעד אחר צעד', summary: 'מבטיחים דרך ברורה בכמה צעדים.', lesson: '12' },
  { kind: 'hookFamily', title: 'טעויות ואזהרות', summary: 'מזהירים מטעות שהקהל עושה בלי לדעת.', lesson: '12' },
  { kind: 'hookFamily', title: 'סמכות ותוצאות', summary: 'פותחים בתוצאה אמיתית או בניסיון שמראה שאתם יודעים על מה אתם מדברים.', lesson: '12' },
  { kind: 'hookFamily', title: 'דעות נוגדות', summary: 'לוקחים עמדה ברורה שלא כולם מסכימים איתה.', lesson: '12' },
  { kind: 'hookFamily', title: 'מוטיבציה', summary: 'פונים לרגש ולרצון של הקהל להשתנות.', lesson: '12' },
  { kind: 'hookFamily', title: 'קריאה לפעולה', summary: 'פונים ישירות לקהל ומבקשים ממנו לעשות משהו.', lesson: '12' },
  {
    kind: 'hookTemplate',
    family: 'טעויות ואזהרות',
    title: 'אם אתם [פעולה שהקהל עושה], תעצרו רגע.',
    summary: 'מתאים כשיש טעות נפוצה שהקהל עושה בלי לדעת.',
    examples: ['אם אתם מעלים סטורי כל יום ואין פניות, תעצרו רגע.'],
  },
  {
    kind: 'hookTemplate',
    family: 'שבירת מיתוסים',
    title: 'כולם אומרים ש[אמונה נפוצה]. זה לא נכון, והנה למה.',
    summary: 'מתאים לאמונה מגבילה מהאווטאר.',
    examples: ['כולם אומרים שצריך הרבה עוקבים כדי למכור. זה לא נכון, והנה למה.'],
  },
  {
    kind: 'hookTemplate',
    family: 'תהליך צעד אחר צעד',
    title: '[מספר] צעדים ל[תוצאה רצויה], בלי [מה שהקהל שונא].',
    summary: 'מתאים לטיפ מעשי עם סדר ברור.',
    examples: ['3 צעדים לסטורי שמביא הודעות, בלי לרקוד מול המצלמה.'],
  },
  {
    kind: 'hookTemplate',
    family: 'תיעוד מסע',
    title: 'יום [מספר] מתוך [מספר] שבו אני [מה שעושים].',
    summary: 'מתאים לסדרה ולאתגר, כשהקהל יכול ללוות אתכם.',
    examples: ['יום 4 מתוך 30 שבו אני מעלה סרטון כל יום.'],
  },
  // ---------- Writing formats (lessons 19 and 20) ----------
  {
    kind: 'writingTemplate',
    title: 'סטוריטלינג',
    summary: 'ארבעה חלקים: הסיפור, נקודת השבירה, התובנה והתמורה.',
    steps: [
      ['הסיפור', 'מה קרה? איפה הייתם, מי היה שם ומה הרגשתם? רגע אחד אמיתי.'],
      ['נקודת השבירה', 'מה השתנה או נשבר באותו רגע?'],
      ['התובנה', 'מה הבנתם בעקבות זה, במשפט אחד?'],
      ['התמורה', 'מה הצופה מרוויח מהתובנה הזו, ומה הוא יכול לעשות עכשיו?'],
    ],
    lesson: '19',
  },
  {
    kind: 'writingTemplate',
    title: 'שינוי תפיסה',
    summary: 'ארבעה חלקים: הבעיה או האמונה של הקהל, למה הוא חושב ככה, נקודת מבט שונה והתמורה.',
    steps: [
      ['הבעיה או האמונה', 'מה הקהל שלכם חושב או עושה היום, במילים שלו?'],
      ['למה הוא חושב ככה', 'מאיפה האמונה הזו באה? למה היא הגיונית מבחינתו?'],
      ['נקודת מבט שונה', 'איך אתם רואים את זה אחרת, ועל מה זה מבוסס אצלכם?'],
      ['התמורה', 'מה ישתנה אצלו אם יאמץ את נקודת המבט החדשה?'],
    ],
    lesson: '20',
  },
  // ---------- Video types (lesson 13): a few to start with ----------
  {
    kind: 'videoType',
    title: 'טיפ מקצועי קצר',
    concept: 'avatar',
    summary: 'להראות ידע ולבנות אמון.',
    body: 'כשיש לכם תשובה פשוטה לשאלה שהלקוחות שואלים שוב ושוב.',
    steps: [
      ['מתחילים בבעיה', 'ההוק מציג את הבעיה של הלקוח, לא את הטיפ.'],
      ['טיפ אחד בלבד', 'דבר אחד שאפשר לעשות כבר היום.'],
    ],
    links: ['טעויות ואזהרות', 'תהליך צעד אחר צעד'],
    lesson: '13',
  },
  {
    kind: 'videoType',
    title: 'סיפור אישי',
    concept: 'avatar',
    summary: 'חיבור אישי ואמון: הקהל מכיר את האדם שמאחורי העסק.',
    body: 'כשיש לכם רגע אמיתי מהדרך שמתחבר לכאב או לרצון של הלקוח.',
    steps: [['רגע אחד', 'לא כל הביוגרפיה: רגע אחד, עם פרטים.']],
    links: ['סטוריטלינג', 'תיעוד מסע', 'מוטיבציה'],
    lesson: '13',
  },
  {
    kind: 'videoType',
    title: 'שבירת אמונה',
    concept: 'both',
    summary: 'לשנות דרך חשיבה של הקהל, ולהראות שיש דרך אחרת.',
    body: 'כשיש אמונה מגבילה שחוזרת אצל הלקוחות שלכם.',
    links: ['שינוי תפיסה', 'שבירת מיתוסים', 'דעות נוגדות'],
    lesson: '13',
  },
  {
    kind: 'videoType',
    title: 'נושא לקהל רחב',
    concept: 'viral',
    summary: 'חשיפה ועוקבים חדשים.',
    body: 'כשהנושא נוגע כמעט לכל אחד, לא רק ללקוחות שלכם.',
    links: ['דעות נוגדות', 'מוטיבציה'],
    lesson: '13',
  },
  // ---------- Visual concepts (lesson 13): two to start with; the team adds the nine originals ----------
  {
    kind: 'visualConcept',
    title: 'מדברים מול המצלמה',
    summary: 'אתם, המצלמה ומסר אחד. הפשוט מכולם.',
    pros: ['קל ומהיר לצלם', 'בונה היכרות ואמון'],
    cons: ['דורש ביטחון מול המצלמה', 'פחות תנועה לעין'],
    tags: ['tripod'],
    lesson: '13',
  },
  {
    kind: 'visualConcept',
    title: 'קול ברקע על צילומי עבודה',
    summary: 'מקליטים את התסריט בקול, ומעליו שמים צילומים מהעבודה.',
    pros: ['לא חייבים להופיע מול המצלמה', 'מראה את העבודה עצמה'],
    cons: ['דורש עריכה', 'פחות חיבור אישי'],
    tags: ['edit', 'work'],
    lesson: '13',
  },
]

/** Adds the starter texts, once. Additive: it never changes or removes an item that exists. */
export async function seedMethodLibrary(): Promise<void> {
  if (await getSetting('migration:method-library', false)) return
  if ((await MethodItem.estimatedDocumentCount()) === 0) {
    const ids = new Map<string, string>()
    const order = new Map<MethodKind, number>()
    // Families and formats first: the templates and the video types point to them.
    const rank = (s: Starter) => (s.kind === 'hookFamily' || s.kind === 'writingTemplate' ? 0 : 1)
    for (const s of [...STARTERS].sort((a, b) => rank(a) - rank(b))) {
      const n = order.get(s.kind) ?? 0
      order.set(s.kind, n + 1)
      const created = await MethodItem.create({
        kind: s.kind,
        key: s.key ?? '',
        title: s.title,
        summary: s.summary ?? '',
        body: s.body ?? '',
        steps: (s.steps ?? []).map(([title, text]) => ({ title, text })),
        examples: s.examples ?? [],
        pros: s.pros ?? [],
        cons: s.cons ?? [],
        concept: s.concept ?? '',
        parentId: s.family ? (ids.get(s.family) ?? null) : null,
        links: (s.links ?? []).flatMap((title) => (ids.has(title) ? [ids.get(title)!] : [])),
        tags: s.tags ?? [],
        lesson: s.lesson ?? '',
        order: n,
        published: true,
        starter: true,
        updatedBy: '',
      })
      ids.set(s.title, created.id as string)
    }
    console.log(`Added ${STARTERS.length} starter items to the method library`)
  }
  await putSetting('migration:method-library', true)
}
