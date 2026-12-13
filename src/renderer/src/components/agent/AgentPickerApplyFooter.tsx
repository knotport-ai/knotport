import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export type AgentPickerApplyFooterProps = {
  helperText?: ReactNode
  canApply: boolean
  disabled?: boolean
  onApply: () => void
}

export function AgentPickerApplyFooter({
  helperText,
  canApply,
  disabled,
  onApply
}: AgentPickerApplyFooterProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-agent-picker-apply-footer=""
      className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2"
    >
      <div className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
        {helperText ?? null}
      </div>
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
