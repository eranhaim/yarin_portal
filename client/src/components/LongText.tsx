import { useEffect, useRef, useState, type ComponentProps, type Ref } from 'react'
import { textDir } from '../lib/fields'
import { AutoTextarea } from './AutoTextarea'
import { Icon } from './Icon'
import { Modal } from './Modal'
import './LongText.css'

// A text box for long answers (Yarin, item 1): it grows with the text, and one click opens it in a large window
// for comfortable writing. Both edit the same value, so autosave goes on as usual.
// Any other <textarea> prop (required, onKeyDown, onBlur, id, name, autoFocus...) goes to the small box.

type Props = Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'ref' | 'className' | 'children'> & {
  value: string
  onChange: (value: string) => void
  /** The question: the window's title and the box's name for screen readers. */
  label: string
  /** The height when empty, in lines. */
  rows?: number
  className?: string
  ref?: Ref<HTMLTextAreaElement>
}

/** The letter count shows under the box from this part of maxLength (in the large window it always shows). */
const COUNT_FROM = 0.8

export function LongText({ value, onChange, label, rows = 3, maxLength, placeholder, disabled, readOnly, className, ref, ...rest }: Props) {
  const big = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const dir = textDir(value)
  const count =
    maxLength !== undefined ? (
      <span className={`longtext__count${value.length >= maxLength ? ' is-full' : ''}`}>
        {value.length.toLocaleString('he-IL')}/{maxLength.toLocaleString('he-IL')}
      </span>
    ) : null

  // The dialog puts the focus on its close button; the writer wants the cursor at the end of the text.
  // (This effect runs after the Modal's own effect opens the dialog.)
  useEffect(() => {
    const node = big.current
    if (!open || !node) return
    node.focus()
    node.setSelectionRange(node.value.length, node.value.length)
  }, [open])

  return (
    <div className={`longtext${className ? ` ${className}` : ''}`}>
      <AutoTextarea
        {...rest}
        ref={ref}
        className="textarea longtext__input"
        dir={dir}
        rows={rows}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        aria-label={rest['aria-label'] ?? label}
        onChange={(e) => onChange(e.target.value)}
      />
      {!disabled && (
        <button type="button" className="longtext__expand" onClick={() => setOpen(true)} aria-label={`פתיחה בחלון גדול: ${label}`} title="פתיחה בחלון גדול">
          <Icon name="fullscreen" size={15} />
        </button>
      )}
      {maxLength !== undefined && value.length >= maxLength * COUNT_FROM && <div className="longtext__under">{count}</div>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        size="xl"
        footer={
          <>
            {count}
            <button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>
              <Icon name="check" size={16} /> סיום
            </button>
          </>
        }
      >
        <textarea
          ref={big}
          className="textarea longtext__big"
          dir={dir}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          readOnly={readOnly}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Ctrl/Cmd+Enter: done writing, back to the page.
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              setOpen(false)
            }
          }}
        />
        <p className="longtext__note">{readOnly ? 'לקריאה בלבד.' : 'הכתיבה כאן נשמרת באותו המקום, כמו בשדה הקטן.'}</p>
      </Modal>
    </div>
  )
}
