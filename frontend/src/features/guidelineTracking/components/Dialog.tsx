import { useEffect, useId, useRef, type ReactNode } from 'react'
import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import Modal, { type ModalProps } from '../../../components/ui/Modal'
import { FOCUS } from './styles'

interface DialogProps extends Pick<ModalProps, 'size'> {
  title: string
  /** What the dialog is about, when the page behind it shows more than one. */
  subtitle?: string
  onClose: () => void
  /** While true the dialog cannot be closed: the server is still at work on what it asked for. */
  busy?: boolean
  bodyClassName?: string
  footer?: ReactNode
  children: ReactNode
}

/** The titled dialog this feature uses everywhere. Mounted only while it is open. */
export default function Dialog({ title, subtitle, onClose, busy = false, size = 'md', bodyClassName = 'px-6 py-5 overflow-y-auto', footer, children }: DialogProps) {
  const titleId = useId()
  return (
    <Modal open onClose={onClose} size={size} dismissable={!busy} labelledBy={titleId} panelClassName="overflow-hidden max-h-[90vh] flex flex-col">
      <div className="flex items-center justify-between gap-4 px-6 py-4 bg-slate-50 border-b border-slate-100 shrink-0">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-bold text-slate-900 truncate">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5 break-words">{subtitle}</p>}
        </div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className={`p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition-colors disabled:opacity-40 ${FOCUS}`}>
          <XIcon size={16} weight="bold" />
        </button>
      </div>
      <div className={bodyClassName}>{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 shrink-0">{footer}</div>}
    </Modal>
  )
}

/** A problem, shown where it happened. It scrolls into view, because a long dialog would hide it below the fold. */
export function ErrorNote({ children }: { children: ReactNode }) {
  const note = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    note.current?.scrollIntoView({ block: 'nearest' })
  }, [children])
  return (
    <p ref={note} role="alert" className="flex items-start gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2.5">
      <WarningCircleIcon size={16} weight="fill" className="shrink-0 mt-1" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}
