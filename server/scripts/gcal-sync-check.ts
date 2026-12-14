// Checks the Google Calendar sync (Yarin's 12/10 list, item 16) without a Google account.
//
// Part A: the customer's own calendar, against the stand-in for Google (src/gcal/fakeClient.ts): creates, updates,
//   deletes, a second sync that writes nothing, kinds that are turned off, a moved meeting, token renewal, a revoked
//   permission, a rate limit with its waits, a deleted calendar, disconnect, and two customers that never mix.
// Part B: the real client and the team's meeting sync, against a small stand-in for Google's HTTP answers
//   (globalThis.fetch is replaced): the error kinds, and the invitation to the customer (set, moved in place,
//   cancelled, turned off).
//
// It uses a database of its own on the local MongoDB and drops it at the end. Nothing leaves the computer.
// Run: node server/scripts/gcal-sync-check.ts
import assert from 'node:assert/strict'

process.env.NODE_ENV = 'test'
process.env.MONGO_URI ||= 'mongodb://localhost:27018'
process.env.MONGO_DB = `gcal_check_${process.pid}`
process.env.ADMIN_PASSWORD ||= 'check-only'
process.env.SESSION_SECRET ||= 'check-only-secret-check-only-secret-0123456789'
process.env.APP_URL = 'https://portal.test'
process.env.GOOGLE_CLIENT_ID = 'check-client-id'
process.env.GOOGLE_CLIENT_SECRET = 'check-client-secret'
delete process.env.GCAL_FAKE

const { default: mongoose } = await import('mongoose')
const { connectDb, disconnectDb } = await import('../src/db.ts')
const { calendarClient, useCalendarClient, CalError } = await import('../src/gcal/client.ts')
const { fakeClient } = await import('../src/gcal/fakeClient.ts')
const sync = await import('../src/gcal/customerSync.ts')
const { saveInviteSetting } = await import('../src/gcal/invites.ts')
const google = await import('../src/googleCalendar.ts')
const { makeCustomerState, readCustomerState } = await import('../src/routes/me/googleCalendar.ts')
const { AdiThread } = await import('../src/models/Adi.ts')
const { ContentItem } = await import('../src/models/Content.ts')
const { ContentRoutine } = await import('../src/models/ContentRoutine.ts')
const { Customer } = await import('../src/models/Customer.ts')
const { CustomerCalendar } = await import('../src/models/CustomerCalendar.ts')
const { FollowTask } = await import('../src/models/FollowTask.ts')
const { GoogleCalendar } = await import('../src/models/GoogleCalendar.ts')
const { MeetingPrep } = await import('../src/models/MeetingPrep.ts')
const { addDays } = await import('../src/content/routine.ts')
const { israelDay } = await import('../src/game/crm.ts')

const HOUR = 3_600_000
const DAY = 24 * HOUR
const now = new Date()
const today = israelDay(now)
let checks = 0
const ok = (name: string) => {
  checks += 1
  console.log(`  ok  ${name}`)
}

await connectDb()
assert.match(mongoose.connection.name, /^gcal_check_\d+$/, 'the checks run only in their own database')

