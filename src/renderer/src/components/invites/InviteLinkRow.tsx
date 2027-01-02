import { useState } from 'react'
import { useOptionalConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'

/** One link that still works: what tells it apart, its facts, and turning it off. */
export function InviteLinkRow({
  name,
  facts,
  onTurnOff,
  actions,
  children
}: {
  name: string
  facts: readonly (string | null)[]
  /** Resolves with what went wrong, or null once the link is off. */
  onTurnOff: () => Promise<string | null>
  actions?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useOptionalConfirmationDialog()
  const mounted = useMountedRef()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const turnOff = async (): Promise<void> => {
    const confirmed = await confirm?.({
      title: t('invites.turnOff.title', 'Turn off this link?'),
      description: t(
        'invites.turnOff.detail',
        'It stops working for everyone who has it. People who already used it stay.'
      ),
      confirmLabel: t('invites.turnOff.confirm', 'Turn off'),
      confirmVariant: 'destructive'
    })
    if (!confirmed || !mounted.current) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await onTurnOff()
    if (mounted.current) {
      setBusy(false)
      setError(failure)
    }
  }
  return (
    <li data-invite-link-row="" className="min-w-0 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-[18px]" title={name}>
            {name}
          </p>
          <p className="text-xs leading-4 break-words text-muted-foreground tabular-nums">
            {facts.filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="-mr-2.5 flex shrink-0 items-center">
          {actions}
          <Button
            type="button"
            variant="ghost-muted-destructive"
            size="toolbar"
            busy={busy}
            onClick={() => void turnOff()}
          >
            {t('invites.turnOff.confirm', 'Turn off')}
          </Button>
        </div>
      </div>
      {children}
      {error ? (
        <p role="alert" className="mt-1 text-xs leading-4 text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  )
}
