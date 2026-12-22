import type React from 'react'

/** One shared connection in a bot's Connectors list: its mark, what it is, and this bot's access. */
export function SharedConnectionRow({
  icon,
  name,
  detail,
  problem,
  access,
  children
}: {
  icon: React.ReactNode
  name: string
  detail?: React.ReactNode
  problem?: string | null
  access: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <li aria-label={name} className="px-2 py-2">
      <div className="flex min-h-9 items-center gap-3">
        <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium" title={name}>
            {name}
          </div>
          {detail ? (
            <div className="text-xs text-badge-neutral [overflow-wrap:anywhere]">{detail}</div>
          ) : null}
          {problem ? (
            <div className="text-xs text-destructive [overflow-wrap:anywhere]">{problem}</div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">{access}</div>
      </div>
      {children ? <div className="pl-8">{children}</div> : null}
    </li>
  )
}
