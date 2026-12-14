import { Check } from 'lucide-react'
import { CommandItem } from '@/components/ui/command'

/**
 * One model row in the agent picker, for every agent: the live chat's own list and every other
 * agent's catalog list render through it, so rows, highlight and check look the same.
 */
export function AgentPickerModelRow({
  value,
  label,
  detail,
  current,
  disabled,
  onSelect,
  onDoubleClick
}: {
  value: string
  label: string
  /** Tells apart rows that share a name (one model from two providers). */
  detail?: string
  current: boolean
  disabled?: boolean
  onSelect: () => void
  onDoubleClick?: () => void
}) {
  return (
    <CommandItem
      value={value}
      keywords={detail ? [label, detail] : [label]}
      selection="palette"
      disabled={disabled}
      data-current={current}
      aria-current={current || undefined}
      onSelect={onSelect}
      onDoubleClick={disabled ? undefined : onDoubleClick}
      // Keep focus in search; a pick that leaves the picker open keeps typing and Shift+Tab working.
      onMouseDown={(event) => event.preventDefault()}
    >
      <span
        className="flex min-w-0 flex-1 items-baseline gap-2 leading-normal"
        title={detail ? `${label} · ${detail}` : label}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {/* Keep a provider column visible without letting a long provider consume the name. */}
        {detail ? (
          <span className="min-w-0 max-w-[45%] shrink-0 truncate text-2xs text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </span>
      {/* Reserve the check slot so selecting a model cannot rewrap its label. */}
      <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
        {current ? <Check className="size-3.5 text-muted-foreground" /> : null}
      </span>
    </CommandItem>
  )
}
