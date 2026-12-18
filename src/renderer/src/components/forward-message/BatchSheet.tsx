import { LockKeyhole } from 'lucide-react'
import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import './message-batch.css'

export function BatchSheet({
  title,
  description,
  children,
  close,
  busy = false
}: {
  title: string
  description: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close()
        }
      }}
    >
      <DialogContent surface="message-sheet" scrollable busy={busy} showCloseButton={!busy}>
        <DialogTitle size="sheet">{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function SheetActions({
  notice,
  submit,
  close,
  busy,
  disabled,
  error
}: {
  notice: string
  submit: string
  close: () => void
  busy: boolean
  disabled?: boolean
  error?: string
}) {
  const t = useTranslate()
  return (
    <>
      <p className="mt-4 flex items-start gap-2 text-[13px] text-muted-foreground">
        <LockKeyhole className="mt-0.5 size-4 shrink-0" />
        {notice}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <footer className="mt-5 flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={close}>
          {t('common.cancel', 'Cancel')}
        </button>
        <button type="submit" className="batch-primary" disabled={busy || disabled}>
          {submit}
        </button>
      </footer>
    </>
  )
}

export function ModeSwitch({
  options,
  current,
  onChange
}: {
  options: readonly [ReactNode, ReactNode]
  current: boolean
  onChange: (second: boolean) => void
}) {
  return (
    <div className="batch-switch">
      {options.map((label, i) => (
        <button
          key={i === 0 ? 'first' : 'second'}
          type="button"
          aria-pressed={current === (i === 1)}
          onClick={() => onChange(i === 1)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
