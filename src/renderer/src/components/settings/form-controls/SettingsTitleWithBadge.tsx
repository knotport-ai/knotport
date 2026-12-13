import { StatusBadge } from '@/components/ui/status-badge'

export function SettingsTitleWithBadge({
  title,
  badge,
  children
}: {
  title: React.ReactNode
  badge?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <span className="leading-snug">
      {title}
      {badge ? (
        <StatusBadge variant="tag" className="ml-2 align-middle">
          {badge}
        </StatusBadge>
      ) : null}
      {children}
    </span>
  )
}
