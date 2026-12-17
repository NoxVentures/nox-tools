import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react'
import styles from './ui.module.css'

interface DialogProps {
  open: boolean
  title: string
  description?: ReactNode
  onClose: () => void
  children: ReactNode
  /** Footer buttons; wrap the body in a form when `onSubmit` is given. */
  footer: ReactNode
  onSubmit?: () => void
  width?: number
  testId?: string
}

/** Native modal <dialog>: focus is trapped, Esc closes, focus returns to the opener. */
export default function Dialog({ open, title, description, onClose, children, footer, onSubmit, width = 520, testId }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit?.()
  }

  const body = (
    <>
      <header className={styles.dialogHead}>
        <h2 id={titleId} className={styles.dialogTitle}>
          {title}
        </h2>
        {description ? <div className={styles.dialogDesc}>{description}</div> : null}
      </header>
      <div className={styles.dialogBody}>{children}</div>
      <footer className={styles.dialogFoot}>{footer}</footer>
    </>
  )

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      style={{ width }}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      {open ? onSubmit ? <form onSubmit={handleSubmit} noValidate>{body}</form> : body : null}
    </dialog>
  )
}

interface ConfirmProps {
  open: boolean
  title: string
  message: ReactNode
  confirmText: string
  onConfirm: () => void
  onClose: () => void
}

/** Two-step confirmation for destructive actions (NV-082). The confirm button is styled as danger. */
export function ConfirmDialog({ open, title, message, confirmText, onConfirm, onClose }: ConfirmProps) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      width={420}
      testId="confirm-dialog"
      footer={
        <>
          <button type="button" className={styles.btn} onClick={onClose} autoFocus>
            取消
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmText}
          </button>
        </>
      }
    >
      <p className={styles.confirmText}>{message}</p>
    </Dialog>
  )
}
