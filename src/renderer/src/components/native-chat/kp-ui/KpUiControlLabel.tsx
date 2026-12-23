import type { ReactNode } from 'react'

/** A control's name, and what it is set to or means on the other side or below. */
export function KpUiControlLabel({
  id,
  htmlFor,
  label,
  hint
}: {
  id?: string
  htmlFor?: string
  label: ReactNode
  hint?: string | null
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col">
      <label id={id} htmlFor={htmlFor} className="font-medium [overflow-wrap:anywhere]">
        {label}
      </label>
      {hint ? <span className="text-xs text-chat-foreground-faint">{hint}</span> : null}
    </div>
  )
}
