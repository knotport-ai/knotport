import { LoadingSpinner } from './LoadingSpinner'

// The idle content owns the intrinsic size in both states, including localized labels.
export function BusyButtonLabel({
  busy,
  busyLabel,
  children
}: {
  busy: boolean
  busyLabel?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span className="relative inline-flex items-center">
      <span
        className={busy ? 'opacity-0' : undefined}
        aria-hidden={busy && busyLabel ? true : undefined}
      >
        {children}
      </span>
      {busy ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <LoadingSpinner className="size-3.5" />
          {busyLabel ? <span className="sr-only">{busyLabel}</span> : null}
        </span>
      ) : null}
    </span>
  )
}
