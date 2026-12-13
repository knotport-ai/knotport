import { cn } from '@/lib/class-names'
import type { ProfileTopicColorToken } from '../../../../shared/knotport-profiles/local-profile-card'

export type ProfileTopicPillProps = {
  label: string
  colorToken: ProfileTopicColorToken
  active?: boolean
  interactive?: boolean
  onClick?: () => void
  className?: string
  dataTopicId?: string
}

export function ProfileTopicPill({
  label,
  colorToken,
  active = false,
  interactive = false,
  onClick,
  className,
  dataTopicId
}: ProfileTopicPillProps): React.JSX.Element {
  const sharedClassName = cn(
    'kp-topic-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs leading-4 font-medium transition-[opacity,box-shadow] duration-150 motion-reduce:transition-none',
    interactive &&
      'cursor-pointer hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
    className
  )

  const content = (
    <>
      <span className="kp-topic-pill-dot size-1.5 shrink-0 rounded-full" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </>
  )

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        data-now-topic-pill={dataTopicId ?? label}
        data-topic-color={colorToken}
        data-active-filter={active ? 'true' : undefined}
        className={sharedClassName}
      >
        {content}
      </button>
    )
  }

  return (
    <span data-topic-color={colorToken} className={sharedClassName}>
      {content}
    </span>
  )
}
