// Compact clickable rows for bot-initiated runs without a workspace card (e.g. main-checkout runs
// outside child worktrees or headless/non-worktree runs), using canonical item status glyphs and
// an unmistakable live generating spinner when running.
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatTreeWorkerIsWorking,
  type BotChatTreeWorker
} from '../../../../shared/bots/bot-chat-tree'
import {
  botWorkerOwnTitle,
  botWorkerTitleText,
  type BotWorkerTitle
} from '../../../../shared/bots/bot-worker-title'
import { botChatTreeWorkerOpen } from './BotChatTreeWorkerRow'
import {
  BOT_SIDEBAR_ROW_GAP_CLASS,
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'

const ROW =
  'flex h-5.5 min-w-0 items-center rounded-md pr-2 text-xs leading-4 text-muted-foreground'

function SidebarWorkerStatusGlyph({ worker }: { worker: BotChatTreeWorker }): React.JSX.Element {
  if (botChatTreeWorkerIsWorking(worker)) {
    return (
      <span data-live-generating="true" className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>
        <AgentWorkingSpinner quiet />
      </span>
    )
  }
  const dotClass =
    worker.state === 'needs-you'
      ? 'bg-agent-question'
      : worker.state === 'done' && !worker.stopped
        ? 'bg-status-success'
        : worker.state === 'failed'
          ? 'bg-destructive'
          : 'bg-muted-foreground/50'
  return (
    <span aria-hidden className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>
      <span className={cn('block size-1.5 rounded-full', dotClass)} />
    </span>
  )
}

/** Compact clickable rows for bot-initiated runs without a workspace card (e.g. headless/non-worktree runs). */
export function BotSidebarWorkerRows({
  bot,
  workers,
  titles,
  onOpen
}: {
  bot: Bot
  workers: readonly BotChatTreeWorker[]
  /** Under a chat: each row's title with the item its worker is on, by worker key. */
  titles?: Readonly<Record<string, BotWorkerTitle>>
  onOpen?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (workers.length === 0) {
    return null
  }
  return (
    <div className="flex flex-col gap-0.5">
      {workers.map((worker) => {
        const openWorker = botChatTreeWorkerOpen(bot, worker)
        const titled = titles?.[worker.key]
        // A worker whose record could not be read may have no task to be named by.
        const title =
          (titled ? botWorkerTitleText(titled) : botWorkerOwnTitle(worker)).trim() ||
          t('bots.activity.worker', 'Worker')
        const subtitle = worker.branch ?? worker.progressNote
        // Its agent is named here and in the tooltip only, never drawn.
        const label = [title, subtitle, worker.agent ? formatAgentTypeLabel(worker.agent) : null]
          .filter(Boolean)
          .join(' · ')
        return (
          <Tooltip key={worker.key}>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={!openWorker}
                data-bot-sidebar-worker={worker.key}
                data-bot-fold-key={`worker:${bot.hostId}:${bot.id}:${worker.key}`}
                data-sidebar-interactive-row={openWorker ? '' : undefined}
                aria-label={label}
                className={cn(
                  ROW,
                  BOT_SIDEBAR_ROW_INSET_CLASS,
                  BOT_SIDEBAR_ROW_GAP_CLASS,
                  'text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  openWorker ? 'cursor-pointer' : 'cursor-default opacity-80'
                )}
                onClick={() => {
                  openWorker?.()
                  onOpen?.()
                }}
              >
                <SidebarWorkerStatusGlyph worker={worker} />
                <SidebarRowName
                  withTooltip={false}
                  className={cn(
                    'flex-1',
                    botChatTreeWorkerIsWorking(worker) || worker.state === 'needs-you'
                      ? 'text-foreground/85'
                      : 'text-muted-foreground'
                  )}
                >
                  {title}
                </SidebarRowName>
                {worker.branch ? (
                  <SmartTruncate
                    mode="path"
                    text={worker.branch}
                    withTooltip={false}
                    className="max-w-[40%] shrink-0 font-mono text-3xs text-muted-foreground"
                  />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              sideOffset={6}
              collisionPadding={8}
              wrap="normal"
              className="max-w-[min(18rem,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))] [overflow-wrap:anywhere]"
            >
              <span className="line-clamp-4">{label}</span>
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
