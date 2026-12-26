// A compact row of mutually exclusive choices drawn as tonal pills, the same grammar as the Network
// filters: the chosen one sits on the accent fill, the rest are plain text until hovered.
import { cn } from '@/lib/class-names'

export function SegmentedChoice<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  name
}: {
  label: string
  value: T
  options: readonly { id: T; label: string; disabled?: boolean }[]
  onChange: (next: T) => void
  disabled?: boolean
  /** A stable hook for tests and captures. */
  name: string
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} data-choice={name} className="flex flex-wrap gap-1">
      {options.map((option) => {
        const active = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-choice-option={option.id}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.id)}
            className={cn(
              'h-6 rounded-md px-2 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
              active
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
