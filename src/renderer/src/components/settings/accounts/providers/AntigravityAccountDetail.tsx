import { AlertCircle } from 'lucide-react'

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
