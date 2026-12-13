import { useEffect, useRef, useState, type Ref } from 'react'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { HOOK_STYLE_LABEL } from '../../../../lib/studio'
import type { SourcePick } from '../../../../lib/types'
import { norm, textParts, type WarehouseHook } from './warehouse'

// The AI of the hook warehouse (Yarin, script system item 6): a version of a hook template written for this video, and
// 5 variations of any hook. The server uses only the card and the picked sources; a fact that is missing stays a
// [placeholder] that the customer fills. Results are kept for the session (per card context and hook), so closing and
// opening the drawer does not ask again.

/** What the card knows, for the request. */
export type HookAiCard = {
  title: string
  script: string
  videoTypeId: string | null
  picks: SourcePick[]
}

type Option = { text: string; why: string; change: string }
type Result = { options: Option[]; questions: string[] }
type Mode = 'adapt' | 'variations'

const cache = new Map<string, Result>()
const inflight = new Map<string, Promise<Result>>()

const MAX_BANK_TEXT = 200

function cardKey(card: HookAiCard): string {
  return JSON.stringify([norm(card.title), norm(card.script).slice(0, 400), card.script.length, card.videoTypeId, card.picks.map((p) => p.text)])
}

function request(key: string, body: Record<string, unknown>, force: boolean): Promise<Result> {
  if (!force) {
    const hit = cache.get(key)
    if (hit) return Promise.resolve(hit)
  }
  const running = inflight.get(key)
  if (running) return running
  const p = api<Result>('/me/content/ai/hook', { method: 'POST', body })
    .then((out) => {
      const result = { options: out.options ?? [], questions: out.questions ?? [] }
      cache.set(key, result)
      return result
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** One AI request of a card: its result (from the session cache when there is one), busy, error and run. */
function useHookAi(key: string, body: () => Record<string, unknown>) {
  const [result, setResult] = useState<Result | null>(() => cache.get(key) ?? null)
  const [busy, setBusy] = useState(() => inflight.has(key))
  const [error, setError] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    // The drawer was closed while a request ran: wait for the same request.
    const running = inflight.get(key)
    if (running)
      running.then(
        (r) => alive.current && (setResult(r), setBusy(false)),
        (err: unknown) => alive.current && (setError(errorMessage(err)), setBusy(false)),
      )
    return () => {
      alive.current = false
    }
  }, [key])

  async function run(force = false) {
    setBusy(true)
    setError('')
    try {
      const r = await request(key, body(), force)
      if (alive.current) setResult(r)
    } catch (err) {
      if (alive.current) setError(errorMessage(err))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return { result, busy, error, run }
}

type Shared = {
  card: HookAiCard
  insertLabel: string
  onInsert: (hook: { text: string; templateId: string | null }) => void
  onSave: (text: string, templateId: string | null) => Promise<void>
  isSaved: (text: string) => boolean
}

function Text({ text }: { text: string }) {
  return (
    <>
      {textParts(text).map((p, i) =>
        p.blank ? (
          <mark key={i} className="hw-blank">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

function Skeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <ul className="hw-ai__list" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="hw-ai__ghost" />
      ))}
    </ul>
  )
}

function Failed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="hw-ai__error" role="alert">
      <span>{error || 'לא הצלחנו לכתוב עכשיו.'}</span>
      <button type="button" className="crm-quick-days__btn" onClick={onRetry}>
        <Icon name="refresh" size={13} />
        ניסיון חוזר
      </button>
    </div>
  )
}

/** The variations of one hook text: the button and, once asked, the list. */
function useVariations(shared: Shared, text: string, templateId: string | null, style: string) {
  const key = `variations|${cardKey(shared.card)}|${templateId ?? ''}|${norm(text)}`
  return useHookAi(key, () => ({
    mode: 'variations',
    hook: norm(text).slice(0, 300),
    style,
    templateId,
    title: shared.card.title.trim().slice(0, 120),
    script: shared.card.script.trim().slice(0, 6000),
    videoTypeId: shared.card.videoTypeId,
    picks: shared.card.picks,
  }))
}

function Results({ title, result, shared, templateId, style, nested, headRef }: { title: string; result: Result; shared: Shared; templateId: string | null; style: string; nested: boolean; headRef?: Ref<HTMLHeadingElement> }) {
  return (
    <div className="hw-ai__results">
      <h4 ref={headRef} tabIndex={-1}>
        {title}
      </h4>
      {result.options.length === 0 ? (
        <p className="hw-ai__thin">לא יצאו גרסאות. נסו שוב, או בחרו קודם מקורות ברעיון.</p>
      ) : (
        <ul className="hw-ai__list">
          {result.options.map((o) => (
            <AiItem key={o.text} option={o} shared={shared} templateId={templateId} style={style} nested={nested} />
          ))}
        </ul>
      )}
      {result.questions.length > 0 && (
        <div className="hw-ai__questions">
          <b>כדי שזה יהיה מדויק יותר, כדאי לדעת:</b>
          <ul>
            {result.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function AiItem({ option, shared, templateId, style, nested }: { option: Option; shared: Shared; templateId: string | null; style: string; nested: boolean }) {
  const text = norm(option.text)
  const saved = shared.isSaved(text)
  const tooLong = text.length > MAX_BANK_TEXT
  const [saving, setSaving] = useState(false)
  const vars = useVariations(shared, text, templateId, style)
  const [open, setOpen] = useState(() => vars.result !== null)
  const headRef = useRef<HTMLHeadingElement>(null)
  const wantFocus = useRef(false)

  useEffect(() => {
    if (wantFocus.current && vars.result) {
      wantFocus.current = false
      headRef.current?.focus()
    }
  }, [vars.result])

  return (
    <li className="hw-ai__item">
      <p className="hw-ai__text" dir="auto">
        <Text text={text} />
      </p>
      {option.why && <p className="hw-ai__why">{option.why}</p>}
      <div className="hw-ai__actions">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => shared.onInsert({ text, templateId })}>
          <Icon name="plus" size={14} />
          {shared.insertLabel}
        </button>
        <button
          type="button"
          className={`crm-quick-days__btn hw-ai__save${saved ? ' is-on' : ''}`}
          disabled={saved || tooLong || saving}
          title={tooLong ? 'ארוך מדי לשמירה (עד 200 תווים)' : undefined}
          onClick={async () => {
            setSaving(true)
            try {
              await shared.onSave(text, templateId)
            } finally {
              setSaving(false)
            }
          }}
        >
          <Icon name={saved ? 'check' : 'star'} size={13} />
          {saved ? 'שמור' : 'שמירה'}
        </button>
        {!nested && (
          <button
            type="button"
            className="crm-quick-days__btn"
            aria-expanded={open}
            disabled={vars.busy}
            onClick={() => {
              if (open && vars.result) return setOpen(false)
              setOpen(true)
              wantFocus.current = true
              if (!vars.result) void vars.run()
            }}
          >
            <Icon name="layers" size={13} />
            {open && vars.result ? 'הסתרת הווריאציות' : '5 וריאציות'}
          </button>
        )}
      </div>
      {!nested && open && (
        <div className="hw-ai__nested" aria-live="polite">
          {vars.busy ? (
            <Skeleton rows={3} label="כותבים וריאציות" />
          ) : vars.error ? (
            <Failed error={vars.error} onRetry={() => void vars.run(true)} />
          ) : (
            vars.result && <Results title="וריאציות" result={vars.result} shared={shared} templateId={templateId} style={style} nested headRef={headRef} />
          )}
        </div>
      )}
    </li>
  )
}

type Props = Shared & {
  hook: WarehouseHook
  /** Why the card cannot ask for an adapted version yet ('' = it can). */
  adaptBlocked: string
}

/** The AI part of one warehouse card: "התאמה לסרטון שלי" (library templates) and "5 וריאציות". */
export function HookAi({ hook, adaptBlocked, ...shared }: Props) {
  const template = hook.template
  const templateId = template?.id ?? null
  const style = hook.style ? HOOK_STYLE_LABEL[hook.style] : ''
  const text = norm(hook.text)
  const adapt = useHookAi(`adapt|${cardKey(shared.card)}|${templateId ?? ''}`, () => ({
    mode: 'adapt',
    hook: '',
    templateId,
    title: shared.card.title.trim().slice(0, 120),
    script: shared.card.script.trim().slice(0, 6000),
    videoTypeId: shared.card.videoTypeId,
    picks: shared.card.picks,
  }))
  const vars = useVariations(shared, text, templateId, style)
  const [varsOpen, setVarsOpen] = useState(() => vars.result !== null)
  const adaptHead = useRef<HTMLHeadingElement>(null)
  const varsHead = useRef<HTMLHeadingElement>(null)
  const focusTo = useRef<Mode | null>(null)

  useEffect(() => {
    if (focusTo.current === 'adapt' && adapt.result) {
      focusTo.current = null
      adaptHead.current?.focus()
    }
  }, [adapt.result])
  useEffect(() => {
    if (focusTo.current === 'variations' && vars.result) {
      focusTo.current = null
      varsHead.current?.focus()
    }
  }, [vars.result])

  const canAdapt = template !== null
  const hasAdapt = adapt.busy || adapt.error || adapt.result
  const hasVars = varsOpen && (vars.busy || vars.error || vars.result)

  return (
    <div className={`hw-personal hw-ai${hasAdapt || hasVars ? ' is-open' : ''}`}>
      <div className="hw-ai__bar">
        {canAdapt && (
          <button
            type="button"
            className="crm-quick-days__btn hw-ai__go"
            disabled={adapt.busy || Boolean(adaptBlocked)}
            title={adaptBlocked || undefined}
            onClick={() => {
              focusTo.current = 'adapt'
              void adapt.run(Boolean(adapt.result))
            }}
          >
            <Icon name={adapt.result ? 'refresh' : 'sparkles'} size={13} />
            {adapt.result ? 'גרסאות חדשות לסרטון' : 'התאמה לסרטון שלי'}
          </button>
        )}
        <button
          type="button"
          className="crm-quick-days__btn"
          aria-expanded={varsOpen}
          disabled={vars.busy}
          onClick={() => {
            if (varsOpen && vars.result) return setVarsOpen(false)
            setVarsOpen(true)
            focusTo.current = 'variations'
            if (!vars.result) void vars.run()
          }}
        >
          <Icon name="layers" size={13} />
          {varsOpen && vars.result ? 'הסתרת הווריאציות' : '5 וריאציות'}
        </button>
        {canAdapt && adaptBlocked && !adapt.result && <small className="hw-ai__hint">{adaptBlocked}</small>}
      </div>

      <div className="hw-ai__area" aria-live="polite">
        {adapt.busy ? (
          <Skeleton rows={3} label="כותבים גרסה לסרטון שלכם" />
        ) : adapt.error ? (
          <Failed error={adapt.error} onRetry={() => void adapt.run(true)} />
        ) : (
          adapt.result && <Results title="גרסאות לסרטון הזה" result={adapt.result} shared={shared} templateId={templateId} style={style} nested={false} headRef={adaptHead} />
        )}
      </div>

      {varsOpen && (
        <div className="hw-ai__area" aria-live="polite">
          {vars.busy ? (
            <Skeleton rows={5} label="כותבים וריאציות" />
          ) : vars.error ? (
            <Failed error={vars.error} onRetry={() => void vars.run(true)} />
          ) : (
            vars.result && <Results title="וריאציות להוק" result={vars.result} shared={shared} templateId={templateId} style={style} nested headRef={varsHead} />
          )}
        </div>
      )}
    </div>
  )
}
