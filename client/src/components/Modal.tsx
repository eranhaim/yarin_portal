import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'

type Props = {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  size?: 'md' | 'lg' | 'xl'
  /** A small control in the header, before the close button (e.g. a help button). */
  headerExtra?: ReactNode
}

/** A dialog built on the native <dialog> element (focus trap and Escape key for free). */
export function Modal({ open, onClose, title, children, footer, size = 'md', headerExtra }: Props) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={`modal modal--${size}`}
      onCancel={(e) => {
        // React passes a nested dialog's cancel up to this one too: only this dialog's own Escape closes it.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        onClose()
      }}
    >
      {open && (
        <div className="modal__inner">
          <header className="modal__header">
            <h2>{title}</h2>
            {headerExtra ? (
              <div className="modal__tools">
                {headerExtra}
                <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
                  <Icon name="x" />
                </button>
              </div>
            ) : (
              <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
                <Icon name="x" />
              </button>
            )}
          </header>
          <div className="modal__body">{children}</div>
          {footer && <footer className="modal__footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}
