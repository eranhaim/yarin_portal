// Live test of versions and camera lessons, with a temporary customer (no phone, so no WhatsApp) that is deleted at
// the end:
//   A. Daniel's case (2026-12-03): a corrected file after a check must make version 2, and the examiner must check
//      the new file and not the first one.
//   B. Lesson 14 (Yarin, 2026-12-06): only a video is handed in; the worksheet alone is not enough; no "move on".
//   C. Lesson 13: the worksheet and a video are both required, and the examiner checks both.
// Usage (from server/): SITE=https://... ADMIN_PASSWORD=... node scripts/versions-live-test.ts <video for 14> <video for 13>
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Worksheet } from '../src/game/content.ts'
import { DOCX_TYPE, worksheetDocx } from './worksheetDocx.ts'

const SITE = process.env.SITE!
const [video14, video13] = process.argv.slice(2)
const jar = { admin: '', customer: '' }
type Who = keyof typeof jar
type Step = { key: string; label: string; state: string; note: string }
type Flow = { steps: Step[]; current: string | null; check: string; fresh: boolean; handIn: string; complete: boolean }
type Task = { id: string; title: string; flow: Flow; mustPass?: boolean }
type View = {
  reviewing: boolean
  reviewError: string | null
  review: { attempt: number; score: number; summary: string; improvements: string[]; strengths: string[]; criteria: { criterion: string; status: string }[]; filesRead: string[]; filesSkipped: string[] } | null
  attempts: { number: number; files: string[] }[]
}

let failures = 0
function check(ok: boolean, what: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}