try {
  // ====================== Part A: the customer's calendar, against the stand-in ======================
  console.log('Part A: the customer calendar (stand-in for Google)')
  const real = calendarClient()
  const fake = fakeClient()
  useCalendarClient(fake)

  const newCustomer = (name: string, email: string) => Customer.create({ name, email, passwordHash: 'x', active: true })
  const dana = await newCustomer('דנה בדיקה', 'dana@check.test')
  const omer = await newCustomer('עומר בדיקה', 'omer@check.test')

  const meetingAt = new Date(now.getTime() + 3 * DAY)
  await AdiThread.create({ customerId: dana._id, nextMeetingAt: meetingAt, nextMeetingWith: 'yarin' })
  const task = await FollowTask.create({ customerId: dana._id, title: 'לכתוב 3 הוקים', dueAt: new Date(now.getTime() + 2 * DAY), status: 'open' })
  const oldTask = await FollowTask.create({ customerId: dana._id, title: 'משימה מלפני 3 ימים', dueAt: new Date(now.getTime() - 3 * DAY), status: 'open' })
  const item = await ContentItem.create({ customerId: dana._id, title: 'סרטון על תמחור', shootOn: addDays(today, 4), publishOn: addDays(today, 6) })
  const routine = await ContentRoutine.create({
    customerId: dana._id,
    windows: [
      { kind: 'ideas', weekday: 0, start: 9 * 60, minutes: 60 },
      { kind: 'shoot', weekday: 2, start: 23 * 60 + 30, minutes: 60 },
    ],
  })
  await FollowTask.create({ customerId: omer._id, title: 'המשימה של עומר', dueAt: new Date(now.getTime() + 2 * DAY), status: 'open' })

  const link = async (customerId: unknown, email: string) => {
    const token = fake.newAccount(email)
    await CustomerCalendar.create({ customerId, email, refreshToken: google.sealToken(token) })
    return token
  }
  const danaToken = await link(dana._id, 'dana.private@gmail.test')
  const omerToken = await link(omer._id, 'omer.private@gmail.test')
  const rowOf = (id: unknown) => CustomerCalendar.findOne({ customerId: id }).orFail()
  const writes = () => fake.calls.filter((c) => ['insert', 'update', 'delete', 'createCalendar'].includes(c.op))
  const since = (mark: number) => writes().slice(mark)
  const titles = (token: string) => fake.eventsOf(token).map((e) => String(e.summary)).sort()
  const kindOf = (e: { extendedProperties?: { private?: Record<string, string> } }) => e.extendedProperties?.private?.kind ?? ''

  // 1. The first sync makes the calendar and one event per item.
  await sync.syncLink(dana._id, now)
  let row = await rowOf(dana._id)
  assert.equal(row.errorKind, '')
  assert.equal(row.events, 7)
  assert.equal(fake.eventsOf(danaToken).length, 7)
  assert.deepEqual(fake.eventsOf(danaToken).map(kindOf).sort(), ['meetings', 'publish', 'shoot', 'tasks', 'tasks', 'windows', 'windows'])
  assert.ok(row.calendarId && row.lastSyncAt)
  ok('first sync: one calendar, 7 events (meeting, 2 tasks, shooting day, publishing day, 2 windows)')

  // The shape of each kind.
  const events = fake.eventsOf(danaToken) as Record<string, any>[]
  const meeting = events.find((e) => kindOf(e) === 'meetings')!
  assert.equal(new Date(meeting.start.dateTime).getTime(), meetingAt.getTime())
  assert.equal(new Date(meeting.end.dateTime).getTime(), meetingAt.getTime() + HOUR)
  const due = events.find((e) => String(e.summary).includes('3 הוקים'))!
  assert.equal(due.start.date.length, 10)
  assert.equal(due.end.date, addDays(due.start.date, 1))
  const shoot = events.find((e) => kindOf(e) === 'shoot')!
  assert.equal(shoot.start.date, addDays(today, 4))
  const late = events.find((e) => kindOf(e) === 'windows' && String(e.start.dateTime).includes('T23:30'))!
  assert.deepEqual(late.recurrence, ['RRULE:FREQ=WEEKLY'])
  assert.equal(late.start.timeZone, 'Asia/Jerusalem')
  // A window that passes midnight ends on the next day.
  assert.equal(late.end.dateTime, `${addDays(String(late.start.dateTime).slice(0, 10), 1)}T00:30:00`)
  assert.equal(new Date(`${String(late.start.dateTime).slice(0, 10)}T00:00:00Z`).getUTCDay(), 2)
  for (const e of events) assert.match(e.id, /^sk[0-9a-f]{30}$/)
  ok('event shapes: timed meeting, whole-day task and content days, weekly windows in Israel time')

  // 2. A second sync writes nothing.
  let mark = writes().length
  await sync.syncLink(dana._id, now)
  await sync.syncLink(dana._id, new Date(now.getTime() + 60_000))
  assert.deepEqual(since(mark), [])
  ok('idempotent: two more syncs make no write')

  // 3. A changed item is written over its own event.
  mark = writes().length
  task.title = 'לכתוב 5 הוקים'
  await task.save()
  await sync.syncLink(dana._id, now)
  assert.deepEqual(since(mark).map((c) => c.op), ['update'])
  assert.equal(since(mark)[0]?.id, due.id)
  assert.equal(fake.eventsOf(danaToken).length, 7)
  ok('a changed task: one update of the same event, no copy')

  // 4. A moved meeting keeps its event.
  mark = writes().length
  const movedTo = new Date(meetingAt.getTime() + 2 * DAY + HOUR)
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: movedTo } })
  await sync.syncLink(dana._id, now)
  assert.deepEqual(since(mark), [{ op: 'update', id: meeting.id }])
  const after = (fake.eventsOf(danaToken) as Record<string, any>[]).filter((e) => kindOf(e) === 'meetings')
  assert.equal(after.length, 1)
  assert.equal(new Date(after[0]!.start.dateTime).getTime(), movedTo.getTime())
  mark = writes().length
  await sync.syncLink(dana._id, now)
  assert.deepEqual(since(mark), [])
  ok('a moved meeting: the same event changes its time (no delete, no new event), and stays stable')

  // 5. A cancelled meeting is removed.
  mark = writes().length
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: null } })
  await sync.syncLink(dana._id, now)
  assert.deepEqual(since(mark), [{ op: 'delete', id: meeting.id }])
  ok('a cancelled meeting: its event is deleted')

  // 6. Items that are gone: the future ones are deleted, the past ones stay.
  mark = writes().length
  await FollowTask.updateOne({ _id: task._id }, { $set: { status: 'done' } })
  await FollowTask.updateOne({ _id: oldTask._id }, { $set: { status: 'done' } })
  await ContentItem.updateOne({ _id: item._id }, { $set: { shootOn: null } })
  routine.windows.pull(routine.windows[0]!._id)
  await routine.save()
  await sync.syncLink(dana._id, now)
  assert.deepEqual(since(mark).map((c) => c.op).sort(), ['delete', 'delete', 'delete'])
  assert.deepEqual(titles(danaToken), ['חלון תוכן: צילום', 'יום פרסום: סרטון על תמחור', 'להגשה היום: משימה מלפני 3 ימים'])
  ok('done task, removed shooting day, removed window: deleted; a task of 3 days ago stays as history')

  // 7. A new meeting after the cancel: Google remembers the old id only for that exact time; a new time is a new event.
  mark = writes().length
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: meetingAt } })
  await sync.syncLink(dana._id, now)
  assert.equal(fake.eventsOf(danaToken).filter((e) => kindOf(e) === 'meetings').length, 1)
  ok('a meeting set again at a time that was used before: one event (the id is reused, no error)')

  // 8. A kind that is turned off goes completely, also its history.
  mark = writes().length
  await CustomerCalendar.updateOne({ customerId: dana._id }, { $set: { kinds: ['meetings', 'publish'] } })
  await sync.syncLink(dana._id, now)
  assert.deepEqual(titles(danaToken), ['יום פרסום: סרטון על תמחור', 'פגישת ליווי עם ירין (סקיל אורגני)'])
  await CustomerCalendar.updateOne({ customerId: dana._id }, { $set: { kinds: ['meetings', 'tasks', 'shoot', 'publish', 'windows'] } })
  await sync.syncLink(dana._id, now)
  assert.equal(fake.eventsOf(danaToken).length, 3)
  ok('kinds turned off: their events are removed; turned on again: they come back')

  // 9. The customer deleted one event by hand in Google: it comes back (the id is taken, so it is written over).
  const account = fake.accounts.get(danaToken)!
  const calendar = [...account.calendars.values()][0]!
  const victim = [...calendar.events.keys()][0]!
  calendar.events.delete(victim)
  await sync.syncLink(dana._id, now)
  assert.ok(calendar.events.has(victim))
  assert.equal((await rowOf(dana._id)).errorKind, '')
  ok('an event deleted by hand in Google is written again under the same id')

  // 10. The access token ran out: it is renewed, and the sync goes on.
  const before = account.refreshes
  fake.expireAccess(danaToken)
  await sync.syncLink(dana._id, now)
  assert.equal(account.refreshes, before + 1)
  assert.equal((await rowOf(dana._id)).errorKind, '')
  ok('an access token that ran out is renewed')

  // 11. Google asks to slow down: a clear state, a wait that grows, and the change lands later, once.
  await FollowTask.create({ customerId: dana._id, title: 'משימה חדשה', dueAt: new Date(now.getTime() + 5 * DAY), status: 'open' })
  fake.failWrites('rate', 2)
  await sync.syncLink(dana._id, now)
  row = await rowOf(dana._id)
  assert.equal(row.errorKind, 'rate')
  assert.equal(row.fails, 1)
  assert.equal(row.nextTryAt?.getTime(), now.getTime() + 5 * 60_000)
  // The timed round leaves it alone until the wait is over.
  mark = fake.calls.length
  await CustomerCalendar.updateOne({ customerId: omer._id }, { $set: { errorKind: 'auth' } })
  await sync.syncAllCustomers(new Date(now.getTime() + 60_000))
  assert.equal(fake.calls.length, mark)
  await sync.syncAllCustomers(new Date(now.getTime() + 6 * 60_000))
  row = await rowOf(dana._id)
  assert.equal(row.errorKind, 'rate')
  assert.equal(row.fails, 2)
  assert.equal(row.nextTryAt?.getTime(), now.getTime() + 6 * 60_000 + 10 * 60_000)
  await sync.syncAllCustomers(new Date(now.getTime() + 20 * 60_000))
  row = await rowOf(dana._id)
  assert.equal(row.errorKind, '')
  assert.equal(row.fails, 0)
  assert.equal(row.nextTryAt, null)
  assert.equal(fake.eventsOf(danaToken).filter((e) => String(e.summary).includes('משימה חדשה')).length, 1)
  assert.equal(sync.waitAfter('rate', 1), 5 * 60_000)
  assert.equal(sync.waitAfter('rate', 3), 20 * 60_000)
  assert.equal(sync.waitAfter('other', 1), 10 * 60_000)
  assert.equal(sync.waitAfter('other', 30), 120 * 60_000)
  await CustomerCalendar.updateOne({ customerId: omer._id }, { $set: { errorKind: '' } })
  ok('rate limit: state "rate", waits of 5 then 10 minutes, no call during the wait, then the change lands once')

  // 12. The customer deleted the whole calendar in Google: a new one, with everything.
  fake.dropCalendar(danaToken)
  const oldCalendar = (await rowOf(dana._id)).calendarId
  await sync.syncLink(dana._id, now)
  row = await rowOf(dana._id)
  assert.notEqual(row.calendarId, oldCalendar)
  assert.equal(account.calendars.size, 1)
  assert.equal(fake.eventsOf(danaToken).length, row.events)
  assert.equal(row.errorKind, '')
  ok('a calendar deleted in Google is made again, once')

  // 13. Two customers never mix.
  await sync.syncLink(omer._id, now)
  assert.deepEqual(titles(omerToken), ['להגשה היום: המשימה של עומר'])
  const danaIds = new Set(fake.eventsOf(danaToken).map((e) => e.id))
  assert.ok(fake.eventsOf(omerToken).every((e) => !danaIds.has(e.id)))
  assert.ok(!titles(danaToken).some((t) => t.includes('עומר')))
  assert.notEqual(sync.eventIdOf(String(dana._id), 'task-1'), sync.eventIdOf(String(omer._id), 'task-1'))
  ok('two customers: each calendar holds only its own items, and the ids differ')

  // 14. The customer took the permission back in Google: the state says "connect again", and nothing is tried.
  fake.revokeAccess(omerToken)
  await sync.syncLink(omer._id, now)
  let omerRow = await rowOf(omer._id)
  assert.equal(omerRow.errorKind, 'auth')
  assert.equal(omerRow.nextTryAt, null)
  assert.match(omerRow.lastError ?? '', /חברו את היומן מחדש/)
  mark = fake.calls.length
  await sync.syncAllCustomers(new Date(now.getTime() + 3 * HOUR))
  assert.equal(fake.calls.filter((c, i) => i >= mark && c.op !== 'list').length, 0)
  omerRow = await rowOf(omer._id)
  assert.equal(omerRow.errorKind, 'auth')
  ok('revoked consent: state "auth", no more tries until the customer connects again')

  // 15. The stored permission: sealed, and never in what a normal read returns.
  const plain = await CustomerCalendar.findOne({ customerId: dana._id }).lean()
  assert.ok(plain && !('refreshToken' in plain))
  const sealed = (await CustomerCalendar.findOne({ customerId: dana._id }).select('+refreshToken'))!.refreshToken
  assert.ok(!sealed.includes(danaToken))
  assert.equal(google.openToken(sealed), danaToken)
  assert.ok(!JSON.stringify(await rowOf(dana._id)).includes('refresh'))
  ok('the refresh token is stored encrypted and a normal read does not return it')

  // 16. The team sends invitations, and they reach the same Google account: the meeting is not written twice.
  await saveInviteSetting(true, 'owner', 'בדיקה')
  await CustomerCalendar.updateOne({ customerId: dana._id }, { $set: { email: 'dana@check.test' } })
  await sync.syncLink(dana._id, now)
  assert.equal(fake.eventsOf(danaToken).filter((e) => kindOf(e) === 'meetings').length, 0)
  await saveInviteSetting(false, 'owner', 'בדיקה')
  await sync.syncLink(dana._id, now)
  assert.equal(fake.eventsOf(danaToken).filter((e) => kindOf(e) === 'meetings').length, 1)
  ok('with invitations to the same account the customer sync leaves the meeting to the invitation')

  // 17. Disconnect: the calendar is deleted, the permission is revoked, the row is gone.
  mark = fake.calls.length
  assert.equal(await sync.dropCustomerCalendar(dana._id), true)
  assert.deepEqual(fake.calls.slice(mark).map((c) => c.op), ['deleteCalendar', 'revoke'])
  assert.equal(account.revoked, true)
  assert.equal(account.calendars.size, 0)
  assert.equal(await CustomerCalendar.countDocuments({ customerId: dana._id }), 0)
  assert.equal(await sync.dropCustomerCalendar(dana._id), false)
  ok('disconnect: calendar deleted, permission revoked, tokens deleted')

  // 18. A customer who left the program loses the link in the timed round (also one that waits for a new consent).
  await CustomerCalendar.updateOne({ customerId: omer._id }, { $set: { errorKind: '' } })
  await Customer.updateOne({ _id: omer._id }, { $set: { active: false } })
  await sync.syncAllCustomers(now)
  assert.equal(await CustomerCalendar.countDocuments({ customerId: omer._id }), 0)
  ok('an inactive customer: the link is ended by the timed round')

  // 19. The sign-in state: only the portal's own, only for 15 minutes, and not an admin's.
  const id = String(dana._id)
  const state = makeCustomerState(id)
  assert.equal(readCustomerState(state), id)
  assert.equal(readCustomerState(state.replace(id, String(omer._id))), null)
  assert.equal(readCustomerState(`${state.slice(0, -1)}${state.endsWith('a') ? 'b' : 'a'}`), null)
  assert.equal(readCustomerState(makeCustomerState(id, Date.now() - 16 * 60_000)), null)
  assert.equal(readCustomerState(google.makeState('owner')), null)
  assert.equal(google.readState(state), null)
  ok('the sign-in state is signed, expires after 15 minutes, and is not valid as an admin state')

  // ====================== Part B: Google's HTTP answers ======================
  console.log('Part B: the real client and the team calendar (stand-in for Google over HTTP)')
  useCalendarClient(real)
  type Ev = Record<string, any>
  const g = {
    calendars: new Map<string, Map<string, Ev>>(),
    taken: new Set<string>(),
    log: [] as { method: string; path: string; query: string; body: Ev | null }[],
    /** One answer that is given instead of the next call (a failure to test). */
    next: null as { status: number; json: unknown } | null,
    tokenError: '',
    refuseGuests: false,
    n: 0,
  }
  const answer = (status: number, json: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      if (g.tokenError) return answer(400, { error: g.tokenError })
      return answer(200, { access_token: `access-${(g.n += 1)}`, expires_in: 3600 })
    }
    if (url.hostname === 'oauth2.googleapis.com') return answer(200)
    assert.equal(url.hostname, 'www.googleapis.com', `no call leaves the computer: ${url.hostname}`)
    const path = url.pathname.replace('/calendar/v3', '')
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Ev) : null
    g.log.push({ method, path, query: url.search, body })
    if (g.next) {
      const out = g.next
      g.next = null
      return answer(out.status, out.json)
    }
    if (method === 'POST' && path === '/calendars') {
      const calendarId = `cal-${(g.n += 1)}`
      g.calendars.set(calendarId, new Map())
      return answer(200, { id: calendarId })
    }
    const m = /^\/calendars\/([^/]+)(?:\/events(?:\/([^/]+))?)?$/.exec(path)
    const events = m ? g.calendars.get(decodeURIComponent(m[1]!)) : undefined
    if (!m || !events) return answer(404, { error: { message: 'Not Found' } })
    if (method === 'DELETE' && !path.includes('/events')) {
      g.calendars.delete(decodeURIComponent(m[1]!))
      return answer(204)
    }
    const eventId = m[2]
    if (method === 'GET') return answer(200, { items: [...events.values()] })
    if (method === 'DELETE') return events.delete(eventId!) ? answer(204) : answer(410)
    if (g.refuseGuests && body?.attendees?.length) return answer(403, { error: { message: 'Forbidden for guests', errors: [{ reason: 'forbiddenForNonOrganizer' }] } })
    if (method === 'POST' && g.taken.has(body!.id)) return answer(409, { error: { message: 'duplicate' } })
    const made: Ev = { ...body, id: method === 'POST' ? body!.id : eventId }
    if (made.conferenceData?.createRequest) made.hangoutLink = `https://meet.google.com/check-${made.id.slice(-6)}`
    else if (made.conferenceData?.hangoutLink) made.hangoutLink = made.conferenceData.hangoutLink
    if (made.hangoutLink) made.conferenceData = { hangoutLink: made.hangoutLink, entryPoints: [{ entryPointType: 'video', uri: made.hangoutLink }] }
    if (!made.attendees?.length) delete made.attendees
    g.taken.add(made.id)
    events.set(made.id, made)
    return answer(200, made)
  }) as typeof fetch

  // The real client: each of Google's answers becomes the right kind of error.
  const client = calendarClient()
  const calId = await client.createCalendar('rt-1', 'בדיקה', '')
  assert.equal(await client.insertEvent('rt-1', calId, { id: 'skaaa11', summary: 'x' }), 'made')
  assert.equal(await client.insertEvent('rt-1', calId, { id: 'skaaa11', summary: 'x' }), 'exists')
  assert.equal((await client.listEvents('rt-1', calId)).length, 1)
  assert.match(g.log.at(-1)!.query, /privateExtendedProperty=skillogani%3D1/)
  const kindWhen = async (status: number, json: unknown, run: () => Promise<unknown>) => {
    g.next = { status, json }
    try {
      await run()
    } catch (err) {
      assert.ok(err instanceof CalError)
      return err.kind
    }
    return 'none'
  }
  const put = () => client.updateEvent('rt-1', calId, 'skaaa11', { summary: 'y' })
  assert.equal(await kindWhen(429, {}, put), 'rate')
  assert.equal(await kindWhen(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } }, put), 'rate')
  assert.equal(await kindWhen(403, { error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, put), 'rate')
  assert.equal(await kindWhen(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }, put), 'auth')
  assert.equal(await kindWhen(401, {}, put), 'auth')
  assert.equal(await kindWhen(500, {}, put), 'other')
  assert.equal(await kindWhen(404, {}, () => client.listEvents('rt-1', calId)), 'gone')
  assert.equal(await kindWhen(410, {}, () => client.deleteEvent('rt-1', calId, 'skaaa11')), 'none')
  g.tokenError = 'invalid_grant'
  assert.equal(await kindWhen(200, {}, () => client.listEvents('rt-new', calId)), 'auth')
  g.tokenError = ''
  g.next = null
  const consent = new URL(client.consentUrl('cust.state', 'https://portal.test'))
  assert.equal(consent.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.app.created openid email')
  assert.equal(consent.searchParams.get('redirect_uri'), 'https://portal.test/api/google-calendar/callback')
  assert.equal(consent.searchParams.get('access_type'), 'offline')
  ok('real client: 429 and rate 403 -> rate, other 403 and 401 and invalid_grant -> auth, 404 -> gone, 409 -> exists; smallest scope in the consent address')

  // The team's calendar: the meeting, and the invitation to the customer.
  const site = 'https://portal.test'
  const at1 = new Date(now.getTime() + 2 * DAY)
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: at1, nextMeetingWith: 'yarin', meetUrl: '', meetFor: null, meetData: null } })
  await MeetingPrep.collection.insertOne({ customerId: dana._id, meetingAt: at1, headline: 'סוד פנימי של הצוות', createdAt: now })
  const team = await GoogleCalendar.create({ adminId: 'owner', adminName: 'מנהל', email: 'coach@check.test', refreshToken: google.sealToken('rt-team'), who: 'all' })
  const teamRow = () => GoogleCalendar.findById(team._id).select('+refreshToken').orFail()
  const teamEvents = () => [...g.calendars.values()].flatMap((c) => [...c.values()]).filter((e) => e.extendedProperties?.private?.customerId === id)
  const run = async () => {
    const from = g.log.length
    await google.syncCalendar(await teamRow(), site, now.getTime())
    return g.log.slice(from).filter((c) => c.method !== 'GET' && c.path !== '/calendars')
  }

  // Invitations off (the default): the meeting is in the coach's calendar, and the customer gets nothing.
  let did = await run()
  assert.deepEqual(did.map((c) => c.method), ['POST'])
  assert.ok(!did[0]!.query.includes('sendUpdates'))
  assert.deepEqual(did[0]!.body!.attendees, [])
  // The team's own event carries the team's notes.
  assert.ok(String(did[0]!.body!.description).includes('סוד פנימי'))
  assert.equal(teamEvents().length, 1)
  assert.equal(teamEvents()[0]!.id, google.eventIdOf(id, at1))
  assert.deepEqual(await run(), [])
  ok('team calendar, invitations off: one event with a stable id, no guest, a second sync writes nothing')

  // Invitations on: the customer becomes a guest of the same event, and the text is the customer's.
  await saveInviteSetting(true, 'owner', 'בדיקה')
  did = await run()
  assert.deepEqual(did.map((c) => c.method), ['PUT'])
  assert.match(did[0]!.query, /sendUpdates=all/)
  assert.deepEqual(did[0]!.body!.attendees, [{ email: 'dana@check.test' }])
  assert.equal(did[0]!.body!.guestsCanSeeOtherGuests, false)
  assert.ok(!String(did[0]!.body!.description).includes('/admin/'))
  assert.ok(!String(did[0]!.body!.description).includes('סוד פנימי'))
  assert.ok(!JSON.stringify(did[0]!.body!.source ?? {}).includes('/admin/'))
  assert.equal(teamEvents().length, 1)
  assert.deepEqual(await run(), [])
  ok('invitations on: the customer is a guest of the same event, Google is asked to notify, no team notes in the text')

  // A moved meeting: the same event changes its time, and the guest is told.
  const at2 = new Date(at1.getTime() + 26 * HOUR)
  const firstId = teamEvents()[0]!.id
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: at2 } })
  did = await run()
  assert.deepEqual(did.map((c) => `${c.method} ${c.path.split('/').pop()}`), [`PUT ${firstId}`])
  assert.match(did[0]!.query, /sendUpdates=all/)
  assert.equal(teamEvents().length, 1)
  assert.equal(new Date(teamEvents()[0]!.start.dateTime).getTime(), at2.getTime())
  assert.deepEqual(await run(), [])
  ok('a moved meeting: one PUT on the same event (no cancel and new invitation), then stable')

  // Invitations turned off: the guest is taken off quietly (the meeting still stands).
  await saveInviteSetting(false, 'owner', 'בדיקה')
  did = await run()
  assert.deepEqual(did.map((c) => c.method), ['PUT'])
  assert.match(did[0]!.query, /sendUpdates=none/)
  assert.deepEqual(did[0]!.body!.attendees, [])
  assert.equal(teamEvents()[0]!.attendees, undefined)
  assert.deepEqual(await run(), [])
  ok('invitations turned off: the guest is removed without an email')

  // A cancelled meeting with a guest: deleted, and the guest is told.
  await saveInviteSetting(true, 'owner', 'בדיקה')
  await run()
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: null } })
  did = await run()
  assert.deepEqual(did.map((c) => c.method), ['DELETE'])
  assert.match(did[0]!.query, /sendUpdates=all/)
  assert.equal(teamEvents().length, 0)
  ok('a cancelled meeting: the event is deleted and Google is asked to tell the guest')

  // Google refuses guests in this calendar: the meeting still goes in, and the link remembers the problem.
  g.refuseGuests = true
  await AdiThread.updateOne({ customerId: dana._id }, { $set: { nextMeetingAt: new Date(at2.getTime() + 3 * DAY) } })
  await run()
  assert.equal(teamEvents().length, 1)
  assert.equal(teamEvents()[0]!.attendees, undefined)
  assert.equal((await teamRow()).inviteOff, true)
  assert.deepEqual(await run(), [])
  ok('Google refuses guests: the meeting is written without one, and the admin page can say so')

  // Only the sender's calendar invites: another admin's calendar never adds the guest.
  g.refuseGuests = false
  await GoogleCalendar.updateOne({ _id: team._id }, { $set: { inviteOff: false } })
  await saveInviteSetting(true, 'another-admin', 'בדיקה')
  did = await run()
  assert.ok(did.every((c) => !c.body?.attendees?.length))
  ok('a calendar that is not the sender never invites (one invitation per meeting)')

  console.log(`\nAll ${checks} checks passed.`)
} finally {
  // Only the database that this run made. The models finish making their collections and indexes first: a model
  // that is still at it would make its collection again after the drop.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch(() => undefined)))
  if (/^gcal_check_\d+$/.test(mongoose.connection.name)) await mongoose.connection.dropDatabase()
  await disconnectDb()
}
