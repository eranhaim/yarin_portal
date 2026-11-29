// Tries Adi locally without WhatsApp: one test conversation and one scheduled message for a customer.
// Usage (from server/): node --env-file=../.env scripts/adi-try.ts [customer email]
import { connectDb, disconnectDb } from '../src/db.ts'
import { Customer } from '../src/models/Customer.ts'
import { compose, testReply } from '../src/adi/engine.ts'
import { adiSettings } from '../src/adi/settings.ts'

await connectDb()
const email = process.argv[2]
const customer = email ? await Customer.findOne({ email }) : await Customer.findOne({ planId: { $ne: null } })
if (!customer) throw new Error('no customer')
console.log('customer:', customer.name, customer.gender ?? '(no gender)')
const s = await adiSettings()
const t0 = Date.now()
console.log('\n--- weekStart ---\n' + (await compose(customer, null, 'weekStart', { ...s, personalize: true })))
console.log(`(${Date.now() - t0} ms)`)
const t1 = Date.now()
const result = await testReply(customer, [
  { role: 'adi', text: 'בוקר טוב ושבוע מבורך ❤️ מה שלושת הדברים המרכזיים שאתה רוצה להספיק השבוע?' },
  { role: 'customer', text: 'היי עדי. השבוע אני רוצה להעלות 3 סרטונים, לדבר עם 10 לידים ולסגור לפחות לקוח אחד' },
  { role: 'customer', text: 'אבל האמת אני קצת תקוע עם המחיר, לא יודע כמה לבקש על החבילה החדשה. מה את ממליצה?' },
])
console.log(`\n--- reply (${Date.now() - t1} ms) ---`)
console.log(JSON.stringify(result, null, 2))
await disconnectDb()
