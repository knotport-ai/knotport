// Compact single-line private task row matching Bot Home / ConversationScopedTasksSection density.
import { CornerUpLeft, ExternalLink, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ClientMessageId } from '../../../../../shared/conversations/chat-view'
import type { PrivateCopilotTask } from '../../../../../shared/conversations/private-copilot'
import { BotItemStatusGlyph } from '../../bots/items/BotItemStatusGlyph'

export function PrivateCopilotTaskRow({
  task,
  onJumpToMessage,
  onOpenDelegatedThread,
  onCancelTask
}: {
  task: PrivateCopilotTask
  onJumpToMessage?: (clientId: ClientMessageId) => void
  onOpenDelegatedThread?: (botId: string, sessionId: string) => void
  onCancelTask: (taskId: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const closed = task.status === 'done' || task.status === 'canceled'

  return (
    <div
      data-private-copilot-task={task.id}
      className="group/pctask flex min-w-0 items-center gap-2 py-1.5 text-xs"
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <BotItemStatusGlyph status={task.status} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-[13px]',
          closed ? 'text-muted-foreground line-through' : 'text-foreground'
        )}
        title={task.title}
      >
        {task.title}
      </span>
      <span className="shrink-0 text-2xs text-muted-foreground">
        {task.delegatedSessionId ? task.targetBotName : t('privateCopilot.savedBadge', 'Private')}
      </span>
      {task.sourceClientId && onJumpToMessage ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('privateCopilot.jumpToSource', 'Jump to source message')}
          onClick={() => {
            if (task.sourceClientId) {
              onJumpToMessage(task.sourceClientId)
            }
          }}
        >
          <CornerUpLeft className="size-3" />
        </Button>
      ) : null}
      {task.delegatedSessionId && onOpenDelegatedThread ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('privateCopilot.openThread', 'Open delegated thread')}
          data-private-copilot-open-thread={task.id}
          onClick={() => {
            if (task.delegatedSessionId) {
              onOpenDelegatedThread(task.targetBotId, task.delegatedSessionId)
            }
          }}
        >
          <ExternalLink className="size-3" />
        </Button>
      ) : null}
      {!closed ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('privateCopilot.cancelTask', 'Cancel private task')}
          data-private-copilot-cancel-task={task.id}
          onClick={() => void onCancelTask(task.id)}
        >
          <X className="size-3" />
        </Button>
      ) : null}
    </div>
  )
}
