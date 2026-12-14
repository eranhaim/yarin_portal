import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { newId, parseAmount } from '../../../lib/business'
import { monthLabel } from '../../../lib/game'
import { EMPTY_PROFIT, ils, profitOf, PROFIT_WORDS, VAT_RATE, type ProfitInput, type ProfitKind, type ProfitPlan, type ProfitResponse, type ProfitSources, type VatStatus } from '../../../lib/profit'
import { useCustomer } from '../customerContext'
import { BusinessTabs } from './BusinessTabs'
import './profit.css'

// The profit calculator (Yarin, 10 Dec, item 6: "רווח ליחידה, באנדל וסל ממוצע"). Four short steps and a decision:
//   1. what is sold, its price and the VAT status of the business
//   2. the direct costs of one deal
//   3. the average deal of a month
//   4. a complementary service and what it adds
// It fits a service, a digital product and a physical product (the words change with the choice). What the customer
// already entered in the portal (lesson answers, CRM, finance table) is offered next to each field, so nothing is
// typed twice. The math is plain rules (lib/profit.ts): no AI. Every change is saved by itself.

const MAX_COSTS = 20
const MAX_MONEY = 5_000_000
const NOT_A_NUMBER = 'כותבים רק מספר, למשל 1,200'

type CostDraft = { key: string; name: string; amount: string; unit: 'ils' | 'percent'; withVat: boolean }
type Draft = {
  kind: ProfitKind
  vat: VatStatus
  name: string
  price: string
  priceWithVat: boolean
  costs: CostDraft[]
  hours: string
  monthIncome: string
  monthDeals: string
  fixedMonthly: string
  addon: { on: boolean; name: string; price: string; cost: string; costWithVat: boolean; take: number }
  decision: string
  nextStep: string
  nextOn: string
  nextDone: boolean
}
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'invalid'

const text = (n: number | null) => (n === null ? '' : String(n))

const toDraft = (p: ProfitPlan): Draft => ({
  kind: p.kind,
  vat: p.vat,
  name: p.name,
  price: text(p.price),
  priceWithVat: p.priceWithVat,
  costs: p.costs.map((c) => ({ key: newId(), name: c.name, amount: text(c.amount), unit: c.unit, withVat: c.withVat })),
  hours: text(p.hours),
  monthIncome: text(p.monthIncome),
  monthDeals: text(p.monthDeals),
  fixedMonthly: text(p.fixedMonthly),
  addon: { on: p.addon.on, name: p.addon.name, price: text(p.addon.price), cost: text(p.addon.cost), costWithVat: p.addon.costWithVat, take: p.addon.take },
  decision: p.decision,
  nextStep: p.nextStep,
  nextOn: p.nextOn ?? '',
  nextDone: p.nextDone,
})

