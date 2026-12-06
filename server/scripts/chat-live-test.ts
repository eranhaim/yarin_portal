// Live test of the community (chat rooms): a temporary plan with two temporary customers (no phone, so no WhatsApp)
// and the owner admin. It checks the general room, live events through the event stream (and how fast they come),
// unread counts, a message with a file, the access rules, rooms that admins open, rename and delete, and that
// deletes remove the files from storage. Everything it makes is deleted at the end.
// Usage (from server/): SITE=https://... ADMIN_PASSWORD=... node scripts/chat-live-test.ts

const SITE = process.env.SITE!
const jar = { admin: '', a: '', b: '' }
type Who = keyof typeof jar

async function call<T>(who: Who, path: string, init: { method?: string; body?: unknown; ok?: number } = {}): Promise<T> {
  const res = await fetch(`${SITE}/api${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', Cookie: jar[who], Origin: SITE },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter(Boolean)
  if (cookies.length) jar[who] = [...jar[who].split('; ').filter(Boolean), ...cookies].join('; ')
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (init.ok !== undefined) {
    if (res.status !== init.ok) throw new Error(`${path}: expected ${init.ok}, got ${res.status} ${data.error ?? ''}`)
  } else if (!res.ok) throw new Error(`${path}: ${res.status} ${data.error ?? ''}`)
  return data
}

let failures = 0
function check(ok: boolean, what: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}

type Event = { type: string; roomId?: string; id?: string; message?: { id: string; text: string } }

/** An open event stream: every event that comes, with the time it came. */
function stream(who: Who, path: string) {
  const events: { at: number; event: Event }[] = []
  const controller = new AbortController()
  const ready = (async () => {
    const res = await fetch(`${SITE}/api${path}`, { headers: { Cookie: jar[who], Accept: 'text/event-stream' }, signal: controller.signal })
    if (!res.ok || !res.body) throw new Error(`${path}: ${res.status}`)
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          buffer += value
          let end
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end)
            buffer = buffer.slice(end + 2)
            const data = block.split('\n').find((l) => l.startsWith('data: '))
            if (data) events.push({ at: performance.now(), event: JSON.parse(data.slice(6)) as Event })
          }
        }
      } catch {
        // Closed at the end of the test.
      }
    })()
    // The server adds the listener right after the headers; a moment so the first event is not early.
    await new Promise((r) => setTimeout(r, 300))
  })()
  return {
    ready,
    close: () => controller.abort(),
    async next(match: (e: Event) => boolean, since: number, timeoutMs = 8000) {
      const until = performance.now() + timeoutMs
      while (performance.now() < until) {
        const hit = events.find((e) => e.at >= since && match(e.event))
        if (hit) return { event: hit.event, ms: Math.round(hit.at - since) }
        await new Promise((r) => setTimeout(r, 20))
      }
      return null
    },
  }
}

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

type Room = { id: string; name: string; isDefault: boolean; unread: number }
type Message = { id: string; text: string; author: { kind: string; id: string; name: string }; files: { fileName: string; url: string; downloadUrl: string }[] }

let planId = ''
const customers: string[] = []
const streams: { close: () => void }[] = []
try {
  await call('admin', '/admin/login', { body: { email: '', password: process.env.ADMIN_PASSWORD } })
  const { plan } = await call<{ plan: { id: string } }>('admin', '/admin/plans', { body: { title: `בדיקת קהילה ${new Date().toISOString().slice(0, 16)}`, description: 'תוכנית זמנית של בדיקה. נמחקת בסוף הבדיקה.' } })
  planId = plan.id

  const ids: Record<'a' | 'b', string> = { a: '', b: '' }
  for (const who of ['a', 'b'] as const) {
    const email = `chat-test-${who}-${Date.now()}@example.com`
    const created = await call<{ customer: { id: string }; login: { password: string; sent: boolean } }>('admin', '/admin/customers', { body: { name: who === 'a' ? 'בודקת א' : 'בודק ב', email } })
    customers.push(created.customer.id)
    ids[who] = created.customer.id
    check(!created.login.sent, `customer ${who}: no WhatsApp message went out`)
    await call('admin', `/admin/customers/${created.customer.id}/plan`, { method: 'PUT', body: { planId } })
    await call(who, '/auth/login', { body: { email, password: created.login.password } })
    await call(who, '/auth/password', { body: { password: 'ChatTest12345' } })
  }

  // ---- The general room ----
  const { rooms } = await call<{ rooms: Room[] }>('a', '/me/chat/rooms')
  const general = rooms[0]!
  check(rooms.length === 1 && general.isDefault && general.name === 'כללי', `the plan starts with one room, "# ${general.name}"`)
  const adminRooms = await call<{ rooms: Room[] }>('admin', `/admin/chat/plans/${planId}/rooms`)
  check(adminRooms.rooms.length === 1 && adminRooms.rooms[0]!.id === general.id, 'the admin sees the same general room (no second one)')

  // ---- Live events ----
  const streamA = stream('a', '/me/chat/stream')
  const streamAdmin = stream('admin', `/admin/chat/plans/${planId}/stream`)
  streams.push(streamA, streamAdmin)
  await Promise.all([streamA.ready, streamAdmin.ready])

  const latencies: number[] = []
  let firstId = ''
  for (let i = 1; i <= 3; i++) {
    const t0 = performance.now()
    const { message } = await call<{ message: Message }>('b', `/me/chat/rooms/${general.id}/messages`, { body: { text: `שלום לכולם ${i} 👋 https://example.com/a?b=1.` } })
    if (i === 1) firstId = message.id
    const [toA, toAdmin] = await Promise.all([
      streamA.next((e) => e.type === 'message' && e.message?.id === message.id, t0),
      streamAdmin.next((e) => e.type === 'message' && e.message?.id === message.id, t0),
    ])
    check(Boolean(toA && toAdmin), `message ${i} came live to the other customer (${toA?.ms ?? '-'} ms) and to the admin (${toAdmin?.ms ?? '-'} ms)`)
    if (toA) latencies.push(toA.ms)
  }
  console.log(`      event time, from the send to the other screen: ${latencies.join(', ')} ms (with the time of the POST itself)`)

  const unreadA = await call<{ unread: number }>('a', '/me/chat/unread')
  check(unreadA.unread === 3, `customer a has 3 unread messages (got ${unreadA.unread})`)
  const unreadB = await call<{ unread: number }>('b', '/me/chat/unread')
  check(unreadB.unread === 0, `the writer's own messages are not unread (got ${unreadB.unread})`)
  const adminUnread = await call<{ plans: Record<string, number> }>('admin', '/admin/chat/unread')
  check(adminUnread.plans[planId] === 3, `the admin badge counts 3 for the plan (got ${adminUnread.plans[planId]})`)

  // ---- Load on entering, pages, and read marks ----
  const page1 = await call<{ messages: Message[]; hasMore: boolean }>('a', `/me/chat/rooms/${general.id}/messages?limit=2`)
  check(page1.messages.length === 2 && page1.hasMore && page1.messages[1]!.text.startsWith('שלום לכולם 3'), 'entering loads the latest messages, oldest first, with "more" above')
  const page2 = await call<{ messages: Message[]; hasMore: boolean }>('a', `/me/chat/rooms/${general.id}/messages?limit=2&before=${page1.messages[0]!.id}`)
  check(page2.messages.length === 1 && !page2.hasMore && page2.messages[0]!.id === firstId, 'an older page brings the first message and ends')
  const afterFirst = await call<{ messages: Message[] }>('a', `/me/chat/rooms/${general.id}/messages?after=${firstId}`)
  check(afterFirst.messages.length === 2, 'a catch-up after a message brings only the newer ones')
  await call('a', `/me/chat/rooms/${general.id}/read`, { body: { lastId: page1.messages[1]!.id } })
  check((await call<{ unread: number }>('a', '/me/chat/unread')).unread === 0, 'after reading, customer a has 0 unread')

  // ---- A message with a file ----
  const up = await call<{ key: string; upload: { url: string; headers: Record<string, string> } }>('a', `/me/chat/rooms/${general.id}/uploads`, {
    body: { fileName: 'צילום מסך.png', contentType: 'image/png', size: PNG.length },
    ok: 201,
  })
  const put = await fetch(up.upload.url, { method: 'PUT', headers: up.upload.headers, body: PNG })
  check(put.ok, `the file went straight to storage (${put.status})`)
  const stolen = await call('b', `/me/chat/rooms/${general.id}/messages`, { body: { text: '', files: [{ key: up.key, fileName: 'x.png' }] }, ok: 409 })
  check(Boolean(stolen), "a customer cannot send another customer's uploaded file")
  const t1 = performance.now()
  const withFile = await call<{ message: Message }>('a', `/me/chat/rooms/${general.id}/messages`, { body: { text: 'הנה צילום', files: [{ key: up.key, fileName: 'צילום מסך.png', width: 1, height: 1 }] }, ok: 201 })
  const fileEvent = await streamAdmin.next((e) => e.type === 'message' && e.message?.id === withFile.message.id, t1)
  check(Boolean(fileEvent), `the message with the file came live to the admin (${fileEvent?.ms ?? '-'} ms)`)
  await call('a', `/me/chat/rooms/${general.id}/messages`, { body: { text: '', files: [{ key: up.key, fileName: 'again.png' }] }, ok: 409 })
  check(true, 'the same file cannot be sent twice')
  const seenByB = (await call<{ messages: Message[] }>('b', `/me/chat/rooms/${general.id}/messages`)).messages.find((m) => m.id === withFile.message.id)!
  const fileUrl = seenByB.files[0]!.url
  const got = await fetch(fileUrl)
  const bytes = new Uint8Array(await got.arrayBuffer())
  check(got.ok && bytes.length === PNG.length, `the other customer opens the file (${got.status}, ${bytes.length} bytes)`)

  // ---- Access rules ----
  await call('b', `/me/chat/messages/${withFile.message.id}`, { method: 'DELETE', ok: 403 })
  check(true, "a customer cannot delete another customer's message")
  await call('a', '/me/chat/rooms/0123456789abcdef01234567/messages', { ok: 404 })
  check(true, 'a room that is not in the plan is not found')
  const empty = await call('a', `/me/chat/rooms/${general.id}/messages`, { body: { text: '   ' }, ok: 400 })
  check(Boolean(empty), 'an empty message is refused')

  // ---- Rooms of the admins ----
  let t2 = performance.now()
  const { room } = await call<{ room: { id: string } }>('admin', `/admin/chat/plans/${planId}/rooms`, { body: { name: '#מכירות', description: 'שאלות על שיחות מכירה' }, ok: 201 })
  const roomsEvent = await streamA.next((e) => e.type === 'rooms', t2)
  check(Boolean(roomsEvent), `the new room came live to the customer (${roomsEvent?.ms ?? '-'} ms)`)
  const listA = (await call<{ rooms: Room[] }>('a', '/me/chat/rooms')).rooms
  check(listA.length === 2 && listA[0]!.isDefault && listA[1]!.name === 'מכירות', `the customer sees "# ${listA[1]?.name}" after the general room`)
  const dup = await call<{ fields?: { name?: string } }>('admin', `/admin/chat/plans/${planId}/rooms`, { body: { name: 'מכירות' }, ok: 409 })
  check(Boolean(dup.fields?.name), 'a second room with the same name is refused, with the error on the name field')
  await call('admin', `/admin/chat/rooms/${room.id}`, { method: 'PATCH', body: { name: 'מכירות ושיחות', description: '' } })
  check((await call<{ rooms: Room[] }>('b', '/me/chat/rooms')).rooms[1]!.name === 'מכירות ושיחות', 'a rename shows for the customers')
  await call<{ message: Message }>('admin', `/admin/chat/rooms/${room.id}/messages`, { body: { text: 'ברוכים הבאים לחדר' }, ok: 201 })
  const roomUnread = (await call<{ rooms: Room[] }>('a', '/me/chat/rooms')).rooms[1]!.unread
  check(roomUnread === 1, `a message of the admin is unread for the customer in the new room (got ${roomUnread})`)
  const staff = (await call<{ messages: Message[] }>('b', `/me/chat/rooms/${room.id}/messages`)).messages[0]!
  check(staff.author.kind === 'admin', `the admin's message shows as staff ("${staff.author.name}")`)
  await call('a', `/me/chat/rooms/${room.id}`, { method: 'PATCH', body: { name: 'x' }, ok: 404 })
  check(true, 'a customer cannot rename a room')
  await call('admin', `/admin/chat/rooms/${general.id}`, { method: 'DELETE', ok: 409 })
  check(true, 'the general room cannot be deleted')

  // ---- Deletes remove the files ----
  t2 = performance.now()
  await call('admin', `/admin/chat/messages/${withFile.message.id}`, { method: 'DELETE' })
  const deleteEvent = await streamA.next((e) => e.type === 'delete' && e.id === withFile.message.id, t2)
  check(Boolean(deleteEvent), `the delete came live to the customer (${deleteEvent?.ms ?? '-'} ms)`)
  const gone = await fetch(fileUrl)
  check(gone.status === 404 || gone.status === 403, `the file is gone from storage (${gone.status})`)

  t2 = performance.now()
  await call('admin', `/admin/chat/rooms/${room.id}`, { method: 'DELETE' })
  check(Boolean(await streamA.next((e) => e.type === 'rooms', t2)), 'the deleted room went away live')
  check((await call<{ rooms: Room[] }>('a', '/me/chat/rooms')).rooms.length === 1, 'only the general room is left')
} catch (err) {
  failures++
  console.error('FAIL ', err)
} finally {
  for (const s of streams) s.close()
  for (const id of customers) await call('admin', `/admin/customers/${id}`, { method: 'DELETE' }).catch((err) => console.error('cleanup:', err))
  if (planId) await call('admin', `/admin/plans/${planId}`, { method: 'DELETE' }).catch((err) => console.error('cleanup:', err))
  console.log(`cleanup: ${customers.length} customers and the plan deleted`)
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  process.exit(failures ? 1 : 0)
}
