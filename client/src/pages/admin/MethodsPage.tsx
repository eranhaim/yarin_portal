import { useEffect, useState, type FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { LongText } from '../../components/LongText'
import { Modal } from '../../components/Modal'
import { ApiError, api, errorMessage } from '../../lib/api'
import { FORMAT_GROUP, GEAR_LABEL, GEAR_TAGS, groupTemplates, HOOK_STYLE_LABEL, HOOK_STYLES, KIND_LABEL, METHOD_KINDS, STORY_GROUP, templateCategory } from '../../lib/studio'
import type { HookStyle, MethodConcept, MethodItem, MethodKind, MethodTag } from '../../lib/types'
import { CardGuideSetting } from './CardGuideSetting'
import { StepSources } from './StepSources'
import './methods.css'

// The method library of the content tools (Yarin, items 5-12): video types, writing templates, hook families and
// templates, visual concepts, the idea methods and the camera difficulties. Yarin and Oran write, order and publish;
// the customers' content card and idea bank read only what is published.

type Editing = { kind: MethodKind; item: MethodItem | null }

const STEPS_LABEL: Partial<Record<MethodKind, { title: string; part: string; text: string }>> = {
  strategy: { title: 'עקרונות', part: 'עיקרון', text: 'הסבר קצר' },
  videoType: { title: 'הכוונה לכתיבה', part: 'שלב', text: 'מה עושים בו' },
  writingTemplate: { title: 'חלקי התבנית', part: 'שם החלק', text: 'שאלה מכוונת ללקוח' },
  ideaMethod: { title: 'התרגיל, שלב אחרי שלב', part: 'שלב או שאלה', text: 'הכוונה (לא חובה)' },
  cameraDrill: { title: 'התרגיל', part: 'שלב', text: 'מה עושים' },
  visualConcept: { title: 'איך מצלמים', part: 'שלב', text: 'מה עושים' },
}
const HAS_EXAMPLES: MethodKind[] = ['strategy', 'videoType', 'writingTemplate', 'hookFamily', 'hookTemplate', 'visualConcept', 'ideaMethod']
const CONCEPTS: { value: MethodConcept; label: string }[] = [
  { value: '', label: 'לא סומן' },
  { value: 'avatar', label: 'אווטארי' },
  { value: 'viral', label: 'ויראלי' },
  { value: 'both', label: 'שניהם' },
]

export function MethodsPage() {
  const [items, setItems] = useState<MethodItem[] | null>(null)
  const [kind, setKind] = useState<MethodKind>('videoType')
  const [family, setFamily] = useState('')
  /** The writing templates of one category only; '' = all, in their groups. */
  const [category, setCategory] = useState('')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ items: MethodItem[] }>('/admin/methods')
      .then((res) => setItems(res.items))
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const all = items ?? []
  const families = all.filter((m) => m.kind === 'hookFamily')
  const shown = all.filter(
    (m) => m.kind === kind && (kind !== 'hookTemplate' || !family || m.parentId === family) && (kind !== 'writingTemplate' || !category || templateCategory(m) === category),
  )
  const templateGroups = groupTemplates(all.filter((m) => m.kind === 'writingTemplate'))
  const titleOf = (id: string | null) => all.find((m) => m.id === id)?.title ?? ''

  const put = (item: MethodItem) => setItems((list) => (list?.some((m) => m.id === item.id) ? list.map((m) => (m.id === item.id ? item : m)) : [...(list ?? []), item]))

  async function togglePublish(item: MethodItem) {
    setError(null)
    try {
      const res = await api<{ item: MethodItem }>(`/admin/methods/${item.id}`, { method: 'PATCH', body: { published: !item.published } })
      put(res.item)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  /** Saves a new order of a kind (the list of all its items, in the new order). */
  async function saveOrder(kind: MethodKind, list: MethodItem[]) {
    const ordered = list.map((m, n) => ({ ...m, order: n }))
    setItems((all) => all?.map((m) => ordered.find((o) => o.id === m.id) ?? m) ?? all)
    try {
      await api('/admin/methods/order', { method: 'PUT', body: { kind, ids: ordered.map((m) => m.id) } })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  /** One place up or down. A writing template moves inside its category (the customer sees the categories as groups). */
  async function move(item: MethodItem, by: -1 | 1) {
    const list = all.filter((m) => m.kind === item.kind).sort((a, b) => a.order - b.order)
    const peers = item.kind === 'writingTemplate' ? list.filter((m) => templateCategory(m) === templateCategory(item)) : list
    const k = peers.findIndex((m) => m.id === item.id)
    const other = peers[k + by]
    if (!other) return
    const i = list.indexOf(peers[k]!)
    const j = list.indexOf(other)
    ;[list[i], list[j]] = [list[j]!, list[i]!]
    // The templates of a category stay together, in the order of the categories.
    await saveOrder(item.kind, item.kind === 'writingTemplate' ? groupTemplates(list.map((m, n) => ({ ...m, order: n }))).flatMap((g) => g.items) : list)
  }

  /** A whole category of writing templates, one place up or down (the customer's picker shows them in this order). */
  async function moveCategory(name: string, by: -1 | 1) {
    const groups = [...templateGroups]
    const i = groups.findIndex((g) => g.name === name)
    const j = i + by
    if (i < 0 || j < 0 || j >= groups.length) return
    ;[groups[i], groups[j]] = [groups[j]!, groups[i]!]
    await saveOrder('writingTemplate', groups.flatMap((g) => g.items))
  }

  async function remove(item: MethodItem) {
    await api(`/admin/methods/${item.id}`, { method: 'DELETE' })
    setItems((list) => list?.filter((m) => m.id !== item.id).map((m) => ({ ...m, links: m.links.filter((l) => l !== item.id), parentId: m.parentId === item.id ? null : m.parentId })) ?? list)
    setEditing(null)
  }

  const label = KIND_LABEL[kind]
  const sorted = [...shown].sort((a, b) => a.order - b.order)
  /** The writing templates show in their categories; the other kinds in one list. */
  const sections: { name: string | null; items: MethodItem[] }[] = kind === 'writingTemplate' ? groupTemplates(sorted) : [{ name: null, items: sorted }]
  const starters = all.filter((m) => m.starter).length

  return (
    <div className="adm-page mth">
      <header className="adm-page__head">
        <div>
          <h1>ספריית השיטות</h1>
          <p>
            מה שהלקוחות רואים בכרטיס התוכן ובבנק הרעיונות: סוגי סרטונים, תבניות כתיבה, מחסן ההוקים, קונספטים ויזואליים, שיטות למציאת רעיונות וקשיים מול המצלמה. פריט
            שלא פורסם לא מופיע ללקוחות.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => setEditing({ kind, item: null })} disabled={!items}>
          <Icon name="plus" size={17} /> {label.one} חדש
        </button>
      </header>

      <CardGuideSetting />

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {starters > 0 && (
        <p className="mth-note">
          <Icon name="edit" size={16} />
          {starters} פריטים מסומנים ״טקסט זמני״: כתבנו אותם כהתחלה, כדי שהכלים יעבדו. כתבו אותם מחדש במילים שלכם, והתווית תרד.
        </p>
      )}

      <div className="adm-tabs mth-tabs" role="tablist" aria-label="סוג">
        {METHOD_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            className="adm-tab"
            aria-selected={kind === k}
            onClick={() => {
              setKind(k)
              setFamily('')
              setCategory('')
            }}
          >
            <Icon name={KIND_LABEL[k].icon} size={15} />
            {KIND_LABEL[k].many}
            <small>{all.filter((m) => m.kind === k).length}</small>
          </button>
        ))}
      </div>

      <p className="mth-hint">{label.hint}</p>

      {kind === 'hookTemplate' && families.length > 0 && (
        <label className="field mth-family">
          <span className="field__label">משפחה</span>
          <select className="select" value={family} onChange={(e) => setFamily(e.target.value)}>
            <option value="">כל המשפחות</option>
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
      )}

      {kind === 'writingTemplate' && templateGroups.length > 1 && (
        <label className="field mth-family">
          <span className="field__label">קטגוריה</span>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">כל הקטגוריות</option>
            {templateGroups.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name} ({g.items.length})
              </option>
            ))}
          </select>
        </label>
      )}

      {!items ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : sorted.length === 0 ? (
        <div className="adm-empty">
          <Icon name={label.icon} size={28} />
          <b>עוד אין {label.many}</b>
          <p>הוסיפו את הראשון. הלקוחות יראו אותו אחרי שתפרסמו.</p>
        </div>
      ) : (
        <div className="mth-sections">
          {sections.map((sec) => {
            const g = sec.name === null ? -1 : templateGroups.findIndex((x) => x.name === sec.name)
            return (
              <section key={sec.name ?? 'all'} className="mth-section" aria-label={sec.name ?? undefined}>
                {sec.name !== null && (
                  <header className="mth-section__head">
                    <h2>
                      {sec.name} <small>{sec.items.length}</small>
                    </h2>
                    {!category && templateGroups.length > 1 && (
                      <span className="mth-section__order">
                        <button type="button" className="icon-btn" aria-label={`הקטגוריה „${sec.name}” למעלה`} disabled={g <= 0} onClick={() => void moveCategory(sec.name!, -1)}>
                          <Icon name="chevronUp" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`הקטגוריה „${sec.name}” למטה`}
                          disabled={g < 0 || g === templateGroups.length - 1}
                          onClick={() => void moveCategory(sec.name!, 1)}
                        >
                          <Icon name="chevronDown" size={16} />
                        </button>
                      </span>
                    )}
                  </header>
                )}
                <ol className="mth-list">
                  {sec.items.map((m, i) => (
                    <li key={m.id} className={`mth-row${m.published ? '' : ' is-draft'}`}>
                      <div className="mth-row__order">
                        <button type="button" className="icon-btn" aria-label="למעלה" disabled={i === 0 || family !== ''} onClick={() => void move(m, -1)}>
                          <Icon name="chevronUp" size={16} />
                        </button>
                        <button type="button" className="icon-btn" aria-label="למטה" disabled={i === sec.items.length - 1 || family !== ''} onClick={() => void move(m, 1)}>
                          <Icon name="chevronDown" size={16} />
                        </button>
                      </div>
                      <button type="button" className="mth-row__main" onClick={() => setEditing({ kind: m.kind, item: m })}>
                        <b>{m.title}</b>
                        {m.summary && <span>{m.summary}</span>}
                        <span className="mth-row__tags">
                          {m.starter && <span className="chip chip--warn">טקסט זמני</span>}
                          {m.key && <span className="chip">כלי קבוע</span>}
                          {m.parentId && <span className="chip">{titleOf(m.parentId)}</span>}
                          {m.concept && <span className="chip">{CONCEPTS.find((c) => c.value === m.concept)?.label}</span>}
                          {m.links.length > 0 && <span className="chip">{m.links.length} קישורים</span>}
                          {m.steps.length > 0 && <span className="chip">{m.steps.length} שלבים</span>}
                          {m.note && <span className="chip">הערה ללקוח</span>}
                          {m.lesson && <span className="chip">שיעור {m.lesson}</span>}
                        </span>
                      </button>
                      <button type="button" className={`btn btn--sm ${m.published ? 'btn--ghost' : 'btn--primary'}`} onClick={() => void togglePublish(m)}>
                        <Icon name={m.published ? 'eyeOff' : 'eye'} size={15} />
                        {m.published ? 'הסתרה' : 'פרסום'}
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            )
          })}
        </div>
      )}

      {editing && (
        <MethodEditor
          key={editing.item?.id ?? `new-${editing.kind}`}
          kind={editing.kind}
          item={editing.item}
          all={all}
          defaultFamily={family}
          onClose={() => setEditing(null)}
          onSaved={(item) => {
            put(item)
            setEditing(null)
          }}
          onDelete={remove}
        />
      )}
    </div>
  )
}

