import type { KnowledgeAudience, KnowledgeCategory } from './types'

// The words for the kinds of approved knowledge (PDF task 57) and for who learns it.

export const CATEGORY: Record<KnowledgeCategory, { label: string; hint: string }> = {
  knowledge: { label: 'ידע', hint: 'עובדות והסברים' },
  method: { label: 'שיטת עבודה', hint: 'איך עושים משימה מקצועית, שלב אחרי שלב' },
  procedure: { label: 'נוהל', hint: 'כלל שירות: איך עונים או פועלים במצב מסוים' },
  criteria: { label: 'קריטריונים', hint: 'איך יודעים שעבודה או תשובה טובה' },
}
export const CATEGORIES = Object.keys(CATEGORY) as KnowledgeCategory[]

export const AUDIENCE: Record<KnowledgeAudience, string> = { coaches: 'המאמנים', adi: 'עדי', both: 'עדי והמאמנים' }
export const AUDIENCES = Object.keys(AUDIENCE) as KnowledgeAudience[]