/** A typed amount: the number (null when empty) and why it cannot be used. */
function amountOf(raw: string, max = MAX_MONEY): { value: number | null; error: string | null } {
  const v = parseAmount(raw)
  if (v === null) return { value: null, error: null }
  if (v === undefined || v < 0) return { value: null, error: NOT_A_NUMBER }
  if (v > max) return { value: null, error: max === MAX_MONEY ? 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר.' : 'המספר גבוה מדי' }
  return { value: v, error: null }
}

/** The draft as the calculator reads it, and whether every typed number is a number. */
function readDraft(d: Draft): { plan: ProfitPlan; valid: boolean } {
  let valid = true
  const num = (raw: string, max?: number) => {
    const a = amountOf(raw, max)
    if (a.error) valid = false
    return a.value
  }
  const deals = num(d.monthDeals, 100_000)
  const plan: ProfitPlan = {
    kind: d.kind,
    vat: d.vat,
    name: d.name.trim(),
    price: num(d.price),
    priceWithVat: d.priceWithVat,
    costs: d.costs
      .map((c) => ({ name: c.name.trim(), amount: num(c.amount, c.unit === 'percent' ? 100 : undefined) ?? 0, unit: c.unit, withVat: c.withVat }))
      .filter((c) => c.name || c.amount > 0),
    hours: num(d.hours, 10_000),
    monthIncome: num(d.monthIncome),
    monthDeals: deals === null ? null : Math.round(deals),
    fixedMonthly: num(d.fixedMonthly),
    addon: { on: d.addon.on, name: d.addon.name.trim(), price: num(d.addon.price), cost: num(d.addon.cost), costWithVat: d.addon.costWithVat, take: d.addon.take },
    decision: d.decision.trim(),
    nextStep: d.nextStep.trim(),
    nextOn: /^\d{4}-\d{2}-\d{2}$/.test(d.nextOn) ? d.nextOn : null,
    nextDone: d.nextDone,
  }
  return { plan, valid }
}

/** ₪ with agorot only when the sum has them. */
const round2 = (n: number) => Math.round(n * 100) / 100

/** The first fill of an empty calculator, from what the customer already entered. Returns what was used. */
function firstFill(sources: ProfitSources, kind: ProfitKind): { draft: Draft; used: string[] } {
  const draft = toDraft({ ...EMPTY_PROFIT, kind })
  const used: string[] = []
  const product = sources.products.find((p) => p.amount !== null)
  if (product) {
    draft.price = text(product.amount)
    used.push(`המחיר: מהתשובה שלכם ב"${product.from}"`)
  } else if (sources.crm.average) {
    draft.price = text(sources.crm.average)
    used.push(`המחיר: העסקה הממוצעת ב־CRM שלכם (${sources.crm.deals} עסקאות ב־90 הימים האחרונים)`)
  } else if (sources.crm.goalDeal) {
    draft.price = text(sources.crm.goalDeal)
    used.push('המחיר: העסקה הממוצעת ממחשבון היעדים שלכם')
  }
  const perDeal = sources.costs.filter((c) => c.per === 'deal')
  if (perDeal.length) {
    draft.costs = perDeal.slice(0, MAX_COSTS).map((c) => ({ key: newId(), name: c.name, amount: text(c.amount), unit: 'ils', withVat: true }))
    used.push(`ההוצאות לעסקה: מהטבלה שמילאתם ב"${perDeal[0]!.from}"`)
  }
  const { lastMonth, finance } = sources
  if (lastMonth.income > 0 && lastMonth.payments > 0) {
    draft.monthIncome = text(lastMonth.income)
    draft.monthDeals = text(lastMonth.deals > 0 ? lastMonth.deals : lastMonth.payments)
    used.push(`העסקה הממוצעת: הכסף שנכנס ב${monthLabel(lastMonth.month)} לפי ה־CRM והכספים`)
  }
  if (finance?.fixed) {
    draft.fixedMonthly = text(finance.fixed)
    used.push(`ההוצאות הקבועות: מטבלת הכספים של ${monthLabel(finance.month)}`)
  }
  return { draft, used }
}

export function ProfitPage() {
  const { plan: myPlan } = useCustomer()
  const [draft, setDraftState] = useState<Draft | null>(null)
  const [sources, setSources] = useState<ProfitSources | null>(null)
  const [vatRate, setVatRate] = useState(VAT_RATE)
  const [loadError, setLoadError] = useState('')
  const [save, setSave] = useState<SaveState>('idle')
  const [saveError, setSaveError] = useState('')
  const [filled, setFilled] = useState<string[]>([])
  const [hadSaved, setHadSaved] = useState(false)
  // "להתחיל מחדש" erases the saved numbers and the decision: the customer confirms on the page first.
  const [askReset, setAskReset] = useState(false)

  const draftRef = useRef<Draft | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef(false)
  const again = useRef(false)
  const trackKey = myPlan?.route.track?.key

  useEffect(() => {
    let off = false
    api<ProfitResponse>('/me/profit')
      .then((res) => {
        if (off) return
        setSources(res.sources)
        setVatRate(res.vatRate)
        setHadSaved(Boolean(res.plan))
        let next: Draft
        if (res.plan) next = toDraft(res.plan)
        else {
          const first = firstFill(res.sources, trackKey === 'products' ? 'physical' : 'service')
          next = first.draft
          setFilled(first.used)
        }
        draftRef.current = next
        setDraftState(next)
      })
      .catch((err) => !off && setLoadError(errorMessage(err)))
    return () => {
      off = true
      window.clearTimeout(timer.current)
    }
    // The track only chooses the words of a first fill: a later change of it must not load the page again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function flush() {
    window.clearTimeout(timer.current)
    const now = draftRef.current
    if (!now) return
    if (saving.current) {
      again.current = true
      return
    }
    const { plan, valid } = readDraft(now)
    if (!valid) {
      setSave('invalid')
      return
    }
    saving.current = true
    setSave('saving')
    try {
      const { savedAt: _savedAt, ...body } = plan
      await api('/me/profit', { method: 'PUT', body })
      setHadSaved(true)
      saving.current = false
      if (again.current) {
        again.current = false
        void flush()
      } else setSave('saved')
    } catch (err) {
      saving.current = false
      again.current = false
      setSaveError(errorMessage(err))
      setSave('error')
    }
  }

  // A change that waits is saved when the page is left.
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && timer.current !== undefined) void flushRef.current()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  const set = (patch: Partial<Draft>) => {
    const prev = draftRef.current
    if (!prev) return
    const next = { ...prev, ...patch }
    draftRef.current = next
    setDraftState(next)
    setSave('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      void flush()
    }, 900)
  }

  const startOver = async () => {
    if (!sources) return
    setAskReset(false)
    window.clearTimeout(timer.current)
    try {
      await api('/me/profit', { method: 'DELETE' })
      const first = firstFill(sources, draftRef.current?.kind ?? 'service')
      draftRef.current = first.draft
      setDraftState(first.draft)
      setFilled(first.used)
      setHadSaved(false)
      setSave('idle')
    } catch (err) {
      setSaveError(errorMessage(err))
      setSave('error')
    }
  }

  const read = useMemo(() => (draft ? readDraft(draft) : null), [draft])
  const result = useMemo(() => (read ? profitOf(read.plan as ProfitInput, vatRate) : null), [read, vatRate])

  if (loadError) {
    return (
      <div className="profit-page">
        <BusinessTabs />
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {loadError}
        </div>
      </div>
    )
  }
  if (!draft || !sources || !read || !result) {
    return (
      <div className="profit-page">
        <BusinessTabs />
        <div className="page-loader">
          <span className="spinner" />
        </div>
      </div>
    )
  }

  const w = PROFIT_WORDS[draft.kind]
  const licensed = draft.vat === 'licensed'
  const vatPercent = Math.round(vatRate * 100)
  const price = amountOf(draft.price)
  const hasPrice = price.value !== null && price.value > 0
  const priceForm = licensed ? (draft.priceWithVat ? 'כולל מע״מ' : 'לפני מע״מ') : ''
  const setCost = (key: string, patch: Partial<CostDraft>) => set({ costs: draft.costs.map((c) => (c.key === key ? { ...c, ...patch } : c)) })
  const addCost = (cost: Partial<CostDraft> = {}) => {
    if (draft.costs.length >= MAX_COSTS) return
    set({ costs: [...draft.costs, { key: newId(), name: '', amount: '', unit: 'ils', withVat: true, ...cost }] })
  }
  const hasCost = (name: string) => draft.costs.some((c) => c.name.trim() === name)
  const presets = w.costs.filter((name) => !hasCost(name))
  const lessonCosts = sources.costs.filter((c) => c.per === 'deal' && !hasCost(c.name))
  const monthDeals = amountOf(draft.monthDeals, 100_000).value
  const monthlyCosts = [...sources.costs.filter((c) => c.per === 'month'), ...(sources.finance?.lines.filter((l) => l.kind === 'expense') ?? []).map((l) => ({ name: l.name, amount: l.amount, from: `טבלת הכספים · ${monthLabel(sources.finance!.month)}` }))].filter(
    (c, i, all) => !hasCost(c.name) && all.findIndex((o) => o.name === c.name) === i,
  )
  const product = sources.products[0]
  const { lastMonth, finance, crm } = sources

  const saveChip =
    save === 'saving' ? (
      <span className="profit-save">
        <span className="spinner" /> שומרים…
      </span>
    ) : save === 'saved' ? (
      <span className="profit-save is-ok">
        <Icon name="check" size={15} /> נשמר
      </span>
    ) : save === 'error' ? (
      <span className="profit-save is-bad" role="alert">
        <Icon name="alert" size={15} /> {saveError}
        <button type="button" className="profit-link" onClick={() => void flush()}>
          לנסות שוב
        </button>
      </span>
    ) : save === 'invalid' ? (
      <span className="profit-save is-bad" role="alert">
        <Icon name="alert" size={15} /> יש שדה שאינו מספר. תקנו אותו והכול יישמר.
      </span>
    ) : save === 'dirty' ? (
      <span className="profit-save">שינויים נשמרים אוטומטית</span>
    ) : hadSaved ? (
      <span className="profit-save is-ok">
        <Icon name="check" size={15} /> המספרים שלכם שמורים
      </span>
    ) : (
      <span className="profit-save">כל מה שתמלאו נשמר אוטומטית</span>
    )

  return (
    <div className="profit-page">
      <BusinessTabs />
      <header className="page-head profit-head">
        <Link to="/business/money" className="profit-back">
          <Icon name="chevronRight" size={16} /> לדף הכספים
        </Link>
        <span className="gta-eyebrow" style={{ '--c': 'var(--biz)' } as CSSProperties}>
          רווח ל{w.deal} · סל ממוצע · {w.addon}
        </span>
        <h1 className="gta-title">מחשבון הרווח שלכם</h1>
        <p>כמה באמת נשאר לכם מ{w.aDeal}, מה שווה {w.deal} ממוצעת, ומה יוסיף {w.addon}. ממלאים פעם אחת, המחשבון עושה את החשבון, ובסוף כותבים החלטה אחת.</p>
        <div className="profit-head__row" aria-live="polite">
          {saveChip}
          {hadSaved && !askReset && (
            <button type="button" className="profit-link" onClick={() => setAskReset(true)}>
              <Icon name="refresh" size={14} /> להתחיל מחדש
            </button>
          )}
          {hadSaved && askReset && (
            <span className="profit-reset" role="group" aria-label="להתחיל מחדש">
              המספרים וההחלטה ששמרתם יימחקו.
              <button type="button" className="btn btn--sm" onClick={() => void startOver()}>
                כן, להתחיל מחדש
              </button>
              <button type="button" className="profit-link" onClick={() => setAskReset(false)}>
                ביטול
              </button>
            </span>
          )}
        </div>
      </header>

      {filled.length > 0 && (
        <section className="profit-filled" aria-label="מה מילאנו בשבילכם">
          <Icon name="sparkles" size={18} />
          <div>
            <b>מילאנו את המחשבון ממה שכבר הזנתם בפורטל</b>
            <ul>
              {filled.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <small>בדקו את המספרים ושנו מה שצריך. שום דבר לא נשמר עד שתשנו או תאשרו.</small>
          </div>
          <div className="profit-filled__actions">
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                setFilled([])
                set({})
              }}
            >
              <Icon name="check" size={15} /> המספרים נכונים
            </button>
            <button
              type="button"
              className="profit-link"
              onClick={() => {
                const empty = toDraft({ ...EMPTY_PROFIT, kind: draft.kind })
                draftRef.current = empty
                setDraftState(empty)
                setFilled([])
              }}
            >
              להתחיל ריק
            </button>
          </div>
        </section>
      )}

      <div className="profit-grid">
        <div className="profit-col">
          {/* ---------- 1. What is sold ---------- */}
          <section className="panel profit-step" aria-labelledby="profit-s1">
            <StepHead n={1} id="profit-s1" title="מה אתם מוכרים, ובכמה" hint="בוחרים את סוג העסק, והמילים במחשבון מתאימות את עצמן." />
            <div className="profit-seg" role="radiogroup" aria-label="סוג העסק">
              {(Object.keys(PROFIT_WORDS) as ProfitKind[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={draft.kind === k} className={`profit-seg__btn${draft.kind === k ? ' is-on' : ''}`} onClick={() => set({ kind: k })}>
                  <b>{PROFIT_WORDS[k].label}</b>
                  <small>{PROFIT_WORDS[k].hint}</small>
                </button>
              ))}
            </div>

            <label className="field">
              <span className="field__label">{w.item}</span>
              <input className="input" maxLength={120} placeholder={draft.kind === 'service' ? 'למשל: ליווי אישי של 3 חודשים' : draft.kind === 'digital' ? 'למשל: קורס דיגיטלי' : 'למשל: ערכת טיפוח'} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            {product && !draft.name.trim() && (
              <Source from={product.from}>
                כתבתם: ״{product.text}״
                <UseButton onClick={() => set({ name: product.text.slice(0, 120) })}>להשתמש כשם</UseButton>
              </Source>
            )}

            <div className="profit-vat">
              <span className="field__label">איך העסק רשום במע״מ?</span>
              <div className="profit-seg profit-seg--two" role="radiogroup" aria-label="מעמד במע״מ">
                <button type="button" role="radio" aria-checked={licensed} className={`profit-seg__btn${licensed ? ' is-on' : ''}`} onClick={() => set({ vat: 'licensed' })}>
                  <b>עוסק מורשה או חברה</b>
                  <small>גובים מע״מ ({vatPercent}%) ומעבירים אותו למדינה</small>
                </button>
                <button type="button" role="radio" aria-checked={!licensed} className={`profit-seg__btn${!licensed ? ' is-on' : ''}`} onClick={() => set({ vat: 'exempt' })}>
                  <b>עוסק פטור</b>
                  <small>לא גובים מע״מ, ולא מקבלים החזר על הוצאות</small>
                </button>
              </div>
            </div>

            <div className="profit-price">
              <label className="field">
                <span className="field__label">המחיר ל{w.aDeal} (₪)</span>
                <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="1,200" value={draft.price} aria-invalid={price.error ? true : undefined} onChange={(e) => set({ price: e.target.value })} />
                {price.error && <span className="field__error">{price.error}</span>}
              </label>
              {licensed && (
                <div className="profit-toggle" role="radiogroup" aria-label="המחיר כולל מע״מ?">
                  <button type="button" role="radio" aria-checked={draft.priceWithVat} className={draft.priceWithVat ? 'is-on' : ''} onClick={() => set({ priceWithVat: true })}>
                    כולל מע״מ
                  </button>
                  <button type="button" role="radio" aria-checked={!draft.priceWithVat} className={!draft.priceWithVat ? 'is-on' : ''} onClick={() => set({ priceWithVat: false })}>
                    לפני מע״מ
                  </button>
                </div>
              )}
            </div>
            {licensed && <p className="profit-note">המחירים במחשבון (ה{w.deal}, הכנסות החודש ו{w.theAddon}) נכתבים כולם באותה צורה: {priceForm}.</p>}
            <div className="profit-sources">
              {sources.products
                .filter((p) => p.amount !== null && p.amount !== price.value)
                .slice(0, 2)
                .map((p) => (
                  <Source key={p.from + p.text} from={p.from}>
                    כתבתם: ״{p.text}״
                    <UseButton onClick={() => set({ price: text(p.amount) })}>להשתמש ב־{ils(p.amount!)}</UseButton>
                  </Source>
                ))}
              {crm.average !== null && crm.average !== price.value && (
                <Source from="ה־CRM שלכם">
                  {crm.deals} עסקאות נסגרו ב־90 הימים האחרונים, בממוצע {ils(crm.average)}
                  <UseButton onClick={() => set({ price: text(crm.average) })}>להשתמש במספר הזה</UseButton>
                </Source>
              )}
              {crm.goalDeal !== null && crm.goalDeal !== price.value && crm.goalDeal !== crm.average && (
                <Source from="מחשבון היעדים">
                  עסקה ממוצעת של {ils(crm.goalDeal)}
                  <UseButton onClick={() => set({ price: text(crm.goalDeal) })}>להשתמש במספר הזה</UseButton>
                </Source>
              )}
            </div>
          </section>

          {/* ---------- 2. The direct costs ---------- */}
          <section className="panel profit-step" aria-labelledby="profit-s2">
            <StepHead
              n={2}
              id="profit-s2"
              title={`ההוצאות הישירות של ${w.aDeal}`}
              hint={`רק מה שעולה לכם בגלל ה${w.deal} הזו. שכירות, רואה חשבון ושאר ההוצאות הקבועות לא נכנסות לכאן.`}
            />
            {draft.costs.length === 0 ? (
              <p className="profit-empty">עוד אין הוצאות. הוסיפו שורה, או בחרו מהרשימה למטה.</p>
            ) : (
              <ul className="profit-costs">
                {draft.costs.map((c, i) => {
                  const amount = amountOf(c.amount, c.unit === 'percent' ? 100 : undefined)
                  return (
                    <li key={c.key} className="profit-cost">
                      <input className="input profit-cost__name" maxLength={60} placeholder="שם ההוצאה" aria-label={`שם ההוצאה ${i + 1}`} value={c.name} onChange={(e) => setCost(c.key, { name: e.target.value })} />
                      <div className="profit-cost__sum">
                        <input
                          className="input"
                          inputMode="decimal"
                          dir="ltr"
                          maxLength={20}
                          placeholder={c.unit === 'percent' ? '2.5' : '0'}
                          aria-label={`הסכום של ${c.name || `הוצאה ${i + 1}`}`}
                          aria-invalid={amount.error ? true : undefined}
                          value={c.amount}
                          onChange={(e) => setCost(c.key, { amount: e.target.value })}
                        />
                        <div className="profit-toggle profit-toggle--sm" role="radiogroup" aria-label="שקלים או אחוז מהמחיר">
                          <button type="button" role="radio" aria-checked={c.unit === 'ils'} className={c.unit === 'ils' ? 'is-on' : ''} onClick={() => setCost(c.key, { unit: 'ils' })}>
                            ₪
                          </button>
                          <button type="button" role="radio" aria-checked={c.unit === 'percent'} className={c.unit === 'percent' ? 'is-on' : ''} title="אחוז ממה שהלקוח משלם, למשל עמלת סליקה" onClick={() => setCost(c.key, { unit: 'percent' })}>
                            %
                          </button>
                        </div>
                      </div>
                      {c.unit === 'ils' ? (
                        <label className="profit-cost__vat">
                          <input type="checkbox" checked={c.withVat} onChange={(e) => setCost(c.key, { withVat: e.target.checked })} />
                          <span>הסכום כולל מע״מ</span>
                        </label>
                      ) : (
                        <span className="profit-cost__vat profit-cost__vat--note">ממה שהלקוח משלם</span>
                      )}
                      <button type="button" className="icon-btn profit-cost__del" aria-label={`מחיקת ${c.name || `הוצאה ${i + 1}`}`} onClick={() => set({ costs: draft.costs.filter((o) => o.key !== c.key) })}>
                        <Icon name="trash" size={16} />
                      </button>
                      {amount.error && <span className="field__error profit-cost__error">{amount.error}</span>}
                    </li>
                  )
                })}
              </ul>
            )}
            <button type="button" className="btn btn--sm profit-add" onClick={() => addCost()} disabled={draft.costs.length >= MAX_COSTS}>
              <Icon name="plus" size={15} /> הוספת הוצאה
            </button>

            {lessonCosts.length > 0 && (
              <div className="profit-suggest">
                <p>
                  <Icon name="file" size={14} /> הוצאות שכבר כתבתם ב״{lessonCosts[0]!.from}״
                </p>
                <div className="profit-chips">
                  {lessonCosts.slice(0, 8).map((c) => (
                    <button key={c.name} type="button" className="profit-chip" onClick={() => addCost({ name: c.name, amount: text(c.amount) })}>
                      <Icon name="plus" size={13} /> {c.name} · {ils(c.amount)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {monthlyCosts.length > 0 && (
              <div className="profit-suggest">
                <p>
                  <Icon name="wallet" size={14} /> הוצאות חודשיות שכבר הזנתם
                  {monthDeals ? ` (מחולקות ל־${monthDeals} ${w.deals} בחודש)` : ` (כדי לחלק אותן ל${w.deal} אחת, מלאו את מספר ה${w.deals} בשלב 3)`}
                </p>
                <div className="profit-chips">
                  {monthlyCosts.slice(0, 8).map((c) => (
                    <button key={c.name} type="button" className="profit-chip" disabled={!monthDeals} title={c.from} onClick={() => addCost({ name: c.name, amount: text(round2(c.amount / monthDeals!)) })}>
                      <Icon name="plus" size={13} /> {c.name} · {ils(c.amount)} בחודש{monthDeals ? ` · ${ils(round2(c.amount / monthDeals))} ל${w.deal}` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {presets.length > 0 && (
              <div className="profit-suggest">
                <p>
                  <Icon name="list" size={14} /> הוצאות נפוצות ב{w.label}
                </p>
                <div className="profit-chips">
                  {presets.map((name) => (
                    <button key={name} type="button" className="profit-chip" onClick={() => addCost({ name, unit: /עמלת/.test(name) ? 'percent' : 'ils' })}>
                      <Icon name="plus" size={13} /> {name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {draft.kind !== 'physical' && (
              <label className="field profit-hours">
                <span className="field__label">
                  כמה שעות עבודה שלכם לוקחת {w.aDeal}? <small>לא חובה</small>
                </span>
                <input className="input" inputMode="decimal" dir="ltr" maxLength={8} placeholder="12" value={draft.hours} aria-invalid={amountOf(draft.hours, 10_000).error ? true : undefined} onChange={(e) => set({ hours: e.target.value })} />
                <small className="field__hint">כולל הכנה, מפגשים ותמיכה. כך רואים כמה שווה שעת עבודה שלכם.</small>
              </label>
            )}
          </section>
        </div>

        {/* ---------- The result of one deal ---------- */}
        <aside className="panel profit-result" aria-label={`הרווח מ${w.aDeal}`} aria-live="polite">
          <p className="profit-result__eyebrow">נשאר לכם מ{w.aDeal}</p>
          {hasPrice ? (
            <>
              <p className={`profit-result__big${result.profit < 0 ? ' is-loss' : ''}`}>
                <b dir="ltr">{ils(result.profit)}</b>
                {result.margin !== null && <span dir="ltr">{result.margin}%</span>}
              </p>
              <p className="profit-result__sub">
                {result.profit < 0 ? `ה${w.deal} הזו מפסידה כסף: ההוצאות הישירות גבוהות ממה שנשאר מהמחיר.` : result.margin !== null ? `מכל 100 ₪ שנשארים לעסק מהמחיר, ${Math.round(result.margin)} ₪ הם רווח ישיר.` : ''}
              </p>
              <Bar parts={[...(result.vatOut > 0 ? [{ key: 'vat', label: 'מע״מ למדינה', value: result.vatOut }] : []), { key: 'cost', label: 'הוצאות ישירות', value: result.costTotal }, { key: 'profit', label: 'רווח ישיר', value: Math.max(0, result.profit) }]} />
              <dl className="profit-lines">
                <div>
                  <dt>הלקוח משלם</dt>
                  <dd dir="ltr">{ils(result.paid)}</dd>
                </div>
                {licensed && (
                  <div>
                    <dt>מע״מ שעובר למדינה ({vatPercent}%)</dt>
                    <dd dir="ltr">{ils(-result.vatOut)}</dd>
                  </div>
                )}
                {licensed && (
                  <div className="is-sum">
                    <dt>נשאר לעסק לפני הוצאות</dt>
                    <dd dir="ltr">{ils(result.revenue)}</dd>
                  </div>
                )}
                {result.costs.map((c, i) => (
                  <div key={i} className="is-cost">
                    <dt>{c.name || 'הוצאה בלי שם'}</dt>
                    <dd dir="ltr">{ils(-c.net)}</dd>
                  </div>
                ))}
                <div className="is-total">
                  <dt>רווח ישיר ל{w.deal}</dt>
                  <dd dir="ltr">{ils(result.profit)}</dd>
                </div>
              </dl>
              {licensed && result.costs.length > 0 && <p className="profit-note">הוצאה שכוללת מע״מ נספרת בלי המע״מ, כי עוסק מורשה מקבל אותו בחזרה.</p>}
              {!licensed && result.costs.length > 0 && <p className="profit-note">עוסק פטור לא מקבל החזר מע״מ, ולכן כל הוצאה נספרת עם המע״מ שלה.</p>}

              <ul className="profit-facts">
                {result.perHour !== null && (
                  <li>
                    <Icon name="clock" size={16} />
                    <span>
                      שעת עבודה שלכם ב{w.deal} הזו שווה <b dir="ltr">{ils(result.perHour)}</b>
                    </span>
                  </li>
                )}
                {result.biggest && result.costs.length > 1 && (
                  <li>
                    <Icon name="gauge" size={16} />
                    <span>
                      ההוצאה הגדולה: <b>{result.biggest.name || 'בלי שם'}</b>, {Math.round(result.biggest.share)}% מההוצאות הישירות
                    </span>
                  </li>
                )}
                <li>
                  <Icon name="trendUp" size={16} />
                  <span>
                    מחיר גבוה ב־10% משאיר <b dir="ltr">{ils(result.profitPlus10)}</b> ל{w.deal} (<span dir="ltr">{ils(result.profitPlus10 - result.profit)}</span> יותר)
                  </span>
                </li>
                {result.breakEven !== null && (
                  <li>
                    <Icon name="target" size={16} />
                    <span>
                      <b>{result.breakEven.toLocaleString('he-IL')}</b> {w.deals} בחודש מכסות את ההוצאות הקבועות
                    </span>
                  </li>
                )}
              </ul>
            </>
          ) : (
            <p className="profit-result__wait">
              <Icon name="wallet" size={22} />
              כתבו את המחיר ל{w.aDeal}, והחשבון יופיע כאן.
            </p>
          )}
        </aside>
      </div>

      {/* ---------- 3. The average deal ---------- */}
      <section className="panel profit-step" aria-labelledby="profit-s3">
        <StepHead n={3} id="profit-s3" title={`ה${w.deal} הממוצעת שלכם`} hint={`הכנסות של חודש אחד, חלקי מספר ה${w.deals} באותו חודש. המחשבון מחלק בשבילכם.`} />
        <div className="profit-two">
          <div className="profit-fields">
            <div className="profit-pair">
              <label className="field">
                <span className="field__label">הכנסות בחודש אחד (₪{priceForm ? `, ${priceForm}` : ''})</span>
                <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="42,000" value={draft.monthIncome} aria-invalid={amountOf(draft.monthIncome).error ? true : undefined} onChange={(e) => set({ monthIncome: e.target.value })} />
                {amountOf(draft.monthIncome).error && <span className="field__error">{amountOf(draft.monthIncome).error}</span>}
              </label>
              <label className="field">
                <span className="field__label">כמה {w.deals} היו באותו חודש</span>
                <input className="input" inputMode="numeric" dir="ltr" maxLength={8} placeholder="30" value={draft.monthDeals} aria-invalid={amountOf(draft.monthDeals, 100_000).error ? true : undefined} onChange={(e) => set({ monthDeals: e.target.value })} />
                {amountOf(draft.monthDeals, 100_000).error && <span className="field__error">{amountOf(draft.monthDeals, 100_000).error}</span>}
              </label>
            </div>
            <div className="profit-sources">
              {lastMonth.income > 0 && lastMonth.payments > 0 && (text(lastMonth.income) !== draft.monthIncome || text(lastMonth.deals || lastMonth.payments) !== draft.monthDeals) && (
                <Source from="ה־CRM והכספים שלכם">
                  ב{monthLabel(lastMonth.month)} נכנסו {ils(lastMonth.income)} {lastMonth.deals > 0 ? `ונסגרו ${lastMonth.deals} עסקאות` : `ב־${lastMonth.payments} תשלומים`}
                  <UseButton onClick={() => set({ monthIncome: text(lastMonth.income), monthDeals: text(lastMonth.deals || lastMonth.payments) })}>להשתמש במספרים האלה</UseButton>
                </Source>
              )}
              {finance?.income != null && finance.income > 0 && finance.income !== lastMonth.income && text(finance.income) !== draft.monthIncome && (
                <Source from="טבלת הכספים">
                  ההכנסות של {monthLabel(finance.month)}: {ils(finance.income)}
                  <UseButton onClick={() => set({ monthIncome: text(finance.income) })}>להשתמש בהכנסות האלה</UseButton>
                </Source>
              )}
              {sources.aov && (
                <Source from={sources.aov.from}>כתבתם: ״{sources.aov.text}״</Source>
              )}
            </div>
            <label className="field profit-fixed">
              <span className="field__label">
                ההוצאות הקבועות של העסק בחודש (₪) <small>לא חובה</small>
              </span>
              <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="6,500" value={draft.fixedMonthly} aria-invalid={amountOf(draft.fixedMonthly).error ? true : undefined} onChange={(e) => set({ fixedMonthly: e.target.value })} />
              <small className="field__hint">שכירות, תוכנות, רואה חשבון. כך רואים כמה {w.deals} מכסות אותן.</small>
            </label>
            {finance?.fixed != null && finance.fixed > 0 && text(finance.fixed) !== draft.fixedMonthly && (
              <Source from="טבלת הכספים">
                ההוצאות הקבועות של {monthLabel(finance.month)}: {ils(finance.fixed)}
                <UseButton onClick={() => set({ fixedMonthly: text(finance.fixed) })}>להשתמש במספר הזה</UseButton>
              </Source>
            )}
          </div>
          <div className="profit-out">
            {result.avgDeal !== null ? (
              <>
                <p className="profit-out__label">{w.deal} ממוצעת</p>
                <p className="profit-out__big">
                  <b dir="ltr">{ils(result.avgDeal)}</b>
                </p>
                <p className="profit-out__calc" dir="ltr">
                  {ils(read.plan.monthIncome!)} ÷ {read.plan.monthDeals!.toLocaleString('he-IL')} = {ils(result.avgDeal)}
                </p>
                {licensed && draft.priceWithVat && (
                  <p className="profit-note">
                    בלי מע״מ: <span dir="ltr">{ils(result.avgDealNet!)}</span>
                  </p>
                )}
                {hasPrice && Math.abs(result.avgDeal - price.value!) / price.value! > 0.05 && (
                  <p className="profit-out__insight">
                    {result.avgDeal > price.value!
                      ? `הממוצע גבוה מהמחיר של ${w.aDeal}: לקוחות קונים יותר מדבר אחד, או חבילות גדולות יותר.`
                      : `הממוצע נמוך מהמחיר של ${w.aDeal}: חלק מה${w.deals} קטנות יותר, או שניתנות הנחות.`}
                  </p>
                )}
                {result.breakEven !== null && (
                  <p className="profit-out__insight">
                    כדי לכסות את ההוצאות הקבועות צריך <b>{result.breakEven.toLocaleString('he-IL')}</b> {w.deals} בחודש. היו לכם {read.plan.monthDeals!.toLocaleString('he-IL')}.
                  </p>
                )}
              </>
            ) : (
              <p className="profit-result__wait">
                <Icon name="chart" size={22} />
                מלאו הכנסות ומספר {w.deals}, וה{w.deal} הממוצעת תופיע כאן.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* ---------- 4. The complementary service ---------- */}
      <section className="panel profit-step" aria-labelledby="profit-s4">
        <StepHead
          n={4}
          id="profit-s4"
          title={`${w.addon} שמגדיל את ה${w.deal}`}
          hint={draft.kind === 'physical' ? 'באנדל או תוספת אחת שהלקוח באמת רוצה, שמוצעת ברגע הקנייה.' : 'תוספת אחת שהלקוח באמת צריך: מפגש המשך, ליווי מורחב, מוצר נלווה.'}
        />
        <label className="profit-switch">
          <input type="checkbox" checked={draft.addon.on} onChange={(e) => set({ addon: { ...draft.addon, on: e.target.checked } })} />
          <span>לבדוק מה יוסיף לי {w.addon}</span>
        </label>
        {draft.addon.on && (
          <div className="profit-two">
            <div className="profit-fields">
              <label className="field">
                <span className="field__label">מה מציעים</span>
                <input className="input" maxLength={120} placeholder={draft.kind === 'physical' ? 'למשל: סרום במחיר מיוחד' : 'למשל: מפגש המשך אחרי חודש'} value={draft.addon.name} onChange={(e) => set({ addon: { ...draft.addon, name: e.target.value } })} />
              </label>
              <div className="profit-pair">
                <label className="field">
                  <span className="field__label">המחיר שלו (₪{priceForm ? `, ${priceForm}` : ''})</span>
                  <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="300" value={draft.addon.price} aria-invalid={amountOf(draft.addon.price).error ? true : undefined} onChange={(e) => set({ addon: { ...draft.addon, price: e.target.value } })} />
                  {amountOf(draft.addon.price).error && <span className="field__error">{amountOf(draft.addon.price).error}</span>}
                </label>
                <label className="field">
                  <span className="field__label">כמה הוא עולה לכם (₪)</span>
                  <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="0" value={draft.addon.cost} aria-invalid={amountOf(draft.addon.cost).error ? true : undefined} onChange={(e) => set({ addon: { ...draft.addon, cost: e.target.value } })} />
                  <label className="profit-cost__vat">
                    <input type="checkbox" checked={draft.addon.costWithVat} onChange={(e) => set({ addon: { ...draft.addon, costWithVat: e.target.checked } })} />
                    <span>הסכום כולל מע״מ</span>
                  </label>
                </label>
              </div>
              <div className="profit-take">
                <label className="profit-take__head" htmlFor="profit-take">
                  <span className="field__label">כמה מהקונים יוסיפו אותו?</span>
                  <b dir="ltr">{draft.addon.take}%</b>
                </label>
                <input id="profit-take" className="profit-range" type="range" min={0} max={100} step={5} value={draft.addon.take} aria-valuetext={`${draft.addon.take}%`} onChange={(e) => set({ addon: { ...draft.addon, take: Number(e.target.value) } })} />
                <small className="field__hint">זו הערכה שלכם. התחילו במספר זהיר, ועדכנו אחרי שתראו מה קורה בפועל.</small>
              </div>
            </div>
            <div className="profit-out">
              {result.addon ? (
                <>
                  <p className="profit-out__label">{w.deal} ממוצעת עם {w.theAddon}</p>
                  <p className="profit-out__big">
                    <b dir="ltr">{ils(result.addon.newAvg)}</b>
                    {result.addon.lift !== null && <span dir="ltr">+{result.addon.lift}%</span>}
                  </p>
                  <p className="profit-out__calc">
                    במקום <span dir="ltr">{ils(result.avgDeal ?? price.value ?? 0)}</span>
                    {result.avgDeal === null && ` (המחיר של ${w.aDeal}, כי עוד אין ממוצע בשלב 3)`}
                  </p>
                  <dl className="profit-lines">
                    <div>
                      <dt>רווח ממכירה אחת שלו</dt>
                      <dd dir="ltr">{ils(result.addon.profit)}</dd>
                    </div>
                    <div>
                      <dt>רווח נוסף ל{w.deal} ממוצעת</dt>
                      <dd dir="ltr">{ils(result.addon.addedPerDeal)}</dd>
                    </div>
                    {result.addon.addedPerMonth !== null && (
                      <div className="is-total">
                        <dt>רווח נוסף בחודש ({read.plan.monthDeals!.toLocaleString('he-IL')} {w.deals})</dt>
                        <dd dir="ltr">{ils(result.addon.addedPerMonth)}</dd>
                      </div>
                    )}
                  </dl>
                  {result.addon.profit <= 0 && <p className="profit-out__insight is-warn">{w.theAddon} לא משאיר רווח: המחיר שלו לא מכסה את העלות.</p>}
                </>
              ) : (
                <p className="profit-result__wait">
                  <Icon name="trendUp" size={22} />
                  כתבו את המחיר של {w.theAddon}, וההשפעה שלו תופיע כאן.
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ---------- 5. The decision ---------- */}
      <section className="panel profit-step profit-decision" id="decision" aria-labelledby="profit-s5">
        <StepHead n={5} id="profit-s5" title="ההחלטה העסקית שלי" hint="המספרים שווים משהו רק כשמחליטים בעקבותיהם. החלטה אחת, צעד אחד ותאריך." />
        <div className="profit-chips profit-chips--pick" aria-label="כיוונים להחלטה">
          {[
            `להעלות את המחיר של ${w.aDeal}`,
            'להוריד את ההוצאה הגדולה ביותר',
            `להציע ${w.addon} לכל לקוח`,
            w.focus,
            'להשאיר את המחיר ולמכור יותר',
          ].map((line) => (
            <button key={line} type="button" className="profit-chip" onClick={() => set({ decision: draft.decision.trim() ? `${draft.decision.trim()}\n${line}` : line })}>
              <Icon name="plus" size={13} /> {line}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field__label">מה אני מחליט/ה בעקבות המספרים?</span>
          <AutoTextarea className="textarea" maxLength={1000} rows={3} placeholder="למשל: מעלה את המחיר ל־1,400 ₪ ללקוחות חדשים, כי שעת העבודה שלי שווה היום פחות ממה שחשבתי." value={draft.decision} onChange={(e) => set({ decision: e.target.value })} />
        </label>
        <div className="profit-next">
          <label className="field">
            <span className="field__label">הצעד הבא שלי</span>
            <input className="input" maxLength={300} placeholder="למשל: לעדכן את המחיר בדף ההצעה" value={draft.nextStep} onChange={(e) => set({ nextStep: e.target.value, nextDone: false })} />
          </label>
          <label className="field">
            <span className="field__label">עד מתי</span>
            <input className="input" type="date" value={draft.nextOn} onChange={(e) => set({ nextOn: e.target.value })} />
          </label>
        </div>
        {draft.nextStep.trim() && (
          <label className="profit-switch">
            <input type="checkbox" checked={draft.nextDone} onChange={(e) => set({ nextDone: e.target.checked })} />
            <span>ביצעתי את הצעד הזה</span>
          </label>
        )}
        <p className="profit-note">
          {draft.nextStep.trim() && !draft.nextDone ? (
            <>
              הצעד מופיע ב<Link to="/tasks">״המשימות שלי״</Link> עד שתסמנו שבוצע. גם עדי והמאמנים רואים את המספרים וההחלטה, ויעזרו לכם לפיהם.
            </>
          ) : (
            'ההחלטה נשמרת כאן. עדי והמאמנים רואים את המספרים וההחלטה, ויעזרו לכם לפיהם.'
          )}
        </p>
      </section>
    </div>
  )
}

function StepHead({ n, id, title, hint }: { n: number; id: string; title: string; hint: string }) {
  return (
    <header className="profit-step__head">
      <span className="profit-step__n" aria-hidden="true">
        {n}
      </span>
      <div>
        <h2 id={id}>{title}</h2>
        <p>{hint}</p>
      </div>
    </header>
  )
}

/** A value the customer already entered somewhere in the portal, with the place it came from. */
function Source({ from, children }: { from: string; children: ReactNode }) {
  return (
    <p className="profit-source">
      <Icon name="sparkles" size={14} />
      <span>
        <small>{from}</small>
        {children}
      </span>
    </p>
  )
}

function UseButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="profit-link profit-link--use" onClick={onClick}>
      {children}
    </button>
  )
}

/** Where the price of one deal goes: the parts of what the customer pays, each with its name and sum. */
function Bar({ parts }: { parts: { key: string; label: string; value: number }[] }) {
  const total = parts.reduce((sum, p) => sum + p.value, 0)
  if (total <= 0) return null
  const shown = parts.filter((p) => p.value > 0)
  return (
    <div className="profit-bar">
      <div className="profit-bar__track" role="img" aria-label={shown.map((p) => `${p.label}: ${Math.round((p.value / total) * 100)}%`).join(', ')}>
        {shown.map((p) => (
          <i key={p.key} className={`is-${p.key}`} style={{ width: `${(p.value / total) * 100}%` }} />
        ))}
      </div>
      <ul className="profit-bar__legend">
        {shown.map((p) => (
          <li key={p.key}>
            <i className={`is-${p.key}`} aria-hidden="true" />
            {p.label} <b dir="ltr">{Math.round((p.value / total) * 100)}%</b>
          </li>
        ))}
      </ul>
    </div>
  )
}
