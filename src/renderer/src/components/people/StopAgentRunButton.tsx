import { Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useStopAgentRun, type StoppableRunRef } from './use-stop-agent-run'

/** Stops a bot's run, for the people who may. It stays out of the way until its row (a
 *  `group/agent-run`) is pointed at or holds focus, except on touch or where `quiet` is off. `labelled` shows it as a pill beside View run. */
export function StopAgentRunButton({
  run,
  botName,
  quiet = true,
  labelled = false,
  className
}: {
  run: StoppableRunRef
  botName: string
  quiet?: boolean
  labelled?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const { canStop, stopping, stop } = useStopAgentRun(run)
  if (!canStop) {
    return null
  }
  const label = stopping
    ? t('conversations.run.stopping', 'Stopping {{bot}}…', { bot: botName })
    : t('conversations.run.stop', 'Stop {{bot}}', { bot: botName })
  return (
    <span
      className={cn(
        'inline-flex shrink-0 transition-opacity',
        quiet &&
          !labelled &&
          !stopping &&
          'opacity-0 group-focus-within/agent-run:opacity-100 group-hover/agent-run:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
        className
      )}
    >
      <Button
        type="button"
        variant={labelled ? 'secondary-pill' : 'ghost-muted'}
        size={labelled ? 'xs' : 'icon-xs'}
        className={labelled ? undefined : 'size-5'}
        data-stop-agent-run={run.runId}
        aria-label={label}
        title={label}
        aria-busy={stopping || undefined}
        disabled={stopping}
        onClick={(event) => {
          event.stopPropagation()
          void stop()
        }}
      >
        <Square className="size-2.5 fill-current" aria-hidden />
        {labelled ? t('components.native-chat.workerDock.stop', 'Stop') : null}
      </Button>
    </span>
  )
}
