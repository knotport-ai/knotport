import { AgentCommandFailedChip } from '@/components/agent-command-failure/AgentCommandFailedChip'
import { useTranslate } from '@/i18n/use-translate'

/** Every surface's failed-update state; clicking opens the output dialog. */
export function AgentCliUpdateFailedChip({
  onOpen,
  ariaLabel
}: {
  onOpen: () => void
  ariaLabel?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <AgentCommandFailedChip
      label={t('agentCliUpdate.failedChip', 'Failed · Details')}
      ariaLabel={ariaLabel ?? t('agentCliUpdate.failedChipLabel', 'Update failed: view error')}
      tooltip={t('agentCliUpdate.failedChipTooltip', 'View error details')}
      onOpen={(event) => {
        // A picker row underneath would treat the click as its own retry.
        event.stopPropagation()
        onOpen()
      }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  )
}
