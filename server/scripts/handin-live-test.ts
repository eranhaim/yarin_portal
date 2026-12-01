// Live test of the file hand-in: a temporary customer (no phone, so no WhatsApp) uploads a filled Word file for
// lesson 01, the examiner checks it, a second upload makes version 2, and the customer is deleted at the end.
// Usage (from server/): SITE=https://... ADMIN_PASSWORD=... node scripts/handin-live-test.ts
import type { Worksheet } from '../src/game/content.ts'
import { DOCX_TYPE, worksheetDocx } from '../src/game/worksheetDocx.ts'

const SITE = process.env.SITE!
const jar = { admin: '', customer: '' }
type Who = keyof typeof jar

async function call<T>(who: Who, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${SITE}/api${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', Cookie: jar[who], Origin: SITE },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter(Boolean)
  if (cookies.length) jar[who] = [...jar[who].split('; ').filter(Boolean), ...cookies].join('; ')
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok && res.status !== 202) throw new Error(`${path}: ${res.status} ${data.error ?? ''}`)
  return data
}

function filledDoc(version: number): Uint8Array {
  const answers: Worksheet = {
    intro: 'דף עבודה של שיעור 01, מולא על העסק שלי.',
    sections: [
      {
        id: 'a',
        title: 'איפה העסק היום',
        description: '',
        fields: [
          { id: 'q1', label: 'במה העסק עוסק: מאפייה ביתית בחיפה, עוגות מעוצבות לאירועים. הלקוחות: אמהות 30-45 שמארגנות ימי הולדת.', help: '', type: 'long', options: [], columns: [], rows: 0 },
          { id: 'q2', label: `מספרים: 18 פניות בחודש, 9 שיחות, 6 הזמנות, הכנסה 7,800 ₪ (גרסה ${version})`, help: '', type: 'long', options: [], columns: [], rows: 0 },
          { id: 'q3', label: version > 1 ? 'החסם: רק 6 מתוך 18 פניות נסגרות כי אני עונה אחרי יום. היעד: לענות תוך שעה ולסגור 10 בחודש עד מרץ.' : 'החסם: אין לי מספיק לקוחות.', help: '', type: 'long', options: [], columns: [], rows: 0 },
        ],
      },
    ],
  }
  return worksheetDocx('שיעור 01 · מולא', answers)
}

async function upload(taskId: string, version: number) {
  const bytes = filledDoc(version)
  const out = await call<{ submission: { id: string }; upload: { url: string; headers: Record<string, string> } }>('customer', `/me/tasks/${taskId}/submissions`, {
    body: { fileName: `שיעור-01-גרסה-${version}.docx`, contentType: DOCX_TYPE, size: bytes.length, note: '' },
  })
  const put = await fetch(out.upload.url, { method: 'PUT', headers: out.upload.headers, body: bytes })
  if (!put.ok) throw new Error(`upload ${put.status}`)
  await call('customer', `/me/submissions/${out.submission.id}/complete`, { body: {} })
}

async function review(taskId: string) {
  await call('customer', `/me/tasks/${taskId}/review`, { body: {} })
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000))
    const { view } = await call<{ view: { reviewing: boolean; reviewError: string | null; review: { score: number; summary: string; filesRead: string[] } | null; attempts: { number: number }[] } }>('customer', `/me/tasks/${taskId}/review`)
    if (!view.reviewing) return view
  }
  throw new Error('the review did not end')
}

let customerId = ''
try {
  await call('admin', '/admin/login', { body: { email: '', password: process.env.ADMIN_PASSWORD } })
  const { plans } = await call<{ plans: { id: string }[] }>('admin', '/admin/plans')
  const email = `handin-test-${Date.now()}@example.com`
  const created = await call<{ customer: { id: string }; login: { password: string; sent: boolean } }>('admin', '/admin/customers', { body: { name: 'בדיקת הגשה', email } })
  customerId = created.customer.id
  console.log('customer created; WhatsApp sent:', created.login.sent)
  await call('admin', `/admin/customers/${customerId}/plan`, { method: 'PUT', body: { planId: plans[0]!.id } })
  await call('customer', '/auth/login', { body: { email, password: created.login.password } })
  await call('customer', '/auth/password', { body: { password: 'HandInTest123' } })
  const { plan } = await call<{ plan: { chapters: { tasks: { id: string; title: string; flow: { steps: { key: string; state: string }[] } }[] }[] } }>('customer', '/me/plan')
  const task = plan.chapters.flatMap((c) => c.tasks).find((t) => t.title.startsWith('שיעור 01'))!
  console.log('steps:', task.flow.steps.map((s) => `${s.key}:${s.state}`).join(' > '))
  await upload(task.id, 1)
  const v1 = await review(task.id)
  console.log('version 1 -> versions:', v1.attempts.length, '| score:', v1.review?.score, '| files read:', v1.review?.filesRead.join(', '), v1.reviewError ?? '')
  console.log('  ', v1.review?.summary)
  await upload(task.id, 2)
  const v2 = await review(task.id)
  console.log('version 2 -> versions:', v2.attempts.length, '| score:', v2.review?.score, v2.reviewError ?? '')
  console.log('  ', v2.review?.summary)
} finally {
  if (customerId) console.log('cleanup:', await call<{ ok: boolean }>('admin', `/admin/customers/${customerId}`, { method: 'DELETE' }).then((r) => r.ok))
}