type EditorProps = {
  kind: MethodKind
  item: MethodItem | null
  all: MethodItem[]
  defaultFamily: string
  onClose: () => void
  onSaved: (item: MethodItem) => void
  onDelete: (item: MethodItem) => Promise<void>
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

function MethodEditor({ kind, item, all, defaultFamily, onClose, onSaved, onDelete }: EditorProps) {
  const [title, setTitle] = useState(item?.title ?? '')
  const [summary, setSummary] = useState(item?.summary ?? '')
  const [category, setCategory] = useState(item?.category ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [steps, setSteps] = useState(item?.steps.length ? item.steps : [])
  const [examples, setExamples] = useState(item?.examples.join('\n') ?? '')
  const [pros, setPros] = useState(item?.pros.join('\n') ?? '')
  const [cons, setCons] = useState(item?.cons.join('\n') ?? '')
  const [concept, setConcept] = useState<MethodConcept>(item?.concept ?? '')
  const [parentId, setParentId] = useState(item?.parentId ?? defaultFamily)
  const [links, setLinks] = useState<string[]>(item?.links ?? [])
  const [tags, setTags] = useState<MethodTag[]>(item?.tags ?? [])
  // The style of a hook (the filter of the customers' hook warehouse).
  const isHook = kind === 'hookTemplate' || kind === 'hookFamily'
  const [style, setStyle] = useState<HookStyle>(item?.style ?? '')
  const [lesson, setLesson] = useState(item?.lesson ?? '')
  const [published, setPublished] = useState(item?.published ?? false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)

  const stepLabel = STEPS_LABEL[kind]
  const label = KIND_LABEL[kind]
  const linkable = all.filter((m) => m.kind === 'writingTemplate' || m.kind === 'hookFamily')
  const families = all.filter((m) => m.kind === 'hookFamily')
  const isTemplate = kind === 'writingTemplate'
  /** The categories that exist, to pick from (a new one is typed). */
  const categories = [...new Set([...groupTemplates(all.filter((m) => m.kind === 'writingTemplate')).map((g) => g.name), STORY_GROUP, FORMAT_GROUP])]

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) {
      setErrors({ title: 'כתבו שם' })
      return
    }
    const fields = {
      title,
      summary,
      ...(isTemplate ? { category: category.trim(), note } : {}),
      body,
      steps: steps.filter((s) => s.title.trim() || s.text.trim()),
      examples: lines(examples),
      pros: lines(pros),
      cons: lines(cons),
      concept,
      parentId: kind === 'hookTemplate' ? parentId || null : (item?.parentId ?? null),
      links,
      tags,
      ...(isHook ? { style } : {}),
      lesson,
      published,
    }
    setBusy(true)
    setError(null)
    try {
      const res = item
        ? await api<{ item: MethodItem }>(`/admin/methods/${item.id}`, { method: 'PATCH', body: fields })
        : await api<{ item: MethodItem }>('/admin/methods', { method: 'POST', body: { kind, ...fields } })
      onSaved(res.item)
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function remove() {
    if (!item) return
    if (!confirm) {
      setConfirm(true)
      return
    }
    setBusy(true)
    try {
      await onDelete(item)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const err = (key: string) => (errors[key] ? <span className="field__error">{errors[key]}</span> : null)

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={item ? item.title : `${label.one} חדש`}
      footer={
        <>
          {item && !item.key && (
            <button type="button" className="btn btn--ghost" onClick={remove} disabled={busy}>
              <Icon name="trash" size={16} /> {confirm ? 'כן, למחוק' : 'מחיקה'}
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="mth-form" className="btn btn--primary" disabled={busy}>
            <Icon name="check" size={16} /> שמירה
          </button>
        </>
      }
    >
      <form id="mth-form" className="mth-form" onSubmit={save} noValidate>
        {error && (
          <p className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </p>
        )}
        {item?.key && <p className="mth-note">כלי קבוע קורא את הפריט הזה. אפשר לשנות כל טקסט, או להסתיר אותו מהלקוחות.</p>}

        <label className="field">
          <span className="field__label">{kind === 'hookTemplate' ? 'התבנית' : 'שם'}</span>
          <input
            className="input"
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === 'hookTemplate' ? 'למשל: הטעות הכי גדולה ש[הקהל] עושים ב[נושא]' : undefined}
          />
          {kind === 'hookTemplate' && <span className="field__hint">בסוגריים מרובעים: מה שהלקוח ממלא.</span>}
          {err('title')}
        </label>

        {kind === 'hookTemplate' && (
          <label className="field">
            <span className="field__label">משפחה</span>
            <select className="select" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">בלי משפחה</option>
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>
        )}

        {isHook && (
          <label className="field">
            <span className="field__label">סגנון</span>
            <select className="select" value={style} onChange={(e) => setStyle(e.target.value as HookStyle)}>
              <option value="">{kind === 'hookTemplate' ? 'כמו המשפחה' : 'לא סומן'}</option>
              {HOOK_STYLES.map((s) => (
                <option key={s} value={s}>
                  {HOOK_STYLE_LABEL[s]}
                </option>
              ))}
            </select>
            <span className="field__hint">הלקוחות מסננים לפיו במחסן ההוקים.</span>
          </label>
        )}

        <label className="field">
          <span className="field__label">{kind === 'videoType' ? 'המטרה, במשפט' : kind === 'hookTemplate' ? 'למה זה עובד, במשפט' : isTemplate ? 'למה התבנית טובה, במשפט' : 'במשפט אחד'}</span>
          <input className="input" value={summary} maxLength={600} onChange={(e) => setSummary(e.target.value)} />
          {err('summary')}
        </label>

        {isTemplate && (
          <>
            <label className="field">
              <span className="field__label">קטגוריה</span>
              <input className="input" list="mth-categories" value={category} maxLength={60} placeholder={templateCategory({ category: '', lesson })} onChange={(e) => setCategory(e.target.value)} />
              <datalist id="mth-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <span className="field__hint">
                הלקוח רואה את התבניות בקבוצות לפי הקטגוריה. בוחרים מהרשימה או כותבים שם חדש. ריק: לפי השיעור (שיעור 06 ב„{STORY_GROUP}”, השאר ב„{FORMAT_GROUP}”).
              </span>
              {err('category')}
            </label>
            <label className="field">
              <span className="field__label">הערה ללקוח (לא חובה)</span>
              <input className="input" value={note} maxLength={300} placeholder="למשל: כדאי לא להשתמש בה יותר מדי פעמים ברצף" onChange={(e) => setNote(e.target.value)} />
              <span className="field__hint">מופיעה בתיבה בולטת כשהלקוח בוחר בתבנית, וגם ליד שמה ברשימה.</span>
              {err('note')}
            </label>
          </>
        )}

        <div className="field">
          <span className="field__label">{kind === 'videoType' ? 'מתי משתמשים' : kind === 'cameraDrill' ? 'ההסבר: למה זה קורה' : 'הסבר'}</span>
          <LongText label="הסבר" rows={4} value={body} maxLength={6000} onChange={setBody} />
          {err('body')}
        </div>

        {stepLabel && (
          <fieldset className="mth-box">
            <legend className="field__label">{stepLabel.title}</legend>
            {steps.map((s, i) => (
              <div key={i} className="mth-step">
                <span className="mth-step__n">{i + 1}</span>
                <input
                  className="input"
                  aria-label={stepLabel.part}
                  placeholder={stepLabel.part}
                  value={s.title}
                  maxLength={120}
                  onChange={(e) => setSteps((list) => list.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                />
                <textarea
                  className="input"
                  aria-label={stepLabel.text}
                  placeholder={stepLabel.text}
                  rows={2}
                  value={s.text}
                  maxLength={1500}
                  onChange={(e) => setSteps((list) => list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                />
                <button type="button" className="icon-btn" aria-label="הסרה" onClick={() => setSteps((list) => list.filter((_, j) => j !== i))}>
                  <Icon name="x" size={16} />
                </button>
                {isTemplate && <StepSources value={s.sources ?? []} onChange={(sources) => setSteps((list) => list.map((x, j) => (j === i ? { ...x, sources } : x)))} />}
              </div>
            ))}
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSteps((list) => [...list, { title: '', text: '' }])} disabled={steps.length >= 30}>
              <Icon name="plus" size={15} /> {stepLabel.part}
            </button>
          </fieldset>
        )}

        {HAS_EXAMPLES.includes(kind) && (
          <label className="field">
            <span className="field__label">דוגמאות, אחת בכל שורה</span>
            <textarea className="input" rows={3} value={examples} onChange={(e) => setExamples(e.target.value)} />
            {err('examples')}
          </label>
        )}

        {kind === 'visualConcept' && (
          <>
            <div className="mth-two">
              <label className="field">
                <span className="field__label">יתרונות, אחד בכל שורה</span>
                <textarea className="input" rows={3} value={pros} onChange={(e) => setPros(e.target.value)} />
              </label>
              <label className="field">
                <span className="field__label">חסרונות, אחד בכל שורה</span>
                <textarea className="input" rows={3} value={cons} onChange={(e) => setCons(e.target.value)} />
              </label>
            </div>
            <fieldset className="mth-box">
              <legend className="field__label">מה צריך כדי לצלם (הלקוח מסנן לפי מה שיש לו)</legend>
              <div className="mth-checks">
                {GEAR_TAGS.map((t) => (
                  <label key={t}>
                    <input type="checkbox" checked={tags.includes(t)} onChange={() => setTags((list) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]))} />
                    {GEAR_LABEL[t]}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}

        {kind === 'videoType' && (
          <>
            <label className="field">
              <span className="field__label">קונספט אסטרטגי</span>
              <select className="select" value={concept} onChange={(e) => setConcept(e.target.value as MethodConcept)}>
                {CONCEPTS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="mth-box">
              <legend className="field__label">מתאים לו (מופיע ראשון ללקוח)</legend>
              {linkable.length === 0 ? (
                <p className="field__hint">עוד אין תבניות כתיבה או משפחות הוקים.</p>
              ) : (
                <div className="mth-checks">
                  {linkable.map((m) => (
                    <label key={m.id}>
                      <input type="checkbox" checked={links.includes(m.id)} onChange={() => setLinks((list) => (list.includes(m.id) ? list.filter((x) => x !== m.id) : [...list, m.id]))} />
                      {m.title} <small>({KIND_LABEL[m.kind].one})</small>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          </>
        )}

        <div className="mth-two">
          <label className="field">
            <span className="field__label">שיעור</span>
            <input className="input" value={lesson} maxLength={10} placeholder="למשל: 12" onChange={(e) => setLesson(e.target.value)} />
          </label>
          <label className="mth-publish">
            <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} />
            מפורסם ללקוחות
          </label>
        </div>
        {confirm && <p className="alert alert--error">הפריט יימחק. כרטיסים של לקוחות שבחרו בו יישארו בלי הבחירה.</p>}
      </form>
    </Modal>
  )
}
