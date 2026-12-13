import type { AlternativeKind, CoreKey, DeliveryKey, EditingKey, HookKind, Modeling, ModelingPlan, ShootingKey, WhyKey } from '../../../../lib/modeling'

// The Hebrew names of the modeling breakdown (Yarin's lists for the modeling upgrade, 2026-12-13).

export const HOOK_KIND_LABELS: Record<HookKind, string> = {
  curiosity: 'סקרנות',
  pain: 'כאב',
  identify: 'הזדהות',
  belief: 'שבירת אמונה',
  result: 'תוצאה',
  provocation: 'פרובוקציה',
  promise: 'הבטחה',
  mistake: 'טעות נפוצה',
  story: 'סיפור אישי',
  authority: 'סמכות מקצועית',
}

export const SHOOTING_LABELS: Record<ShootingKey, string> = {
  location: 'מיקום',
  angles: 'זוויות צילום',
  distance: 'מרחק מהמצלמה',
  framing: 'מיקום הדמות בפריים',
  light: 'תאורה',
  background: 'רקע',
  moves: 'תנועות מצלמה',
  body: 'שפת גוף',
  face: 'הבעות פנים',
  props: 'שימוש בחפצים',
  eye: 'קשר עין',
}

export const EDITING_LABELS: Record<EditingKey, string> = {
  cuts: 'קצב חיתוכים',
  transitions: 'מעברים',
  zooms: 'זומים',
  broll: 'B-roll (בירולים)',
  angleChanges: 'שינויי זוויות',
  effects: 'אפקטים',
  captions: 'כתוביות',
  emphasis: 'הדגשת מילים',
  textStyle: 'צבעים ומיקום הטקסט',
  sound: 'מוזיקה ואפקטים קוליים',
}

export const DELIVERY_LABELS: Record<DeliveryKey, string> = {
  tone: 'טון',
  speed: 'קצב דיבור',
  volume: 'עוצמת קול',
  pauses: 'הפסקות',
  stress: 'הדגשות',
  energy: 'אנרגיה',
  emotion: 'רגש',
}

export const CORE_LABELS: Record<CoreKey, string> = {
  concept: 'הקונספט המרכזי',
  message: 'המסר המרכזי',
  audience: 'למי הסרטון פונה',
  pain: 'הכאב',
  desire: 'הרצון',
  goal: 'מטרת הסרטון',
  conflict: 'הקונפליקט',
  turn: 'שינוי הכיוון',
  retention: 'מה גורם להמשיך לצפות',
  insight: 'התובנה',
}

export const WHY_LABELS: Record<WhyKey, string> = {
  stop: 'מה גורם לעצור את הגלילה?',
  identify: 'מה יוצר הזדהות?',
  curiosity: 'מה יוצר סקרנות?',
  attention: 'מה מחזיק את תשומת הלב?',
  share: 'מה גורם לשתף?',
  save: 'מה גורם לשמור?',
  trust: 'מה בונה אמון?',
  authority: 'מה בונה סמכות?',
  debate: 'מה יכול לעורר דיון?',
  leads: 'מה מוביל לפניות או למכירות?',
  improve: 'מה אפשר לשפר?',
}

/** The thirteen alternatives, in Yarin's words. */
export const ALTERNATIVE_LABELS: Record<AlternativeKind, string> = {
  hooks: 'חמישה הוקים נוספים',
  angles: 'שלוש זוויות שונות לאותו רעיון',
  s15: 'גרסה קצרה של 15 שניות',
  s30: 'גרסה של 30 שניות',
  s60: 'גרסה של 60 שניות',
  emotional: 'גרסה יותר רגשית',
  direct: 'גרסה יותר ישירה',
  professional: 'גרסה יותר מקצועית',
  provocative: 'גרסה יותר פרובוקטיבית',
  story: 'גרסת סטוריטלינג',
  leads: 'גרסה שמטרתה יצירת פניות',
  reach: 'גרסה שמטרתה חשיפה',
  trust: 'גרסה שמטרתה בניית אמון',
}

export const PLAN_LISTS: { key: 'prepare' | 'gear' | 'broll' | 'emphasize' | 'pauses'; label: string }[] = [
  { key: 'prepare', label: 'מה להכין לפני הצילום' },
  { key: 'gear', label: 'ציוד' },
  { key: 'broll', label: 'בירולים לצלם' },
  { key: 'emphasize', label: 'משפטים להדגיש' },
  { key: 'pauses', label: 'איפה לעצור' },
]

export const PLAN_COLUMNS: { key: 'time' | 'say' | 'shoot' | 'screen' | 'edit'; label: string }[] = [
  { key: 'time', label: 'זמן' },
  { key: 'say', label: 'מה אומרים' },
  { key: 'shoot', label: 'איך מצלמים' },
  { key: 'screen', label: 'טקסט על המסך' },
  { key: 'edit', label: 'הערה לעורך' },
]

export const EMPTY_PLAN: ModelingPlan = { rows: [], where: '', opening: '', editor: '', prepare: [], gear: [], broll: [], emphasize: [], pauses: [] }

/** A time in seconds as "0:07". */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The shooting plan as plain text: for the clipboard, a text file, or a message to the editor. */
export function planText(title: string, plan: ModelingPlan): string {
  const list = (label: string, items: string[]) => (items.length > 0 ? [`${label}:`, ...items.map((item) => `- ${item}`), ''] : [])
  return [
    `תוכנית צילום: ${title}`.trim(),
    '',
    ...(plan.where ? [`איפה מצלמים: ${plan.where}`] : []),
    ...(plan.opening ? [`פתיחה ויזואלית: ${plan.opening}`] : []),
    ...(plan.where || plan.opening ? [''] : []),
    ...plan.rows.flatMap((row, i) => [
      `${i + 1}. ${row.time}`.trim(),
      ...(row.say ? [`   מה אומרים: ${row.say}`] : []),
      ...(row.shoot ? [`   איך מצלמים: ${row.shoot}`] : []),
      ...(row.screen ? [`   טקסט על המסך: ${row.screen}`] : []),
      ...(row.edit ? [`   הערה לעורך: ${row.edit}`] : []),
      '',
    ]),
    ...PLAN_LISTS.flatMap(({ key, label }) => list(label, plan[key])),
    ...(plan.editor ? ['הנחיות כלליות לעורך:', plan.editor] : []),
  ]
    .join('\n')
    .trim()
}

/** Why the system does not know something that is seen in the reference. */
export function unknownWord(m: Modeling): string {
  if (m.source === 'text') return 'לא ידוע מהתמלול'
  return m.analysis?.sawFrames ? 'לא זוהה בסרטון' : 'לא הצלחנו לראות את הסרטון'
}
