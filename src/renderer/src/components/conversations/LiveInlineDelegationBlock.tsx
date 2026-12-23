import { useMemo } from 'react'
import { InlineDelegationBlock, type InlineDelegationBlockProps } from './InlineDelegationBlock'
import { useDelegationBotRun } from './delegation-bot-run'

/** An inline delegation that follows the run of the bot it was handed to. */
export function LiveInlineDelegationBlock({
  busy = false,
  actions,
  ...block
}: Omit<
  InlineDelegationBlockProps,
  'botPhase' | 'botStepLabel' | 'botStartedAt'
>): React.JSX.Element {
  const { botPhase, botStepLabel, botStartedAt, onStopBot, stopping } = useDelegationBotRun(
    block.delegation
  )
  const liveActions = useMemo(() => ({ ...actions, onStopBot }), [actions, onStopBot])
  return (
    <InlineDelegationBlock
      {...block}
      botPhase={botPhase}
      botStepLabel={botStepLabel}
      botStartedAt={botStartedAt}
      busy={busy || stopping}
      actions={liveActions}
    />
  )
}
