import { AlertCircle } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

/** Detail lines that each start on their own line once they don't fit side by side. */
export function DetailLines({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">{children}</span>
}

/** A failed account action, on the card it acted on. */
export function ActionError({ message }: { message: string }): React.JSX.Element {
  return (
    <span role="alert" className="flex min-w-0 items-center gap-1.5 text-destructive">
      <AlertCircle className="size-3 shrink-0" />
      {message}
    </span>
  )
}

/** The host's own login changed after an account was selected here. */
export function NativeAccountChanged({
  appliesAtLaunch
}: {
  /** The next launch can apply the selection again. */
  appliesAtLaunch: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="text-status-warning-text">
      {appliesAtLaunch
        ? t(
            'accounts.antigravity.changed',
            'The native account changed. Select a saved account again before launching agy.'
          )
        : t(
            'accounts.antigravity.windowsChanged',
            'The host default account changed. Select a saved account to apply it again.'
          )}
    </span>
  )
}