async function call<T>(who: Who, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T & { error?: string } }> {
  const res = await fetch(`${SITE}/api${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', Cookie: jar[who], Origin: SITE },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter(Boolean)
  if (cookies.length) jar[who] = [...jar[who].split('; ').filter(Boolean), ...cookies].join('; ')
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T & { error?: string } }
}

async function ok<T>(who: Who, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { status, data } = await call<T>(who, path, init)
  if (status >= 400) throw new Error(`${path}: ${status} ${data.error ?? ''}`)
  return data
}

const field = (id: string, label: string) => ({ id, label, help: '', type: 'long' as const, options: [], columns: [], rows: 0 })

function doc(title: string, lines: string[]): Uint8Array {
  const sheet: Worksheet = { intro: title, sections: [{ id: 'a', title, description: '', fields: lines.map((line, i) => field(`q${i}`, line)) }] }
  return worksheetDocx(title, sheet)
}

async function upload(taskId: string, fileName: string, bytes: Uint8Array, contentType: string) {
  const out = await ok<{ submission: { id: string }; upload: { url: string; headers: Record<string, string> } }>('customer', `/me/tasks/${taskId}/submissions`, {
    body: { fileName, contentType, size: bytes.length, note: '' },
  })
  const put = await fetch(out.upload.url, { method: 'PUT', headers: out.upload.headers, body: bytes })
  if (!put.ok) throw new Error(`upload ${put.status}`)
  await ok('customer', `/me/submissions/${out.submission.id}/complete`, { body: {} })
}

async function task(title: string): Promise<Task> {
  const { plan } = await ok<{ plan: { chapters: { tasks: Task[] }[] } }>('customer', '/me/plan')
  return plan.chapters.flatMap((c) => c.tasks).find((t) => t.title.startsWith(title))!
}

async function review(taskId: string): Promise<View> {
  const started = await call<{ view: View }>('customer', `/me/tasks/${taskId}/review`, { body: {} })
  if (started.status >= 400) throw new Error(`review: ${started.status} ${started.data.error ?? ''}`)
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 5000))
    const { view } = await ok<{ view: View }>('customer', `/me/tasks/${taskId}/review`)
    if (!view.reviewing) return view
  }
  throw new Error('the review did not end')
}

function show(name: string, view: View) {
  const r = view.review
  console.log(`  ${name}: version ${r?.attempt} of ${view.attempts.length}, score ${r?.score}, files read: ${r?.filesRead.join(', ')}${view.reviewError ? `, error: ${view.reviewError}` : ''}`)
  console.log(`  summary: ${r?.summary}`)
  r?.criteria.forEach((c) => console.log(`   [${c.status}] ${c.criterion}`))
  r?.improvements.forEach((f, i) => console.log(`   ${i + 1}. ${f}`))
}

const filesStep = (t: Task) => t.flow.steps.find((s) => s.key === 'files')

let customerId = ''
try {
  await ok('admin', '/admin/login', { body: { email: '', password: process.env.ADMIN_PASSWORD } })
  const { plans } = await ok<{ plans: { id: string }[] }>('admin', '/admin/plans')
  const email = `versions-test-${Date.now()}@example.com`
  const created = await ok<{ customer: { id: string }; login: { password: string; sent: boolean } }>('admin', '/admin/customers', { body: { name: 'בדיקת גרסאות', email } })
  customerId = created.customer.id
  check(!created.login.sent, 'the test customer gets no WhatsApp message')
  await ok('admin', `/admin/customers/${customerId}/plan`, { method: 'PUT', body: { planId: plans[0]!.id } })
  await ok('admin', `/admin/customers/${customerId}/route`, { method: 'PUT', body: { track: 'local', stage: null, bottleneck: null } })
  await ok('customer', '/auth/login', { body: { email, password: created.login.password } })
  await ok('customer', '/auth/password', { body: { password: 'VersionsTest123' } })

  // ---------- A. Daniel's case ----------
  console.log('\nA. A corrected file after a check (lesson 01)')
  const l01 = await task('שיעור 01')
  await upload(l01.id, 'מפת-נקודת-ההתחלה.docx', doc('שיעור 01', ['מאפייה ביתית בחיפה.', 'אין לי מספיק לקוחות.']), DOCX_TYPE)
  const v1 = await review(l01.id)
  show('version 1', v1)
  check(v1.attempts.length === 1 && v1.review?.attempt === 1, 'the first check makes version 1')
  const fix = 'מפת-נקודת-ההתחלה-מתוקן.docx'
  await upload(
    l01.id,
    fix,
    doc('שיעור 01 · מתוקן', [
      'במה העסק עוסק: מאפייה ביתית בחיפה, עוגות מעוצבות לאירועים. הלקוחות: אמהות 30-45 שמארגנות ימי הולדת לילדים.',
      'מספרים מהחודש האחרון: 18 פניות, 9 שיחות, 6 הזמנות, הכנסה 7,800 ₪, הוצאות חומרים 2,100 ₪.',
      'איפה הלידים נעלמים: 9 מתוך 18 פניות לא מקבלות שיחה, כי אני עונה רק אחרי יום. דוגמה: פנייה מיום שלישי שקיבלה תשובה ביום רביעי וכבר הזמינה ממאפייה אחרת.',
      'החסם המרכזי: זמן התגובה. היעד עד מרץ: לענות תוך שעה ולסגור 10 הזמנות בחודש.',
    ]),
    DOCX_TYPE,
  )
  const afterFix = await task('שיעור 01')
  check(afterFix.flow.fresh && afterFix.flow.check === 'none', `after the corrected file, a new version waits for a check (fresh=${afterFix.flow.fresh}, check=${afterFix.flow.check})`)
  // The bug: the screen went back to the upload. Now the hand-in is done and the check step waits for the new version
  // (this customer did not watch the lesson, so the flow may still ask for that first).
  const checkStep = afterFix.flow.steps.find((x: { key: string }) => x.key === 'check') as { state: string; note: string } | undefined
  check(afterFix.flow.current !== 'files' && checkStep?.note === 'גרסה חדשה מחכה לבדיקה', `the screen does not go back to the upload; the check waits for the new version (${afterFix.flow.current}, "${checkStep?.note}")`)
  const v2 = await review(l01.id)
  show('version 2', v2)
  check(v2.attempts.length === 2 && v2.review?.attempt === 2, 'the check of the corrected file makes version 2')
  check(Boolean(v2.review?.filesRead.includes(fix)) && v2.review?.filesRead.length === 1, `the examiner read only the corrected file (${v2.review?.filesRead.join(', ')})`)
  check(JSON.stringify(v2.attempts[1]?.files) === JSON.stringify([fix]), 'version 2 lists only the corrected file')

  // Open level 4: everything before lesson 13 is marked as done.
  const { plan } = await ok<{ plan: { chapters: { tasks: Task[] }[] } }>('customer', '/me/plan')
  for (const t of plan.chapters.flatMap((c) => c.tasks)) {
    if (t.title.startsWith('שיעור 13')) break
    await ok('admin', `/admin/customers/${customerId}/plan/tasks/${t.id}`, { method: 'PATCH', body: { status: 'completed' } })
  }

  // ---------- B. Lesson 14: only the video ----------
  console.log('\nB. Lesson 14: the video is the hand-in')
  let l14 = await task('שיעור 14')
  check(l14.flow.handIn === 'video' && Boolean(l14.mustPass), `lesson 14 asks for a video and must pass (${l14.flow.handIn}, ${l14.mustPass})`)
  check(filesStep(l14)?.label === 'מצלמים ומגישים', `the step is called "${filesStep(l14)?.label}"`)
  await upload(l14.id, 'הכנה-לצילום.docx', doc('שיעור 14 · הכנה', ['התסריט שבחרתי: למה המחיר שלי גבוה.', 'אני מדבר אל בעלת בית שחוששת מעבודה לא טובה.']), DOCX_TYPE)
  l14 = await task('שיעור 14')
  check(filesStep(l14)?.state !== 'done' && filesStep(l14)?.note === 'חסר סרטון', `the worksheet alone does not hand in the task (${filesStep(l14)?.state}, "${filesStep(l14)?.note}")`)
  const early = await call('customer', `/me/tasks/${l14.id}/review`, { body: {} })
  check(early.status === 409, `the examiner does not start without a video (${early.status}: ${early.data.error ?? ''})`)
  await upload(l14.id, basename(video14!), new Uint8Array(readFileSync(video14!)), 'video/mp4')
  l14 = await task('שיעור 14')
  check(filesStep(l14)?.state === 'done' && !l14.flow.complete, 'with the video the hand-in is done, and the task is not closed by the upload')
  const v14 = await review(l14.id)
  show('lesson 14', v14)
  check(Boolean(v14.review?.filesRead.includes(basename(video14!))), 'the examiner watched the video')
  const moveOn = await call('customer', `/me/tasks/${l14.id}/move-on`, { body: {} })
  check(moveOn.status === 409, `no "move on" in a must-pass task (${moveOn.status})`)
  l14 = await task('שיעור 14')
  check(l14.flow.complete === ((v14.review?.score ?? 0) >= 70 && l14.flow.check === 'passed'), `the task closes only on a pass (score ${v14.review?.score}, check ${l14.flow.check}, complete ${l14.flow.complete})`)

  // ---------- C. Lesson 13: the worksheet and the video ----------
  console.log('\nC. Lesson 13: the plan and the video')
  let l13 = await task('שיעור 13')
  check(l13.flow.handIn === 'both', `lesson 13 asks for both (${l13.flow.handIn})`)
  await upload(l13.id, basename(video13!), new Uint8Array(readFileSync(video13!)), 'video/mp4')
  l13 = await task('שיעור 13')
  check(filesStep(l13)?.note === 'חסר דף העבודה' && filesStep(l13)?.state !== 'done', `the video alone does not hand in the task ("${filesStep(l13)?.note}")`)
  const noPlan = await call('customer', `/me/tasks/${l13.id}/review`, { body: {} })
  check(noPlan.status === 409, `the examiner does not start without the worksheet (${noPlan.status}: ${noPlan.data.error ?? ''})`)
  await upload(
    l13.id,
    'סוגי-סרטונים-תכנון.docx',
    doc('שיעור 13 · תכנון', [
      'שלושת התסריטים: "שלוש טעויות בהתקנת מצלמות", "מה עושים אחרי פריצה", "מערכת ישנה מול חדשה". בחרתי בהם כי אלה השאלות שהלקוחות שואלים הכי הרבה.',
      'סרטון 1: אווטארי, סוג "טעויות נפוצות", לבעלי בתים פרטיים. הצופה לוקח רשימת בדיקה לבית שלו. ויזואלי: מדבר למצלמה ליד מצלמה מותקנת, עם קאטים לדוגמאות.',
      'סרטון 2: ויראלי, סיפור אמיתי מלקוח אחרי פריצה. ויזואלי: וולוג קצר מהשטח.',
      'סרטון 3: אווטארי, השוואה. ויזואלי: מסך מפוצל של תמונה ישנה מול חדשה.',
      'הפקה: טלפון, חצובה, מיקרופון דש. מצלמים ביום שלישי בבוקר באור טבעי. עריכה בקאפקאט, כתוביות.',
      'מה הפקתי: את סרטון 1. מה למדתי: לפתוח ישר בטעות הראשונה בלי הקדמה.',
    ]),
    DOCX_TYPE,
  )
  l13 = await task('שיעור 13')
  check(filesStep(l13)?.state === 'done', 'with the worksheet and the video the hand-in is done')
  const v13 = await review(l13.id)
  show('lesson 13', v13)
  check((v13.review?.filesRead.length ?? 0) === 2, `the examiner read both parts (${v13.review?.filesRead.join(', ')})`)
} catch (err) {
  failures++
  console.log(`STOPPED  ${err instanceof Error ? err.message : String(err)}`)
} finally {
  if (customerId) console.log('\ncleanup (customer, files, data):', await ok<{ ok: boolean }>('admin', `/admin/customers/${customerId}`, { method: 'DELETE' }).then((r) => r.ok))
  console.log(failures ? `\n${failures} checks FAILED` : '\nall checks passed')
  process.exitCode = failures ? 1 : 0
}
