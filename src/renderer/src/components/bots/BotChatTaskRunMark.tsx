// An open item's live mark: the spinner while its work runs, else what stopped it (an error, a usage limit).
import { CircleX } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { GaugeMaxIcon } from '@/components/icons/GaugeMaxIcon'
import type { ChatTaskRun } from '../../../../shared/bots/bot-chat-task-run'

/** Where the spinner sits: still the spinner while its work runs, else what stopped it. */
export function BotChatTaskRunMark({ run }: { run: ChatTaskRun }): React.JSX.Element | null {
  if (run.kind === 'running') {
    return (
      <span
        aria-hidden
        data-live-generating="true"
        className="inline-flex size-2.5 shrink-0 items-center justify-center"
      >
        <AgentWorkingSpinner quiet />
      </span>
    )
  }
  if (run.kind === 'failed') {
    return (
      <span
        aria-hidden
        data-task-run="failed"
        className="inline-flex size-2.5 shrink-0 items-center justify-center"
      >
        <CircleX className="size-2.5 text-destructive" />
      </span>
    )
  }
  if (run.kind === 'stopped' && run.reason.kind === 'usage-limit') {
    return (
      <span
        aria-hidden
        data-task-run="usage-limit"
        className="inline-flex size-2.5 shrink-0 items-center justify-center"
      >
        <GaugeMaxIcon className="size-2.5 text-status-warning" />
      </span>
    )
  }
  return null
}
