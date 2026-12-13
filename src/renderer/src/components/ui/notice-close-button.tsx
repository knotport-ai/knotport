import { X } from 'lucide-react'
import { cn } from '@/lib/class-names'

/** Shared dismiss button inside the top-right corner of toasts and corner notification cards. */
export function NoticeCloseButton({
  label,
  disabled,
  onClick,
  className
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  className?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-close-button
      data-notice-close
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'absolute top-2 right-2 z-10 grid size-5 cursor-pointer place-items-center rounded-[5px] text-[var(--notice-description)] transition-colors hover:bg-[var(--notice-secondary)] hover:text-[var(--notice-accent-foreground)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
        className
      )}
    >
      <X className="size-3" aria-hidden="true" />
    </button>
  )
}
