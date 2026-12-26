import type React from 'react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { EmptyState, type EmptyStateKind, type EmptyStateProps } from '@/components/ui/EmptyState'

export { EmptyState }
export type { EmptyStateProps }

/**
 * Legacy rail-page alias backed by the shared `EmptyState` primitive.
 * Keeps `ProjectViewChooser` and existing callers working without changes.
 */
export function RailPageEmptyState({
  icon,
  title,
  detail,
  actions,
  busy = false,
  kind = 'first-use',
  className
}: {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  actions?: React.ReactNode
  busy?: boolean
  kind?: EmptyStateKind
  className?: string
}): React.JSX.Element {
  return (
    <EmptyState
      size="page"
      kind={kind}
      picture={busy ? <LoadingSpinner className="size-4" /> : icon}
      title={title}
      description={detail}
      actions={actions}
      animate={false}
      className={className}
    />
  )
}
