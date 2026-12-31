import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export type AgentPickerApplyFooterProps = {
  /** One line, cut short when it does not fit; its full text shows on hover. */
  helperText?: string | null
  /** The helper text reports a change, such as a queued switch, so it is announced. */
  live?: boolean
  /** Buttons before Apply. */
  actions?: ReactNode
  canApply: boolean
  disabled?: boolean
  onApply: () => void
}

/** The picker's bottom row, 44px in every state: a note, then Apply. */
export function AgentPickerApplyFooter({
  helperText,
  live,
  actions,
  canApply,
  disabled,
  onApply
}: AgentPickerApplyFooterProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-agent-picker-apply-footer=""
      className="flex h-11 shrink-0 items-center gap-1.5 border-t border-border px-3"
    >
      <span
        role={live ? 'status' : undefined}
        title={helperText ?? undefined}
        className="min-w-0 flex-1 truncate text-2xs text-muted-foreground"
      >
        {helperText}
      </span>
      {actions}
      <Button
        type="button"
        variant="default"
        size="toolbar"
        className="shrink-0"
        disabled={Boolean(disabled) || !canApply}
        onClick={onApply}
      >
        {t('agentPicker.apply', 'Apply')}
      </Button>
    </div>
  )
}
